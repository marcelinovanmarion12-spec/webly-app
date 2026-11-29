// Serves a published site (name.webly.app or /s/name) and counts visitors.
const P = "https://firestore.googleapis.com/v1/projects/webly-6d611/databases/(default)/documents";
const K = process.env.FIREBASE_API_KEY || "AIzaSyCKLZ_SAxbKAbZ_yYBV1lbdDaw_b5A8I8o";
const J = { "Content-Type": "application/json" };

async function hit(name, v, first) {
  await fetch(`${P}/hits/${name}/live/${v}?key=${K}&updateMask.fieldPaths=t`, { method: "PATCH", headers: J, body: JSON.stringify({ fields: { t: { integerValue: String(Date.now()) } } }) });
  if (!first) return;
  const base = `${P}/hits/${name}`;
  const g = await fetch(`${base}?key=${K}`);
  if (g.status === 404) { await fetch(`${base}?key=${K}&currentDocument.exists=false`, { method: "PATCH", headers: J, body: JSON.stringify({ fields: { views: { integerValue: "1" } } }) }); return; }
  if (g.ok) {
    const d = await g.json(); const n = Number(d.fields.views.integerValue) + 1;
    await fetch(`${base}?key=${K}&currentDocument.updateTime=${encodeURIComponent(d.updateTime)}`, { method: "PATCH", headers: J, body: JSON.stringify({ fields: { views: { integerValue: String(n) } } }) });
  }
}

module.exports = async (req, res) => {
  const q = req.query || {};
  const name = String(q.name || "").toLowerCase().replace(/[^a-z0-9-]/g, "");
  if (q.hit) {
    const v = String(q.v || "").replace(/[^a-z0-9]/gi, "").slice(0, 24);
    if (name && v.length > 3) { try { await hit(name, v, !!q.first); } catch (_) {} }
    return res.status(204).end();
  }
  if (!name || ["www", "app", "api"].includes(name)) { res.writeHead(302, { Location: "/login" }); return res.end(); }
  let html = "";
  try {
    const r = await fetch(`${P}/published/${name}?key=${K}`);
    if (r.ok) { const d = await r.json(); html = (d.fields && d.fields.html && d.fields.html.stringValue) || ""; }
  } catch (_) {}
  if (!html) {
    return res.status(404).setHeader("Content-Type", "text/html; charset=utf-8").send(`<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><body style="font-family:system-ui;display:grid;place-items:center;height:100vh;margin:0;background:#f8f3ef;color:#14110f;text-align:center"><div><h1 style="font-weight:400;font-size:44px;margin:0 0 8px">Nothing here yet</h1><p>${name}.webly.app is not published.</p></div>`);
  }
  const beacon = `<script>(function(){try{var v=localStorage.wv||(localStorage.wv=Math.random().toString(36).slice(2,14))}catch(e){var v=Math.random().toString(36).slice(2,14)}function h(f){fetch('/api/site?hit=1&name=${name}&v='+v+(f?'&first=1':''),{keepalive:true}).catch(function(){})}h(1);setInterval(h,20000)})()</script>`;
  html = /<\/body>/i.test(html) ? html.replace(/<\/body>/i, beacon + "</body>") : html + beacon;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=0, s-maxage=15");
  return res.status(200).send(html);
};
