// Makes one realistic photo from a text description with Google's Gemini image models ("Nano Banana").
// Uses GEMINI_API_KEY. Optional: IMAGE_MODEL (one or more model names, separated by commas).
const FIREBASE_KEY = process.env.FIREBASE_API_KEY || "AIzaSyCKLZ_SAxbKAbZ_yYBV1lbdDaw_b5A8I8o";
const MODELS = (process.env.IMAGE_MODEL || "gemini-3.1-flash-lite-image,gemini-3.1-flash-image,gemini-2.5-flash-image").split(",").map((s) => s.trim()).filter(Boolean);

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  if (!process.env.GEMINI_API_KEY) return res.status(500).json({ error: "No GEMINI_API_KEY on the server." });
  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!token) return res.status(401).json({ error: "Please log in again." });
  try {
    const v = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${FIREBASE_KEY}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idToken: token }) });
    if (!v.ok) return res.status(401).json({ error: "Please log in again." });
  } catch (_) { return res.status(502).json({ error: "Could not check your login." }); }

  const q = String((req.body || {}).q || "").trim().slice(0, 300);
  if (!q) return res.status(400).json({ error: "No description." });
  const prompt = `A photorealistic, high-resolution professional photograph: ${q}. Natural light, sharp focus, rich detail, professional composition. No text, no letters, no watermark, no logos.`;

  for (const m of MODELS) {
    for (const cfg of [{ responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "16:9" } }, { responseModalities: ["IMAGE"] }]) {
      try {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, {
          method: "POST", signal: AbortSignal.timeout(45000),
          headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY },
          body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: cfg })
        });
        if (!r.ok) { if (r.status === 400 && cfg.imageConfig) continue; break; } // retry without the size setting, else next model
        const d = await r.json();
        const parts = (d.candidates && d.candidates[0] && d.candidates[0].content && d.candidates[0].content.parts) || [];
        const p = parts.find((x) => x.inlineData || x.inline_data);
        if (p) { const i = p.inlineData || p.inline_data; return res.status(200).json({ mime: i.mimeType || i.mime_type || "image/png", data: i.data }); }
        break;
      } catch (_) { break; }
    }
  }
  return res.status(502).json({ error: "No image could be made right now." });
};
