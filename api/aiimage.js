// Makes one realistic photo from a text description.
// 1) FREE: FLUX.1 on your own Cloudflare Workers AI account (CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN).
// 2) FREE backup: Pollinations, only when you add a free POLLINATIONS_API_KEY (anonymous use is blocked for shared servers).
// 3) Only if IMAGE_PROVIDER=google: Google's Gemini image models (needs billing on Google's side).
//    Optional: IMAGE_MODEL, IMAGE_STEPS (1-8, default 4), IMAGE_PROVIDER=cloudflare (Cloudflare only).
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

// Two free models on your own Cloudflare account:
//  - SDXL-Lightning (beta, listed at $0.00 per step): fast, so it makes the normal pictures.
//  - FLUX.1 schnell (counts against the 10,000 free neurons per day): best quality, so it makes the hero picture.
const CF = {
  flux: { path: "@cf/black-forest-labs/flux-1-schnell", bodies: (q) => [{ prompt: `Photorealistic professional photograph, ${q}. Natural lighting, sharp focus, rich detail, shot on a full-frame camera with an 85mm lens, shallow depth of field, high resolution. No text, no letters, no watermark.`, steps: Math.min(8, Math.max(1, Number(process.env.IMAGE_STEPS) || 4)) }] },
  light: { path: "@cf/bytedance/stable-diffusion-xl-lightning", bodies: (q) => {
    const prompt = `photorealistic photo, ${q}, natural light, sharp focus, high detail, professional photography`.slice(0, 230);
    return [{ prompt, negative_prompt: "text, letters, watermark, logo, blurry, low quality, cartoon, deformed", width: 1024, height: 576, num_steps: 4, guidance: 1.5 }, { prompt, num_steps: 4 }];
  } }
};
async function cloudflare(kind, q) {
  const id = process.env.CLOUDFLARE_ACCOUNT_ID, tk = process.env.CLOUDFLARE_API_TOKEN;
  if (!id || !tk) return { off: true };
  let err = "";
  for (const body of CF[kind].bodies(q)) {
    const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${id}/ai/run/${CF[kind].path}`, {
      method: "POST", signal: AbortSignal.timeout(40000),
      headers: { Authorization: "Bearer " + tk, "Content-Type": "application/json" }, body: JSON.stringify(body)
    });
    const type = r.headers.get("content-type") || "";
    if (r.ok && type.startsWith("image/")) { // some models send the picture itself
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > 5000) return { mime: type.split(";")[0], data: buf.toString("base64") };
      err = "Cloudflare sent an empty picture."; continue;
    }
    const d = await r.json().catch(() => ({}));
    const img = d.result && d.result.image;
    if (r.ok && img) return { mime: "image/jpeg", data: img };
    const msg = (d.errors && d.errors[0] && d.errors[0].message) || "";
    if (r.status === 401 || r.status === 403) return { err: "Cloudflare refused the token. Create a new token with the “Workers AI” template and check the account ID." };
    if (r.status === 429 || /limit|quota|neurons/i.test(msg)) return { err: "Today's free Cloudflare allowance is used up. It resets every day." };
    err = ("Cloudflare said: " + (msg || "error " + r.status)).slice(0, 200);
    if (r.status !== 400) break; // 400 = this setting was not accepted, try the simpler one
  }
  return { err };
}

async function pollinations(q, deadline) {
  const prompt = `photorealistic professional photograph, ${q}, natural light, sharp focus, rich detail, high resolution, no text, no watermark`;
  const key = process.env.POLLINATIONS_API_KEY, seed = Math.floor(Math.random() * 1e6);
  const url = key
    ? `https://gen.pollinations.ai/image/${encodeURIComponent(prompt)}?model=flux&width=1280&height=720&nologo=true&seed=${seed}&key=${key}`
    : `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?model=flux&width=1280&height=720&nologo=true&seed=${seed}`;
  let msg = "";
  for (let t = 0; t < 3 && deadline - Date.now() > 12000; t++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(Math.min(35000, deadline - Date.now() - 2000)) });
      const type = r.headers.get("content-type") || "";
      if (r.ok && type.startsWith("image/")) {
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.length > 5000) return { mime: type.split(";")[0], data: buf.toString("base64") };
      }
      msg = "Pollinations answered " + r.status + ".";
    } catch (_) { msg = "Pollinations was too slow."; }
    await new Promise((r) => setTimeout(r, 6000)); // free use without a key allows about one picture per 15 seconds
  }
  return { err: msg };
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

  const deadline = Date.now() + 55000;
  // Free route first: your own Cloudflare account. The hero picture gets FLUX (best), the others SDXL-Lightning (free).
  let cfNote = "";
  const order = (req.body || {}).hero ? ["flux", "light"] : ["light", "flux"];
  for (const kind of order) {
    try {
      const c = await cloudflare(kind, q);
      if (c.data) return res.status(200).json({ mime: c.mime, data: c.data, model: kind });
      if (c.off) { cfNote = "The free image AI is not set up yet: add CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in Vercel. "; break; }
      if (c.err && !cfNote.includes(c.err)) cfNote += c.err + " ";
    } catch (_) { if (!cfNote.includes("Could not reach")) cfNote += "Could not reach Cloudflare. "; }
  }
  if (process.env.IMAGE_PROVIDER === "cloudflare") return res.status(502).json({ error: cfNote.trim() });
  // Free backup: Pollinations.
  let pNote = "";
  if (process.env.POLLINATIONS_API_KEY) try {
    const p = await pollinations(q, deadline);
    if (p.data) return res.status(200).json({ mime: p.mime, data: p.data, model: "pollinations-flux" });
    pNote = (p.err || "") + " ";
  } catch (_) { pNote = "Pollinations could not be reached. "; }
  // Google's image models need billing, so they are only tried when you ask for it.
  if (process.env.IMAGE_PROVIDER !== "google") return res.status(502).json({ error: ("The free image AIs are busy or used up for now. " + cfNote + pNote + "Try again in a minute.").replace(/The free image AI is not set up yet: add CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in Vercel\. /, "") });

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
  return res.status(502).json({ error: cfNote + pNote + friendly(lastStatus, lastMsg) });
};
