// Makes one realistic photo from a text description.
// 1) FREE: FLUX.1 on your own Cloudflare Workers AI account (CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN).
// 2) Backup: Google's Gemini image models (needs billing on Google's side). It asks Google which image models
//    your key can use, so new model names work. Optional: IMAGE_MODEL, IMAGE_STEPS (1-8), IMAGE_PROVIDER=cloudflare.
const FIREBASE_KEY = process.env.FIREBASE_API_KEY || "AIzaSyCKLZ_SAxbKAbZ_yYBV1lbdDaw_b5A8I8o";
const DEFAULTS = ["gemini-3.1-flash-image", "gemini-3.1-flash-lite-image", "gemini-2.5-flash-image"];
const score = (n) => (/flash/.test(n) && !/lite/.test(n) ? 3 : /lite/.test(n) ? 2 : /pro/.test(n) ? 1 : 0);
let cache;

async function discover() {
  if (cache) return cache;
  try {
    const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200", { headers: { "x-goog-api-key": process.env.GEMINI_API_KEY }, signal: AbortSignal.timeout(8000) });
    const d = await r.json();
    cache = (d.models || []).filter((m) => /image/i.test(m.name) && (m.supportedGenerationMethods || []).includes("generateContent")).map((m) => m.name.replace(/^models\//, "")).sort((a, b) => score(b) - score(a));
  } catch (_) { cache = []; }
  return cache;
}

function friendly(status, msg) {
  const m = String(msg || "");
  if (status === 403 || /billing|permission|not available|free tier/i.test(m) && status !== 429)
    return "Google refused the image request" + (status ? " (" + status + ")" : "") + ". Image models usually need billing switched on for your key in Google AI Studio.";
  if (status === 429) return "Google's image limit for your key is reached (free keys have little or no image allowance). Switch on billing in Google AI Studio, or wait a minute.";
  if (status === 404 || !status) return "No image model is available for your key right now.";
  return ("Google said: " + m).slice(0, 220);
}

async function cloudflare(q) {
  const id = process.env.CLOUDFLARE_ACCOUNT_ID, tk = process.env.CLOUDFLARE_API_TOKEN;
  if (!id || !tk) return { off: true };
  const prompt = `Photorealistic professional photograph, ${q}. Natural lighting, sharp focus, rich detail, shot on a full-frame camera with an 85mm lens, shallow depth of field, high resolution. No text, no letters, no watermark.`;
  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${id}/ai/run/@cf/black-forest-labs/flux-1-schnell`, {
    method: "POST", signal: AbortSignal.timeout(40000),
    headers: { Authorization: "Bearer " + tk, "Content-Type": "application/json" },
    body: JSON.stringify({ prompt, steps: Math.min(8, Math.max(1, Number(process.env.IMAGE_STEPS) || 8)) })
  });
  const d = await r.json().catch(() => ({}));
  const img = d.result && d.result.image;
  if (r.ok && img) return { mime: "image/jpeg", data: img };
  const msg = (d.errors && d.errors[0] && d.errors[0].message) || "";
  if (r.status === 401 || r.status === 403) return { err: "Cloudflare refused the token. Create a new token with the “Workers AI” template and check the account ID." };
  if (r.status === 429 || /limit|quota|neurons/i.test(msg)) return { err: "Today's free Cloudflare allowance is used up. It resets every day." };
  return { err: ("Cloudflare said: " + (msg || "error " + r.status)).slice(0, 200) };
}

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  if (!process.env.GEMINI_API_KEY) return res.status(500).json({ error: "The server has no GEMINI_API_KEY." });
  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!token) return res.status(401).json({ error: "Please log in again." });
  try {
    const v = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${FIREBASE_KEY}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idToken: token }) });
    if (!v.ok) return res.status(401).json({ error: "Please log in again." });
  } catch (_) { return res.status(502).json({ error: "Could not check your login." }); }

  const q = String((req.body || {}).q || "").trim().slice(0, 300);
  if (!q) return res.status(400).json({ error: "No description." });
  const prompt = `A photorealistic, high-resolution professional photograph: ${q}. Natural light, sharp focus, rich detail, professional composition. No text, no letters, no watermark, no logos.`;

  // Free route first: FLUX on your own Cloudflare account.
  let cfNote = "";
  try {
    const c = await cloudflare(q);
    if (c.data) return res.status(200).json({ mime: c.mime, data: c.data, model: "flux-1-schnell" });
    cfNote = c.off ? "The free image AI is not set up yet: add CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in Vercel. " : (c.err || "") + " ";
  } catch (_) { cfNote = "Could not reach Cloudflare. "; }
  if (process.env.IMAGE_PROVIDER === "cloudflare") return res.status(502).json({ error: cfNote.trim() });

  const env = (process.env.IMAGE_MODEL || "").split(",").map((s) => s.trim()).filter(Boolean);
  const models = [...new Set([...env, ...(await discover()), ...DEFAULTS])].slice(0, 5);
  let lastStatus = 0, lastMsg = "";
  for (const m of models) {
    for (const cfg of [{ responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "16:9" } }, { responseModalities: ["IMAGE"] }, { responseModalities: ["TEXT", "IMAGE"] }]) {
      try {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, {
          method: "POST", signal: AbortSignal.timeout(40000),
          headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY },
          body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: cfg })
        });
        if (!r.ok) {
          let msg = ""; try { msg = ((await r.json()).error || {}).message || ""; } catch (_) {}
          lastStatus = r.status; lastMsg = msg;
          if (r.status === 400) continue; // try the next setting
          break;                          // try the next model
        }
        const d = await r.json();
        const parts = (d.candidates && d.candidates[0] && d.candidates[0].content && d.candidates[0].content.parts) || [];
        const p = parts.find((x) => x.inlineData || x.inline_data);
        if (p) { const i = p.inlineData || p.inline_data; return res.status(200).json({ mime: i.mimeType || i.mime_type || "image/png", data: i.data, model: m }); }
        lastStatus = 200; lastMsg = "The model answered with text only."; break;
      } catch (e) { lastMsg = String(e && e.message || e); break; }
    }
  }
  return res.status(502).json({ error: cfNote + friendly(lastStatus, lastMsg) });
};
