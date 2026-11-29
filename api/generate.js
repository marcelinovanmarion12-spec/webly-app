// Vercel serverless function: turns a prompt into a website using Google Gemini (free tier available).
// The website is STREAMED back piece by piece, so the page can show it while it is being written.
// Needs the environment variable GEMINI_API_KEY (Vercel → Settings → Environment Variables).
// Optional: GEMINI_MODEL (main model) and GEMINI_FALLBACK_MODEL (used when the main model is busy).
const FIREBASE_KEY = process.env.FIREBASE_API_KEY || "AIzaSyCKLZ_SAxbKAbZ_yYBV1lbdDaw_b5A8I8o";
const MODEL = process.env.GEMINI_MODEL || "gemini-3.8-flash";
const FALLBACK = process.env.GEMINI_FALLBACK_MODEL || "gemini-3.5-flash";
const BUDGET_MS = 285000; // vercel.json allows 300 seconds

const SYSTEM = `You are Webly, an expert web designer and developer. You build complete websites from a short description.
Rules:
- Reply with ONE complete, self-contained HTML document and nothing else: no explanations, no markdown fences.
- Put all CSS in a <style> tag and all JavaScript in a <script> tag. No frameworks, no external files.
- You may load Google Fonts with a <link>. Do not use external images; use CSS, inline SVG or emoji for visuals.
- Make it beautiful, modern and responsive (mobile first), with real, specific copy that fits the idea. Never use lorem ipsum.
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
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), BUDGET_MS);

  // Opens a streaming request. When it fails, the error body is read; when it works, the body is left to stream.
  const open = async (model, withThinking) => {
    const generationConfig = { maxOutputTokens: 16000, temperature: 0.8 };
    if (withThinking) generationConfig.thinkingConfig = { thinkingLevel: "minimal" };
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse`, {
      method: "POST", signal: ctrl.signal,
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
  const call = async (model) => {
    let out = await open(model, true);
    // If the model does not understand the "thinking" setting, try again without it.
    if (!out.r.ok && out.r.status === 400 && /think/i.test((out.data.error && out.data.error.message) || out.text)) out = await open(model, false);
    return out;
  };
  const busy = (s) => s === 500 || s === 503;

  try {
    let out = await call(MODEL);
    // Google says "high demand" (503): wait a moment and try again, then try the backup model.
    if (!out.r.ok && busy(out.r.status) && left() > 60000) { await sleep(1500); out = await call(MODEL); }
    if (!out.r.ok && (busy(out.r.status) || out.r.status === 404) && FALLBACK && FALLBACK !== MODEL && left() > 60000) {
      try { const f = await call(FALLBACK); if (f.r.ok) out = f; } catch (_) {}
    }

    if (!out.r.ok) {
      const { r, data } = out;
      if (r.status === 429) return res.status(429).json({ error: "Too many requests right now. Wait a minute and try again." });
      if (busy(r.status)) return res.status(503).json({ error: "Google’s AI is very busy right now. Wait a minute and press Build again." });
      return res.status(502).json({ error: (data.error && data.error.message) || ("The AI service returned an error (" + r.status + ").") });
    }

    // Stream the text to the browser as it arrives.
    let started = false;
    const reader = out.r.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop();
        for (const line of lines) {
          if (!line.startsWith("data:")) continue;
          const j = line.slice(5).trim();
          if (!j || j === "[DONE]") continue;
          let d; try { d = JSON.parse(j); } catch (_) { continue; }
          const parts = (d.candidates && d.candidates[0] && d.candidates[0].content && d.candidates[0].content.parts) || [];
          for (const p of parts) {
            if (!p.text || p.thought) continue;
            if (!started) {
              started = true;
              res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" });
            }
            res.write(p.text);
          }
        }
      }
    } catch (e) {
      if (!started) throw e; // nothing sent yet: report the error below
    }
    if (!started) return res.status(502).json({ error: "The AI did not return a website. Try again." });
    return res.end();
  } catch (e) {
    if (res.headersSent) return res.end();
    if (e && e.name === "AbortError") return res.status(504).json({ error: "The AI took too long to start. Try again in a minute." });
    return res.status(502).json({ error: "Could not reach the AI service. Try again." });
  } finally {
    clearTimeout(timer);
  }
};
