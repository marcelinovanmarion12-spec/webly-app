// Serves a picture the image AI made for a site: /api/img?id=...  (stored in Firestore, cached forever)
const P = "https://firestore.googleapis.com/v1/projects/webly-6d611/databases/(default)/documents";
const K = process.env.FIREBASE_API_KEY || "AIzaSyCKLZ_SAxbKAbZ_yYBV1lbdDaw_b5A8I8o";
module.exports = async (req, res) => {
  const id = String((req.query && req.query.id) || "").replace(/[^a-z0-9]/gi, "").slice(0, 24);
  if (!id) return res.status(400).end();
  try {
    const r = await fetch(`${P}/images/${id}?key=${K}`);
    if (!r.ok) return res.status(404).end();
    const f = (await r.json()).fields || {};
    const buf = Buffer.from((f.data && f.data.stringValue) || "", "base64");
    if (!buf.length) return res.status(404).end();
    res.setHeader("Content-Type", (f.mime && f.mime.stringValue) || "image/jpeg");
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    return res.status(200).send(buf);
  } catch (_) { return res.status(502).end(); }
};
