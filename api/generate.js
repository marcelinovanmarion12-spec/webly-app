// Vercel serverless function: turns a prompt into a website using Google Gemini (free tier available).
// The website is STREAMED back piece by piece, so the page can show it while it is being written.
// If a model is busy or silent, the next model is tried automatically.
// Needs the environment variable GEMINI_API_KEY (Vercel → Settings → Environment Variables).
// Optional: GEMINI_MODEL (main model) and GEMINI_FALLBACK_MODEL (one or more backup models, separated by commas).
const FIREBASE_KEY = process.env.FIREBASE_API_KEY || "AIzaSyCKLZ_SAxbKAbZ_yYBV1lbdDaw_b5A8I8o";
const MODEL = process.env.GEMINI_MODEL || "gemini-3.8-flash";
const BACKUPS = (process.env.GEMINI_FALLBACK_MODEL || "gemini-3.5-flash,gemini-3.1-flash-lite").split(",").map((s) => s.trim()).filter(Boolean);
const MODELS = [MODEL, ...BACKUPS.filter((m) => m !== MODEL)];
const BUDGET_MS = 285000;                                              // vercel.json allows 300 seconds
const FIRST_TOKEN_MS = Number(process.env.WEBLY_FIRST_TOKEN_MS) || 45000; // a silent model is dropped after this
const STALL_MS = 60000;                                                // a stream that goes silent this long is ended

const SYSTEM = `You are Webly, an expert web designer and developer. You build complete websites from a short description.
Rules:
- Reply with ONE complete, self-contained HTML document and nothing else: no explanations, no markdown fences.
- Put all CSS in a <style> tag and all JavaScript in a <script> tag. No frameworks, no external files.
- You may load Google Fonts with a <link>. Do not use external images; use CSS, inline SVG or emoji for visuals.
- Make it beautiful, modern and responsive (mobile first), with real, specific copy that fits the idea. Never use lorem ipsum.
- Your JavaScript must be valid and must run without errors. Double-check it: balanced quotes and brackets, no line breaks inside normal quotes (use template literals for multi-line text), straight quotes only in code, never write the closing script tag inside a string, and only use elements that exist in your HTML.
- If the user wants something they can fill in (a schedule, a list, a form), make it work with JavaScript and save the data in localStorage inside try/catch.
- The page must be fully visible without JavaScript: never start elements hidden (opacity:0, visibility:hidden, display:none) while waiting for a script to reveal them. Use plain CSS for any animation, and make sure all text and sections are visible by default.
- Always give the page a real background color and readable text color, and use the exact topic, name and details from the user's request.
- Build what the user asks for and always finish the whole document. A normal website is about 250 to 500 lines; only go longer if the user clearly asks for a big site. Write efficient code and do not repeat yourself.
- If you are given the current site and a change request, return the full updated document with only the requested changes.`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  if (!process.env.GEMINI_API_KEY)
    return res.status(500).json({ error: "The server has no GEMINI_API_KEY yet. Add it in Vercel → Settings → Environment Variables, then redeploy." });

  // Only logged-in Webly users may build.
  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!token) return res.status(401).json({ error: "Please log in again." });
  try {
    const v = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${FIREBASE_KEY}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idToken: token })
    });
    if (!v.ok) return res.status(401).json({ error: "Please log in again." });
  } catch (e) {
    return res.status(502).json({ error: "Could not check your login. Try again." });
  }

  const { prompt, currentHtml } = req.body || {};
  if (typeof prompt !== "string" || !prompt.trim() || prompt.length > 4000)
    return res.status(400).json({ error: "Write a short description of the site you want." });

  const content = typeof currentHtml === "string" && currentHtml
    ? `Current site:\n${currentHtml.slice(0, 120000)}\n\nChange request: ${prompt}`
    : `Build this website: ${prompt}`;

  const t0 = Date.now();
  const left = () => BUDGET_MS - (Date.now() - t0);
  const all = new AbortController();
  const budgetTimer = setTimeout(() => all.abort(), BUDGET_MS);

  const open = async (model, withThinking, signal) => {
    const generationConfig = { maxOutputTokens: 16000, temperature: 0.8 };
    if (withThinking) generationConfig.thinkingConfig = { thinkingLevel: "minimal" };
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse`, {
      method: "POST", signal,
      headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM }] },
        contents: [{ role: "user", parts: [{ text: content }] }],
        generationConfig
      })
    });
    if (r.ok) return { r };
    const text = await r.text();
    let data = {};
    try { data = JSON.parse(text); } catch (_) {}
    return { r, data, text };
  };

  // Pulls the text pieces out of the server-sent events that have arrived so far.
  const extract = (st, value) => {
    st.buf += st.dec.decode(value, { stream: true });
    const lines = st.buf.split("\n");
    st.buf = lines.pop();
    const out = [];
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const j = line.slice(5).trim();
      if (!j || j === "[DONE]") continue;
      let d; try { d = JSON.parse(j); } catch (_) { continue; }
      const parts = (d.candidates && d.candidates[0] && d.candidates[0].content && d.candidates[0].content.parts) || [];
      for (const p of parts) if (p.text && !p.thought) out.push(p.text);
    }
    return out;
  };

  // One try with one model. It must show its first text within FIRST_TOKEN_MS, or it is dropped.
  const attempt = async (model) => {
    const c = new AbortController();
    const stop = () => c.abort();
    all.signal.addEventListener("abort", stop);
    const timer = setTimeout(stop, Math.min(FIRST_TOKEN_MS, Math.max(3000, left())));
    try {
      let out = await open(model, true, c.signal);
      // If the model does not understand the "thinking" setting, try again without it.
      if (!out.r.ok && out.r.status === 400 && /think/i.test((out.data.error && out.data.error.message) || out.text)) out = await open(model, false, c.signal);
      if (!out.r.ok) { clearTimeout(timer); return out; }
      const st = { buf: "", dec: new TextDecoder(), reader: out.r.body.getReader(), first: [] };
      while (!st.first.length) {
        const { done, value } = await st.reader.read();
        if (done) break;
        st.first = extract(st, value);
      }
      clearTimeout(timer);
      if (!st.first.length) return { r: { ok: false, status: 502 }, data: {}, text: "" };
      return { r: out.r, ok: true, st };
    } catch (e) {
      clearTimeout(timer);
      try { c.abort(); } catch (_) {}
      return { r: { ok: false, status: 0 }, data: {}, text: "" }; // silent or unreachable
    }
  };

  try {
    let got = null, last = null;
    const dead = new Set();
    for (let i = 0; i < 9 && left() > 15000 && dead.size < MODELS.length; i++) {
      const model = MODELS[i % MODELS.length];
      if (dead.has(model)) continue;
      const out = await attempt(model);
      if (out.ok) { got = out; break; }
      last = out;
      const s = out.r.status;
      if (s === 401 || s === 403) break;                 // key problem: no point in trying other models
      if (s === 404 || s === 400 || s === 429) dead.add(model); // this model can't be used right now
      await sleep(800);
    }

    if (!got) {
      const s = last ? last.r.status : 0;
      const data = (last && last.data) || {};
      if (s === 401 || s === 403 || ((s === 400 || s === 404) && dead.size >= MODELS.length))
        return res.status(502).json({ error: (data.error && data.error.message) || ("The AI service refused the request (" + s + ").") });
      if (s === 429) return res.status(429).json({ error: "Too many requests right now. Wait a minute and try again." });
      return res.status(503).json({ error: "Google’s AI is very busy right now. Wait a minute and press Build again." });
    }

    // Stream the text to the browser as it arrives.
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" });
    for (const t of got.st.first) res.write(t);
    try {
      for (;;) {
        let stallTimer;
        const stall = new Promise((_, rej) => { stallTimer = setTimeout(() => rej(new Error("stall")), STALL_MS); });
        let chunk;
        try { chunk = await Promise.race([got.st.reader.read(), stall]); } finally { clearTimeout(stallTimer); }
        if (chunk.done) break;
        for (const t of extract(got.st, chunk.value)) res.write(t);
      }
    } catch (e) { /* the stream stopped early: send what we have */ }
    return res.end();
  } catch (e) {
    if (res.headersSent) return res.end();
    return res.status(502).json({ error: "Could not reach the AI service. Try again." });
  } finally {
    clearTimeout(budgetTimer);
  }
};
