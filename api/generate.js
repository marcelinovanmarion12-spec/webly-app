// Vercel serverless function: turns a prompt into a website using Google Gemini (free tier available).
// Needs the environment variable GEMINI_API_KEY (Vercel → Settings → Environment Variables).
const FIREBASE_KEY = process.env.FIREBASE_API_KEY || "AIzaSyCKLZ_SAxbKAbZ_yYBV1lbdDaw_b5A8I8o";
const MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";

const SYSTEM = `You are Webly, an expert web designer and developer. You build complete websites from a short description.
Rules:
- Reply with ONE complete, self-contained HTML document and nothing else: no explanations, no markdown fences.
- Put all CSS in a <style> tag and all JavaScript in a <script> tag. No frameworks, no external files.
- You may load Google Fonts with a <link>. Do not use external images; use CSS, inline SVG or emoji for visuals.
- Make it beautiful, modern and responsive (mobile first), with real, specific copy that fits the idea. Never use lorem ipsum.
- If the user wants something they can fill in (a schedule, a list, a form), make it work with JavaScript and save the data in localStorage inside try/catch.
- Keep the document compact (under about 350 lines) so it finishes quickly.
- If you are given the current site and a change request, return the full updated document with only the requested changes.`;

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

  const ask = async (withThinking) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 52000);
    try {
      const generationConfig = { maxOutputTokens: 10000, temperature: 0.8 };
      if (withThinking) generationConfig.thinkingConfig = { thinkingLevel: "low" };
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
        method: "POST", signal: ctrl.signal,
        headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM }] },
          contents: [{ role: "user", parts: [{ text: content }] }],
          generationConfig
        })
      });
      const text = await r.text();
      let data = {};
      try { data = JSON.parse(text); } catch (_) {}
      return { r, data, text };
    } finally { clearTimeout(timer); }
  };

  try {
    let { r, data, text } = await ask(true);
    // If the model does not understand the "thinking" setting, try again without it.
    if (!r.ok && r.status === 400 && /think/i.test((data.error && data.error.message) || text)) ({ r, data, text } = await ask(false));
    if (!r.ok) {
      if (r.status === 429) return res.status(429).json({ error: "Too many requests right now. Wait a minute and try again." });
      return res.status(502).json({ error: (data.error && data.error.message) || ("The AI service returned an error (" + r.status + ").") });
    }
    const parts = (data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts) || [];
    let html = parts.map((p) => p.text || "").join("").trim();
    html = html.replace(/^```(?:html)?\s*/i, "").replace(/```\s*$/, "").trim();
    if (!html.includes("<")) return res.status(502).json({ error: "The AI did not return a website. Try again." });
    if (!/<\/html>/i.test(html)) return res.status(502).json({ error: "The site came out too long. Ask for something simpler and try again." });
    return res.status(200).json({ html });
  } catch (e) {
    if (e && e.name === "AbortError") return res.status(504).json({ error: "The AI took too long. Ask for a simpler site and try again." });
    return res.status(502).json({ error: "Could not reach the AI service. Try again." });
  }
};
