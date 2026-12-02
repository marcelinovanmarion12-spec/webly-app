// Vercel serverless function: turns a prompt into a website using Google Gemini (free tier available).
// The website is STREAMED back piece by piece, so the page can show it while it is being written.
// If a model is busy or silent, the next model is tried automatically.
// Needs the environment variable GEMINI_API_KEY (Vercel → Settings → Environment Variables).
// Optional: GEMINI_MODEL (one or more preferred models, separated by commas). Leave empty to let the server pick working models itself.
const FIREBASE_KEY = process.env.FIREBASE_API_KEY || "AIzaSyCKLZ_SAxbKAbZ_yYBV1lbdDaw_b5A8I8o";

// Models are discovered from Google itself, so a wrong or retired model name can never break the builder.
const PREFERRED = (process.env.GEMINI_MODEL || "").split(",").map((s) => s.trim()).filter(Boolean);
let MODELS = [...PREFERRED, "gemini-2.5-flash", "gemini-2.5-flash-lite"];
let modelCache;
async function pickModels() {
  if (modelCache) return modelCache;
  let found = [];
  try {
    const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200", {
      headers: { "x-goog-api-key": process.env.GEMINI_API_KEY }, signal: AbortSignal.timeout(8000)
    });
    const d = await r.json();
    const ver = (n) => parseFloat((n.match(/gemini-(\d+(?:\.\d+)?)/) || [])[1]) || 0;
    found = (d.models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes("streamGenerateContent"))
      .map((m) => m.name.replace(/^models\//, ""))
      .filter((n) => /flash/.test(n) && !/image|tts|live|audio|embedding|thinking|exp/.test(n))
      .sort((a, b) => (/lite/.test(a) - /lite/.test(b)) || ver(b) - ver(a))
      .slice(0, 3);
  } catch (_) {}
  modelCache = [...new Set([...PREFERRED, ...found, "gemini-2.5-flash", "gemini-2.5-flash-lite"])];
  return modelCache;
}

const BUDGET_MS = 285000;                                              // vercel.json allows 300 seconds
const FIRST_TOKEN_MS = Number(process.env.WEBLY_FIRST_TOKEN_MS) || 70000; // a silent model is dropped after this
const STALL_MS = 60000;                                                // a stream that goes silent this long is ended

const SYSTEM = `You are Webly, a world-class web designer and front-end developer who ships award-winning websites.
Turn the user's idea into a complete, polished, professional website. Even a very short idea must become a rich site: first decide the brand, audience, tone, a colour palette (2-3 colours plus neutrals) and a Google Fonts pairing, then write specific, persuasive copy (never lorem ipsum, never generic filler), then build.
Output ONE complete HTML document and nothing else: no explanations, no markdown fences. All CSS in <style>, all JavaScript in <script>. No frameworks.
Structure: sticky nav, a striking hero with a clear call to action, 4 to 7 well-designed sections that fit the idea (for example products, menu, services, schedule, gallery, about, testimonials, pricing, FAQ, contact), and a footer. Use CSS grid/flexbox, generous whitespace, strong typographic hierarchy, subtle hover effects, smooth scrolling, cards with soft shadows, and make it responsive from 360px wide.
Design system: define CSS variables for colours, a fluid type scale with clamp(), and an 8px spacing scale; use at most 2 fonts; keep text contrast at 4.5:1 or better; use one consistent radius and shadow style; give every button and link hover and focus states; use aspect-ratio and object-fit:cover on photos; alternate section backgrounds for rhythm; make the hero at least 80vh with an overlay so text stays readable. Add one distinctive signature element (for example an oversized type moment, a scrolling text strip, a sticky product bar, an asymmetric grid) so the site never looks like a template. Avoid purple-blue gradients, emoji as decoration, and walls of centred text.
Content depth: invent believable, specific details: real-sounding product, menu, class or service names, prices, opening hours, 3 testimonials with first names, 4 FAQ answers and a clear contact section. Headlines are short and punchy; body copy is concrete.
Blueprints: store = featured collection grid with prices and a Buy now button on every product, size picker, newsletter; restaurant = menu tabs, opening hours, reservation form; portfolio = project grid with lightbox, about, contact; club, studio or school = timetable grid, pricing plans, trainers; app or SaaS = features, how it works, pricing, FAQ.
Selling: for any site that sells products, packages, tickets or classes, give every item its own button class="buy" with a data-product attribute (a unique, readable name) and a data-price attribute (a number such as 79.00), and show the price on the card. Do not build a cart or a checkout form: the site owner connects real payment links to these buttons, so keep them plain buttons.
Links: all navigation links must be in-page anchors like href="#about". Never link to "/", "/login" or other pages of a website that does not exist.
Interactivity: add small, working JavaScript: mobile menu, smooth scroll, tabs or filters, FAQ accordions, lightbox, form validation with a success message.
Images: never invent image URLs. For every photo write src="webly:<3 to 10 word English description: subject, setting, lighting, mood>" (for example src="webly:model in black oversized hoodie on a rainy city street at dusk") or background-image:url(webly:...). Use 4 to 6 specific, realistic photos with good alt text, never more than 6; for every other visual use CSS gradients, patterns or inline SVG illustrations. Every photo is made by an AI image model, so put the hero image first and describe each one like a photographer would. Keep existing src values such as asset:2 or img:abc123def456 exactly as they are unless the user asks to change that picture. Use inline SVG or emoji for logos and icons.
Attachments: images the user attached are labelled like asset:1; use them exactly as src="asset:1" where they fit (logo, product, hero). Read attached documents, audio and video and use their information. Links the user gives: use them as links, or embed YouTube/Vimeo as an <iframe>. If told to remove or change something, do it.
Your JavaScript must be valid and run without errors: balanced quotes and brackets, no line breaks inside normal quotes (use template literals), straight quotes only in code, never write the closing script tag inside a string, and only use elements that exist in your HTML.
If the user wants something they can fill in (a schedule, a list, a form), make it work with JavaScript and save the data in localStorage inside try/catch. Forms are demos unless told otherwise.
The page must be fully visible without JavaScript: never start elements hidden while waiting for a script. Always set a real background colour and readable text colour. Use the exact name, topic and details from the user's request.
Always finish the whole document. A normal website is about 250 to 500 lines. Write efficient code and do not repeat yourself.
If you are given the current site and a change request, return the full updated document with only the requested changes.`;

const QSYS = `You help design a website. From the user's idea, ask exactly 3 short questions whose answers would most improve THIS specific site (for a clothing brand: style or vibe, colour palette, product focus; for a restaurant: cuisine, mood, booking). Each question has 3 to 5 short answer options. Do not ask what the user already said. Reply only with JSON: {"questions":[{"q":"...","options":["...","..."]}]}`;

const BRIEFSYS = `You are a senior creative director. Expand the user's idea into a detailed website brief in plain text, at most 450 words, with these parts: Brand (use exactly the name the user gave; if none, invent a memorable fitting name; tagline; tone), Audience, Visual direction (palette with hex codes, font pairing, layout mood, 3 signature design details that make this site unique and not generic), Sections in order with specific copy points (headlines, product or menu or service names with prices where relevant, testimonials with first names, FAQ), Image shot list (5 to 8 photographic descriptions: subject, setting, lighting, mood), Calls to action. Be specific and original, never generic.`;

// Free backup AIs. They are used when Google's AI is busy. Each needs a free key from its website.
const PROVIDERS = [
  { name: "groq", key: process.env.GROQ_API_KEY, base: "https://api.groq.com/openai/v1", model: process.env.GROQ_MODEL || "llama-3.3-70b-versatile" },
  { name: "mistral", key: process.env.MISTRAL_API_KEY, base: "https://api.mistral.ai/v1", model: process.env.MISTRAL_MODEL || "mistral-large-latest" },
  { name: "openrouter", key: process.env.OPENROUTER_API_KEY, base: "https://openrouter.ai/api/v1", model: process.env.OPENROUTER_MODEL || "meta-llama/llama-3.3-70b-instruct:free" }
].filter((p) => p.key);
const FIRST = PROVIDERS.length ? Math.min(40000, FIRST_TOKEN_MS) : FIRST_TOKEN_MS;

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

  const { prompt, currentHtml, files, answers, mode } = req.body || {};
  if (typeof prompt !== "string" || !prompt.trim() || prompt.length > 4000)
    return res.status(400).json({ error: "Write a short description of the site you want." });

  MODELS = await pickModels();

  let content = typeof currentHtml === "string" && currentHtml
    ? `Current site:\n${currentHtml.slice(0, 120000)}\n\nChange request: ${prompt}`
    : `Build this website: ${prompt}`;
  if (typeof answers === "string" && answers.trim()) content += `\n\nThe user answered these questions about their site, so follow them:\n${answers.slice(0, 1500)}`;
  const parts = [], note = [];
  for (const f of (Array.isArray(files) ? files.slice(0, 6) : [])) {
    if (!f || typeof f.name !== "string") continue;
    if (typeof f.text === "string") note.push(`[File ${f.name}]\n${f.text.slice(0, 60000)}`);
    else if (typeof f.data === "string" && typeof f.mime === "string") {
      parts.push({ inlineData: { mimeType: f.mime, data: f.data } });
      note.push(`(Attached ${f.mime.split("/")[0]} "${f.name}"${f.asset ? ` is available as asset:${f.asset}; use it with src="asset:${f.asset}"` : ""}.)`);
    }
  }
  if (note.length) content += "\n\nAttachments:\n" + note.join("\n");
  parts.unshift({ text: content });

  // Step 1 of a new site: a few questions based on the idea.
  if (mode === "questions") {
    const qbody = JSON.stringify({ systemInstruction: { parts: [{ text: QSYS }] }, contents: [{ role: "user", parts }], generationConfig: { responseMimeType: "application/json", maxOutputTokens: 800, temperature: 0.7 } });
    for (const m of MODELS.slice(0, 2)) {
      try {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, { method: "POST", signal: AbortSignal.timeout(12000), headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY }, body: qbody });
        if (!r.ok) continue;
        const d = await r.json();
        const t = ((d.candidates && d.candidates[0] && d.candidates[0].content.parts) || []).map((p) => p.text || "").join("").replace(/^```json|```$/g, "");
        const j = JSON.parse(t);
        return res.status(200).json({ questions: (j.questions || []).filter((q) => q && q.q && Array.isArray(q.options)).slice(0, 3) });
      } catch (_) {}
    }
    return res.status(200).json({ questions: [] });
  }

  // A short idea first gets a detailed brief from an "art director", so your own prompts work as well as the long example prompts.
  if (mode !== "questions" && !(typeof currentHtml === "string" && currentHtml) && prompt.length < 500) {
    for (const m of MODELS.slice(0, 1)) {
      let got = false;
      for (const th of [true, false]) {
        try {
          const gc = { maxOutputTokens: 1500, temperature: 0.9 }; if (th) gc.thinkingConfig = { thinkingLevel: "minimal" };
          const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, { method: "POST", signal: AbortSignal.timeout(15000), headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY }, body: JSON.stringify({ systemInstruction: { parts: [{ text: BRIEFSYS }] }, contents: [{ role: "user", parts: [{ text: content }] }], generationConfig: gc }) });
          if (r.status === 400 && th) continue;
          if (!r.ok) break;
          const d = await r.json();
          const b = ((d.candidates && d.candidates[0] && d.candidates[0].content && d.candidates[0].content.parts) || []).map((p) => p.text || "").join("").trim();
          if (b.length > 100) { parts[0].text += `\n\nCreative brief (follow it closely, but keep any name, colours or details the user gave):\n${b.slice(0, 5000)}`; got = true; }
          break;
        } catch (_) { break; }
      }
      if (got) break;
    }
  }

  const t0 = Date.now();
  const left = () => BUDGET_MS - (Date.now() - t0);
  const all = new AbortController();
  const budgetTimer = setTimeout(() => all.abort(), BUDGET_MS);

  const open = async (model, withThinking, signal) => {
    const generationConfig = { maxOutputTokens: 16000, temperature: 0.8 };
    if (withThinking) generationConfig.thinkingConfig = { thinkingLevel: "low" };
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse`, {
      method: "POST", signal,
      headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM }] },
        contents: [{ role: "user", parts }],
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
      if (st.kind === "openai") { const t = d.choices && d.choices[0] && d.choices[0].delta && d.choices[0].delta.content; if (t) out.push(t); continue; }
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
    const timer = setTimeout(stop, Math.min(FIRST, Math.max(3000, left())));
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
      if (!st.first.length) return { r: { ok: false, status: 502 }, data: {}, text: "empty answer" };
      return { r: out.r, ok: true, st };
    } catch (e) {
      clearTimeout(timer);
      try { c.abort(); } catch (_) {}
      return { r: { ok: false, status: 0 }, data: {}, text: "no answer in time" }; // silent or unreachable
    }
  };

  const attemptOpenAI = async (p) => {
    const c = new AbortController();
    const stop = () => c.abort();
    all.signal.addEventListener("abort", stop);
    const timer = setTimeout(stop, Math.min(FIRST, Math.max(3000, left())));
    try {
      const r = await fetch(p.base + "/chat/completions", {
        method: "POST", signal: c.signal,
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + p.key },
        body: JSON.stringify({ model: p.model, stream: true, max_tokens: 7000, temperature: 0.8, messages: [{ role: "system", content: SYSTEM }, { role: "user", content: parts[0].text }] })
      });
      if (!r.ok) { clearTimeout(timer); const text = await r.text(); let data = {}; try { data = JSON.parse(text); } catch (_) {} return { r, data, text }; }
      const st = { kind: "openai", buf: "", dec: new TextDecoder(), reader: r.body.getReader(), first: [] };
      while (!st.first.length) {
        const { done, value } = await st.reader.read();
        if (done) break;
        st.first = extract(st, value);
      }
      clearTimeout(timer);
      if (!st.first.length) return { r: { ok: false, status: 502 }, data: {}, text: "empty answer" };
      return { r, ok: true, st };
    } catch (e) {
      clearTimeout(timer);
      try { c.abort(); } catch (_) {}
      return { r: { ok: false, status: 0 }, data: {}, text: "no answer in time" };
    }
  };

  try {
    let got = null, last = null;
    const dead = new Set();
    const log = []; // what went wrong, per try, so you can see the real reason
    const TRIES = [{ t: "g", id: MODELS[0] }, ...PROVIDERS.map((p) => ({ t: "o", id: p.name, p })), ...MODELS.slice(1).map((m) => ({ t: "g", id: m }))];
    for (let i = 0; i < 12 && left() > 15000 && dead.size < TRIES.length; i++) {
      const tr = TRIES[i % TRIES.length];
      if (dead.has(tr.id)) continue;
      const out = tr.t === "g" ? await attempt(tr.id) : await attemptOpenAI(tr.p);
      if (out.ok) { got = out; break; }
      last = out;
      const s = out.r.status;
      log.push(tr.id + ": " + s + " " + String((out.data && out.data.error && (out.data.error.message || out.data.error)) || out.text || "no answer").replace(/\s+/g, " ").slice(0, 100));
      if ([400, 401, 403, 404, 413, 429].includes(s)) dead.add(tr.id); // this one cannot be used right now: move on to the next
      await sleep(600);
    }

    if (!got) {
      const detail = " Details: " + log.slice(-6).join(" | ");
      const s = last ? last.r.status : 0;
      const data = (last && last.data) || {};
      if (dead.size >= TRIES.length && (s === 401 || s === 403 || s === 400 || s === 404))
        return res.status(502).json({ error: ((data.error && data.error.message) || ("The AI service refused the request (" + s + ").")) + detail });
      if (s === 429) return res.status(429).json({ error: "Too many requests right now. Wait a minute and try again." + detail });
      return res.status(503).json({ error: (PROVIDERS.length ? "All the AIs failed this time. Wait a minute and press Build again." : "Google’s AI failed and no free backup AI is set up yet. Add a free GROQ_API_KEY or MISTRAL_API_KEY in Vercel.") + detail });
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
