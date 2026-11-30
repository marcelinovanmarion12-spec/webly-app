// Free image maker that has NO daily allowance: AI Horde (volunteer computers around the world).
// It works with a queue, so the page asks for a picture (POST) and then checks back (GET) until it is ready.
// Anonymous use works (key 0000000000, lowest priority). A free account at aihorde.net gives a faster queue: add it as HORDE_API_KEY.
const FIREBASE_KEY = process.env.FIREBASE_API_KEY || "AIzaSyCKLZ_SAxbKAbZ_yYBV1lbdDaw_b5A8I8o";
const B = "https://aihorde.net/api/v2/generate";
const H = () => ({ apikey: process.env.HORDE_API_KEY || "0000000000", "Client-Agent": "webly:1.0:webly-builder", "Content-Type": "application/json" });

module.exports = async (req, res) => {
  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!token) return res.status(401).json({ error: "Please log in again." });
  try {
    const v = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${FIREBASE_KEY}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idToken: token }) });
    if (!v.ok) return res.status(401).json({ error: "Please log in again." });
  } catch (_) { return res.status(502).json({ error: "Could not check your login." }); }

  try {
    if (req.method === "POST") {
      const q = String((req.body || {}).q || "").trim().slice(0, 300);
      if (!q) return res.status(400).json({ error: "No description." });
      const body = {
        prompt: `photorealistic professional photograph, ${q}, natural light, sharp focus, highly detailed ### text, letters, watermark, blurry, low quality, cartoon, anime, deformed`,
        params: { width: 704, height: 384, steps: 25, cfg_scale: 6, sampler_name: "k_euler_a", n: 1 },
        nsfw: false, censor_nsfw: true, r2: true, slow_workers: true
      };
      const r = await fetch(B + "/async", { method: "POST", headers: H(), body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.id) return res.status(502).json({ error: "The free queue refused the request: " + String(d.message || r.status).slice(0, 160) });
      return res.status(200).json({ id: d.id });
    }
    const id = String((req.query || {}).id || "").replace(/[^a-zA-Z0-9-]/g, "");
    if (!id) return res.status(400).json({ error: "No id." });
    const c = await (await fetch(`${B}/check/${id}`, { headers: H(), signal: AbortSignal.timeout(15000) })).json().catch(() => ({}));
    if (c.faulted) return res.status(200).json({ done: true, error: "The free queue could not make this picture." });
    if (!c.done) return res.status(200).json({ done: false, wait: c.wait_time || 0, pos: c.queue_position || 0 });
    const s = await (await fetch(`${B}/status/${id}`, { headers: H(), signal: AbortSignal.timeout(15000) })).json().catch(() => ({}));
    const g = s.generations && s.generations[0];
    if (!g || !g.img) return res.status(200).json({ done: true, error: "The free queue returned no picture." });
    if (/^https?:/.test(g.img)) {
      const ir = await fetch(g.img, { signal: AbortSignal.timeout(20000) });
      if (!ir.ok) return res.status(200).json({ done: true, error: "Could not download the picture." });
      const buf = Buffer.from(await ir.arrayBuffer());
      return res.status(200).json({ done: true, mime: ir.headers.get("content-type") || "image/webp", data: buf.toString("base64") });
    }
    return res.status(200).json({ done: true, mime: "image/webp", data: g.img });
  } catch (_) { return res.status(502).json({ error: "Could not reach the free queue." }); }
};
