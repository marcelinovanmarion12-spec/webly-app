import { auth, db } from "./firebase-init.js";
import { onAuthStateChanged, signOut, updateProfile, updatePassword, reauthenticateWithCredential, EmailAuthProvider, sendEmailVerification, sendPasswordResetEmail, deleteUser } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { doc, setDoc, getDoc, getDocs, deleteDoc, collection, query, where } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const $ = (id) => document.getElementById(id);
let user = null, html = "", busy = false;

onAuthStateChanged(auth, (u) => {
  if (!u) { location.replace("login.html"); return; }
  user = u; $("who").textContent = u.displayName || u.email; loadHome();
});
$("logout").onclick = async () => { await signOut(auth); location.replace("login.html"); };

/* enable send buttons only when there is text */
function wire(input, btn) { input.addEventListener("input", () => { btn.disabled = busy || !input.value.trim(); }); }
wire($("home-input"), $("home-send")); wire($("chat-input"), $("chat-send"));
function enter(input, form) {
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); if (input.value.trim()) form.requestSubmit(); }
  });
}
enter($("home-input"), $("home-form")); enter($("chat-input"), $("chat-form"));

document.querySelectorAll(".ideas button").forEach((b) => b.onclick = () => {
  $("home-input").value = b.dataset.p; $("home-send").disabled = false; $("home-input").focus();
});

function add(kind, text) {
  const d = document.createElement("div"); d.className = "m " + kind; d.textContent = text;
  $("msgs").appendChild(d); $("msgs").scrollTop = $("msgs").scrollHeight; return d;
}

/* The preview frame is locked down for safety, so browser storage is blocked inside it.
   This small script gives the site a temporary in-memory storage so it still runs, and reports script errors. */
const SHIM = "<script>(function(){function mk(){var m={};return{getItem:function(k){return Object.prototype.hasOwnProperty.call(m,k)?m[k]:null},setItem:function(k,v){m[k]=String(v)},removeItem:function(k){delete m[k]},clear:function(){m={}},key:function(i){return Object.keys(m)[i]||null},get length(){return Object.keys(m).length}}}['localStorage','sessionStorage'].forEach(function(n){try{window[n].getItem('x')}catch(e){try{Object.defineProperty(window,n,{value:mk(),configurable:true})}catch(_){}}});window.addEventListener('error',function(e){try{parent.postMessage({webly:1,type:'error',msg:String(e.message||'error')},'*')}catch(_){}});window.addEventListener('load',function(){setTimeout(function(){try{parent.postMessage({webly:1,type:'ready',len:((document.body&&document.body.innerText)||'').trim().length},'*')}catch(_){}},800)});['pushState','replaceState'].forEach(function(k){try{var o=history[k];history[k]=function(){try{return o.apply(history,arguments)}catch(e){}}}catch(_){}});try{document.cookie}catch(e){var ck='';try{Object.defineProperty(document,'cookie',{get:function(){return ck},set:function(v){ck=String(v)},configurable:true})}catch(_){}}})();<\/script>";

/* Link guard: inside a site, only in-page links (#about) and full web links (https://...) may be followed.
   A link like href="/" or href="/login" would otherwise jump into Webly itself and show the login page. */
const LINKS = "<script>document.addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('a');if(!a)return;var h=a.getAttribute('href')||'';if(h.charAt(0)==='#'||h==='')return;if(/^(https?:|mailto:|tel:)/i.test(h)){if(/^https?:/i.test(h))a.target='_blank';return}e.preventDefault()},true);document.addEventListener('submit',function(e){var f=e.target;var a=f&&f.getAttribute&&f.getAttribute('action');if(a&&!/^https?:/i.test(a))e.preventDefault()},true)<\/script>";

let compat = false; // "full preview" mode, used only when the safe preview cannot draw a site
function renderPreview(h) {
  $("frame").setAttribute("sandbox", "allow-scripts allow-forms allow-modals allow-popups" + (compat ? " allow-same-origin" : ""));
  $("frame").srcdoc = prep(withPay(inline(h)));
}
const FIX = "<style>*{animation:none!important;transition:none!important}[class*=reveal],[class*=fade],[class*=anim],[data-aos]{opacity:1!important;transform:none!important;visibility:visible!important}</style>";
function prep(h) {
  if (/<head[^>]*>/i.test(h)) return h.replace(/<head[^>]*>/i, (m) => m + SHIM);
  if (/<html[^>]*>/i.test(h)) return h.replace(/<html[^>]*>/i, (m) => m + SHIM);
  return SHIM + h;
}
let autoTried = false;
window.addEventListener("message", (e) => {
  if (e.source !== $("frame").contentWindow || !e.data || !e.data.webly || busy || !html) return;
  const d = e.data, ready = d.type === "ready";
  const bad = ready ? d.len < 20 : !/^Script error\.?$|ResizeObserver/i.test(String(d.msg));
  if (!bad) return;
  if (!compat) { compat = true; renderPreview(html); add("ai", "The safe preview could not draw this site, so I switched to full preview mode."); return; }
  if (ready || autoTried) return;
  autoTried = true; // each request gets one automatic repair, so it can never loop
  generate("Fix this error that happens when the site runs. Return the complete corrected site and change nothing else. Error: " + d.msg, true);
});

function showView(which) {
  const code = which === "code";
  $("b-prev").setAttribute("aria-pressed", String(!code));
  $("b-code").setAttribute("aria-pressed", String(code));
  $("frame").hidden = code || !html; $("code").hidden = !code || !html;
  $("empty").hidden = !!html;
}
$("b-prev").onclick = () => showView("prev");
$("b-code").onclick = () => showView("code");

function setSite(h) {
  html = h; renderPreview(h); $("code").textContent = h;
  $("open").disabled = $("download").disabled = $("publish").disabled = false; showView("prev");
}

$("open").onclick = () => {
  const url = URL.createObjectURL(new Blob([withPay(inline(html))], { type: "text/html" }));
  window.open(url, "_blank");
};
$("download").onclick = () => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([withPay(inline(html))], { type: "text/html" }));
  a.download = "my-site.html"; a.click();
};

$("new").onclick = () => {
  if (busy) return;
  html = ""; compat = false; cur = null; assets = []; files = []; chips(); $("msgs").innerHTML = ""; $("frame").srcdoc = ""; $("code").textContent = "";
  $("open").disabled = $("download").disabled = $("publish").disabled = true; showView("prev");
  $("builder").hidden = true; $("home").hidden = false; loadHome(); $("home-input").value = ""; $("home-send").disabled = true;
};

function tidy(t, final) {
  let h = t.replace(/^\s*```(?:html)?\s*/i, "").replace(/```\s*$/, "");
  const start = h.search(/<!doctype html|<html/i);
  if (start > 0) h = h.slice(start);
  if (final) {
    const end = h.toLowerCase().lastIndexOf("</html>");
    if (end > -1) h = h.slice(0, end + 7);
    // If the AI ran out of room, close any open tags so the site still opens.
    const open = (a, b) => (h.match(new RegExp("<" + a + "[\\s>]", "gi")) || []).length > (h.match(new RegExp("</" + b + ">", "gi")) || []).length;
    if (open("style", "style")) h += "\n</style>";
    if (open("script", "script")) h += "\n</script>";
    if (!/<\/body>/i.test(h)) h += "\n</body>";
    if (!/<\/html>/i.test(h)) h += "\n</html>";
  }
  return h;
}

/* Finds JavaScript syntax errors in the site's own scripts (it only checks, it does not run them). */
function scriptErrors(h) {
  const errs = [];
  h.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (m, attrs, code) => {
    const ty = attrs.match(/type\s*=\s*["']?([^"'\s>]+)/i);
    if (/\bsrc\s*=/i.test(attrs) || (ty && !/javascript/i.test(ty[1])) || !code.trim()) return m;
    try { new Function(code); } catch (e) { errs.push(e.message); }
    return m;
  });
  return errs;
}
function dropBrokenScripts(h) {
  return h.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (m, attrs, code) => {
    const ty = attrs.match(/type\s*=\s*["']?([^"'\s>]+)/i);
    if (/\bsrc\s*=/i.test(attrs) || (ty && !/javascript/i.test(ty[1])) || !code.trim()) return m;
    try { new Function(code); return m; } catch (e) { return ""; }
  });
}

/* Asks the server for a site and reads it as it arrives. */
async function fetchSite(prompt, base, onProgress, extra) {
  const token = await user.getIdToken();
  const res = await fetch("/api/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
    body: JSON.stringify({ prompt, currentHtml: base || undefined, ...extra })
  });
  if (!res.ok) {
    let data = {};
    try { data = await res.json(); } catch (_) {}
    throw new Error(data.error || (res.status === 404
      ? "The AI part only runs once the site is on Vercel. Deploy it, then try again."
      : "The server stopped (error " + res.status + "). Try again."));
  }
  const reader = res.body.getReader(), dec = new TextDecoder();
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    text += dec.decode(value, { stream: true });
    if (onProgress) onProgress(text);
  }
  text += dec.decode();
  if (!/<\w/.test(text)) throw new Error("The AI did not return a website. Try again.");
  return text;
}

async function generate(prompt, auto, quiet, answers) {
  busy = true; $("chat-send").disabled = true; $("home-send").disabled = true;
  if (!auto) { if (!quiet) add("user", prompt); autoTried = false; }
  const wait = add("ai", auto ? "Found a problem while running your site. Fixing it…"
    : "Building your site. Big sites can take a couple of minutes, so please keep this page open");
  wait.classList.add("dots");
  let last = 0;
  const progress = (text) => {
    wait.textContent = "Writing your site… " + Math.round(text.length / 1000) + " KB so far";
    if (Date.now() - last > 2500 && /<body/i.test(text)) {
      last = Date.now();
      // live preview without scripts, so half-written code can't cause errors
      const view = tidy(text, true).replace(/<script\b[\s\S]*?(<\/script>|$)/gi, "");
      $("frame").srcdoc = inline(view) + FIX; $("code").textContent = text; html = view; showView("prev");
    }
  };
  const base = html;
  try {
    let text = await fetchSite(prompt, auto ? base : (base || undefined), progress, auto ? {} : { files: fileParts(), answers });
    let complete = /<\/html>/i.test(text);
    let site = tidy(text, true);
    // Check the code before showing it. If it has an error, the AI fixes it automatically.
    for (let n = 0; n < 2 && scriptErrors(site).length; n++) {
      wait.classList.add("dots"); wait.textContent = "Found a small error in the code. Fixing it automatically";
      try { site = tidy(await fetchSite("Fix this JavaScript syntax error and return the complete corrected site. Change nothing else. Error: " + scriptErrors(site)[0], site, null), true); }
      catch (_) { break; }
    }
    let removed = false;
    if (scriptErrors(site).length) { site = dropBrokenScripts(site); removed = true; }
    html = site; renderPreview(site.replace(/webly:([^"')<>]+)/g, GRAY)); $("code").textContent = site; showView("prev");
    wait.classList.add("dots"); wait.textContent = "Creating your images"; site = await resolveImages(site, (t) => { wait.textContent = t; }); setSite(site); save(prompt).then(loadHome).catch(() => {});
    if (imgNote) {
      const m = add("ai err", imgNote), b = document.createElement("button");
      b.type = "button"; b.className = "ghost"; b.textContent = "Try the pictures again"; b.onclick = () => { b.remove(); retryImages(); };
      m.append(document.createElement("br"), b); imgNote = "";
    }
    if (!auto) { files = []; chips(); }
    wait.classList.remove("dots");
    wait.textContent = removed ? "Your site is ready. One script could not be repaired, so I removed it to keep the site error-free. Ask me to add that feature again."
      : complete ? "Your site is ready. Tell me what you want to change."
      : "Your site is ready, but it was very long so the end may be cut short. Ask me to finish or simplify it.";
  } catch (e) {
    html = base; if (base) { renderPreview(base); $("code").textContent = base; }
    wait.classList.remove("dots"); wait.classList.add("err"); wait.textContent = e.message;
  } finally {
    busy = false; $("chat-send").disabled = !$("chat-input").value.trim();
  }
}

$("home-form").addEventListener("submit", (e) => {
  e.preventDefault(); const p = $("home-input").value.trim(); if (!p || busy) return;
  $("home-input").value = "";
  ask(p);
});
$("chat-form").addEventListener("submit", (e) => {
  e.preventDefault(); const p = $("chat-input").value.trim(); if (!p || busy) return;
  $("chat-input").value = ""; generate(p);
});


/* ===== attachments: photos, files, audio, video ===== */
let files = [], assets = [], cur = null;
const inlineWith = (h, as, rel) => h.replace(/webly:([^"')<>]+)/g, () => GRAY).replace(/asset:(\d+)/g, (m, n) => as[n - 1] || m).replace(/img:([a-z0-9]{12})/g, (m, i) => (rel ? "" : location.origin) + "/api/img?id=" + i);
const inline = (h, rel) => inlineWith(h, assets, rel);
const fileParts = () => files.map((f) => f.text != null ? { name: f.name, text: f.text } : { name: f.name, mime: f.mime, data: f.data, asset: f.asset });
function chips() {
  document.querySelectorAll(".chips").forEach((c) => {
    c.innerHTML = "";
    files.forEach((f, i) => { const s = document.createElement("span"); s.textContent = f.name.slice(0, 18) + " ✕"; s.onclick = () => { files.splice(i, 1); chips(); }; c.append(s); });
  });
}
function shrink(file) {
  return new Promise((ok, no) => {
    const img = new Image();
    img.onload = () => { const k = Math.min(1, 1000 / Math.max(img.width, img.height)), c = document.createElement("canvas"); c.width = img.width * k; c.height = img.height * k; c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); ok(c.toDataURL("image/jpeg", 0.72)); };
    img.onerror = no; img.src = URL.createObjectURL(file);
  });
}
async function addFiles(list) {
  for (const f of list) {
    if (files.length >= 6 || files.reduce((n, x) => n + (x.data || x.text || "").length, 0) > 3.2e6) { alert("That is the maximum for one message."); break; }
    try {
      if (f.type.startsWith("image/")) { const d = await shrink(f); assets.push(d); files.push({ name: f.name, mime: "image/jpeg", data: d.split(",")[1], asset: assets.length }); }
      else if (/^text\/|json$/.test(f.type) || /\.(txt|md|csv|json)$/i.test(f.name)) files.push({ name: f.name, text: (await f.text()).slice(0, 60000) });
      else if (f.size < 2.5e6 && /^(application\/pdf|audio\/|video\/)/.test(f.type)) {
        const b = new Uint8Array(await f.arrayBuffer()); let s = "";
        for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode.apply(null, b.subarray(i, i + 8192));
        files.push({ name: f.name, mime: f.type, data: btoa(s) });
      } else alert(f.name + " is too big or not supported (max 2.5 MB). For big videos, paste a link in your message instead.");
    } catch (_) { alert("Could not read " + f.name); }
  }
  chips();
}
["home-file", "chat-file"].forEach((id) => $(id).addEventListener("change", async (e) => { await addFiles([...e.target.files]); e.target.value = ""; }));

/* ===== photos made by the image AI ===== */
function shrinkData(u, max) {
  return new Promise((ok, no) => {
    const i = new Image();
    i.onload = () => {
      let w = Math.min(1600, i.width), q = 0.86, o;
      for (let n = 0; n < 6; n++) {
        const c = document.createElement("canvas"); c.width = w; c.height = Math.round(i.height * w / i.width);
        c.getContext("2d").drawImage(i, 0, 0, c.width, c.height); o = c.toDataURL("image/jpeg", q);
        if (o.length < max) break; q -= 0.06; w = Math.round(w * 0.9);
      }
      ok(o);
    };
    i.onerror = no; i.src = u;
  });
}
const GRAY = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 800"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#d9cfc6"/><stop offset="1" stop-color="#8f847b"/></linearGradient></defs><rect width="1200" height="800" fill="url(#g)"/></svg>');
/* The image AI makes every photo (up to 8 per round). Each one is saved in your database and used as img:ID. */
let imgErr = "", imgNote = "";
async function resolveImages(h, say) {
  const qs = [...new Set([...h.matchAll(/webly:([^"')<>]+)/g)].map((m) => m[1].trim()))].slice(0, 6);
  const map = {}; let done = 0, next = 0; imgErr = ""; imgNote = "";
  const one = async (q, k) => {
    for (let t = 0; t < 2 && !map[q]; t++) {
      try {
        const token = await user.getIdToken();
        const r = await fetch("/api/aiimage", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + token }, body: JSON.stringify({ q, hero: k === 0 }) });
        const d = await r.json().catch(() => ({}));
        if (d.data) {
          const src = "data:" + d.mime + ";base64," + d.data;
          const id = (Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2)).padEnd(12, "0").slice(0, 12);
          try {
            const jpg = await shrinkData(src, k === 0 ? 900000 : 700000);
            await setDoc(doc(db, "images", id), { owner: user.uid, mime: "image/jpeg", data: jpg.split(",")[1], at: Date.now() });
            map[q] = "img:" + id;
          } catch (_) { // no database access yet: keep a smaller copy inside the site itself
            assets.push(await shrinkData(src, 140000)); map[q] = "asset:" + assets.length;
          }
        } else imgErr = d.error || ("The image service answered with error " + r.status + (r.status === 404 ? ". The file api/aiimage.js is not uploaded to GitHub yet." : "."));
      } catch (_) { imgErr = imgErr || "Could not reach the image service."; }
      if (!map[q] && t === 0) await new Promise((r) => setTimeout(r, 1500));
    }
    done++; if (say) say("Creating your images (" + done + "/" + qs.length + ")");
  };
  const pool = async () => { while (next < qs.length) { const k = next++; await one(qs[k], k); } };
  await Promise.all([pool(), pool()]);
  const failed = qs.filter((q) => !map[q]).length;
  if (failed) imgNote = failed + " of " + qs.length + " pictures could not be made. " + imgErr;
  return h.replace(/webly:([^"')<>]+)/g, (m, q) => map[q.trim()] || m); // pictures that failed stay as gray boxes and can be retried
}
async function retryImages() {
  if (busy || !html) return; busy = true;
  const w = add("ai", "Creating your images"); w.classList.add("dots");
  try { const h = await resolveImages(html, (t) => { w.textContent = t; }); setSite(h); if (cur) await save(cur.prompt); } catch (_) {}
  w.classList.remove("dots"); w.textContent = imgNote || "Your pictures are ready.";
  if (imgNote) w.classList.add("err");
  busy = false;
}

/* ===== questions about the new site, then build ===== */
async function ask(p) {
  $("home").hidden = true; $("builder").hidden = false; add("user", p);
  const w = add("ai", "Thinking about your site"); w.classList.add("dots");
  let qs = [];
  try {
    const token = await user.getIdToken();
    const r = await fetch("/api/generate", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + token }, body: JSON.stringify({ mode: "questions", prompt: p, files: fileParts() }) });
    qs = ((await r.json()).questions || []).slice(0, 3);
  } catch (_) {}
  w.classList.remove("dots");
  if (!qs.length) { w.remove(); return generate(p, false, true); }
  w.textContent = "A few quick questions so your site fits you (tap an answer, or just build):";
  const box = document.createElement("div"); box.className = "qs"; const ans = {};
  qs.forEach((q) => {
    const d = document.createElement("div"); d.className = "q"; d.innerHTML = "<b></b><div class='opts'></div>"; d.firstChild.textContent = q.q;
    q.options.slice(0, 5).forEach((o) => { const b = document.createElement("button"); b.type = "button"; b.textContent = o; b.onclick = () => { ans[q.q] = o; [...d.lastChild.children].forEach((x) => x.classList.toggle("on", x === b)); }; d.lastChild.append(b); });
    box.append(d);
  });
  const go = document.createElement("button"); go.type = "button"; go.className = "primary"; go.textContent = "Build my site";
  go.onclick = () => { box.remove(); generate(p, false, true, Object.entries(ans).map(([k, v]) => k + ": " + v).join("\n")); };
  box.append(go); $("msgs").append(box); $("msgs").scrollTop = $("msgs").scrollHeight;
}

/* ===== saving + history ===== */
async function save(prompt) {
  const t = (html.match(/<title[^>]*>([^<]{1,60})/i) || [])[1];
  if (!cur) cur = { id: Math.random().toString(36).slice(2, 12), prompt, created: Date.now() };
  cur.title = t || cur.title || prompt.slice(0, 40);
  const data = { owner: user.uid, title: cur.title, prompt: cur.prompt, html, assets, sub: cur.sub || "", pay: cur.pay || {}, paypal: cur.paypal || null, created: cur.created, updatedAt: Date.now() };
  if (JSON.stringify(data).length > 950000) { add("ai err", "This site is too big to save (images take a lot of space). Remove an image and try again."); return; }
  await setDoc(doc(db, "sites", cur.id), data);
}
function openSite(r) {
  cur = { id: r.id, prompt: r.prompt, created: r.created, title: r.title, sub: r.sub, pay: r.pay || {}, paypal: r.paypal || null }; assets = r.assets || []; files = []; chips();
  $("msgs").innerHTML = ""; $("home").hidden = true; $("builder").hidden = false; $("d-hist").close();
  add("ai", "Opened “" + r.title + "”. Tell me what you want to change."); setSite(r.html);
}
$("b-hist").onclick = async () => {
  $("d-hist").showModal(); const L = $("hlist"); L.textContent = "Loading…";
  try {
    const s = await getDocs(query(collection(db, "sites"), where("owner", "==", user.uid)));
    const rows = s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => b.updatedAt - a.updatedAt);
    L.innerHTML = rows.length ? "" : "No sites yet. Build your first one!";
    rows.forEach((r) => {
      const d = document.createElement("div"); d.className = "hrow";
      d.innerHTML = "<div><b></b><small></small></div><span><button type='button' class='ghost o'>Open</button><button type='button' class='ghost x'>Delete</button></span>";
      d.querySelector("b").textContent = r.title;
      d.querySelector("small").textContent = new Date(r.updatedAt).toLocaleString() + (r.sub ? " · live at " + r.sub + "." + DOMAIN : "");
      d.querySelector(".o").onclick = () => openSite(r);
      d.querySelector(".x").onclick = async () => { if (!confirm("Delete this site?")) return; if (r.sub) await deleteDoc(doc(db, "published", r.sub)).catch(() => {}); await deleteDoc(doc(db, "sites", r.id)); d.remove(); };
      L.append(d);
    });
  } catch (e) { L.textContent = "Could not load your sites. Did you add the Firestore rules?"; }
};

/* ===== publish + stats ===== */
const DOMAIN = "webly.app";
let timer;
const DOMAIN_READY = false; // change to true after the domain webly.app is connected to this project
function links() {
  const box = $("plink"); box.textContent = ""; if (!cur || !cur.sub) return;
  const a = (u) => { const x = document.createElement("a"); x.href = u; x.target = "_blank"; x.rel = "noopener"; x.textContent = u; return x; };
  const br = () => document.createElement("br");
  box.append("Your site is live here (works now): ", br(), a(location.origin + "/s/" + cur.sub), br(), br());
  if (DOMAIN_READY) box.append("Also at: ", a("https://" + cur.sub + "." + DOMAIN));
  else box.append(cur.sub + "." + DOMAIN + " starts working after the domain " + DOMAIN + " is connected to this project.");
}
function tab(t) {
  ["pub", "pay", "stats"].forEach((k) => { $("p-" + k).hidden = k !== t; $("t-" + k).setAttribute("aria-pressed", String(k === t)); });
  clearInterval(timer); if (t === "stats") { pull(); timer = setInterval(pull, 5000); }
  if (t === "pay") drawPay();
}
async function pull() {
  const s = cur && cur.sub; $("s-url").textContent = s ? s + "." + DOMAIN : "Publish your site first to see visitors.";
  if (!s) return;
  try {
    const h = await getDoc(doc(db, "hits", s)); $("s-views").textContent = h.exists() ? h.data().views : 0;
    $("s-live").textContent = (await getDocs(query(collection(db, "hits", s, "live"), where("t", ">", Date.now() - 45000)))).size;
  } catch (_) {}
}
$("publish").onclick = () => {
  $("sub").value = cur.sub || ""; $("pmsg").textContent = ""; $("unpub").hidden = !cur.sub;
  $("do-pub").textContent = cur.sub ? "Update site" : "Publish"; links(); tab("pub"); $("d-pub").showModal();
};
$("t-pub").onclick = () => tab("pub"); $("t-stats").onclick = () => tab("stats");
$("d-pub").addEventListener("close", () => clearInterval(timer));
document.querySelectorAll("[data-close]").forEach((b) => b.onclick = () => b.closest("dialog").close());
$("do-pub").onclick = async () => {
  const s = $("sub").value.trim().toLowerCase(), m = $("pmsg"), b = $("do-pub"); m.className = "msg";
  if (!/^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/.test(s) || ["www", "app", "api", "admin", "login", "mail", "webly", "ftp"].includes(s)) { m.textContent = "Use 3–30 letters, numbers or dashes (not a reserved name)."; return; }
  b.disabled = true; m.textContent = "Publishing…";
  try {
    const ex = await getDoc(doc(db, "published", s));
    if (ex.exists() && ex.data().owner !== user.uid) { m.textContent = s + "." + DOMAIN + " is already taken. Try another name."; return; }
    const out = withPay(inline(html, true));
    if (out.length > 950000) { m.textContent = "The site is too big to publish. Remove an image."; return; }
    if (cur.sub && cur.sub !== s) await deleteDoc(doc(db, "published", cur.sub));
    await setDoc(doc(db, "published", s), { owner: user.uid, siteId: cur.id, html: out, at: Date.now() });
    cur.sub = s; await save(cur.prompt);
    m.className = "msg ok"; m.textContent = "Your site is live!"; $("unpub").hidden = false; b.textContent = "Update site"; links();
  } catch (e) { m.textContent = "Could not publish. Check the Firestore rules. " + (e.code || ""); } finally { b.disabled = false; }
};
$("unpub").onclick = async () => {
  if (!cur.sub || !confirm("Take this site offline?")) return;
  await deleteDoc(doc(db, "published", cur.sub)); cur.sub = ""; await save(cur.prompt); $("d-pub").close();
};

/* ===== settings + security ===== */
const sm = (t, ok) => { $("smsg").textContent = t; $("smsg").className = "msg" + (ok ? " ok" : ""); };
$("b-set").onclick = () => {
  const u = auth.currentUser, pw = u.providerData.some((p) => p.providerId === "password");
  $("set-name").value = u.displayName || ""; $("set-mail").textContent = u.email + (u.emailVerified ? " (verified)" : " (not verified)");
  $("set-pw").hidden = !pw; $("set-google").hidden = pw;
  $("set-last").textContent = "Signed up: " + u.metadata.creationTime + " · Last sign-in: " + u.metadata.lastSignInTime; sm(""); $("d-set").showModal();
};
$("save-name").onclick = async () => { try { await updateProfile(auth.currentUser, { displayName: $("set-name").value.trim() }); $("who").textContent = $("set-name").value.trim() || auth.currentUser.email; sm("Saved.", 1); } catch (_) { sm("Could not save."); } };
$("send-verify").onclick = async () => { try { await sendEmailVerification(auth.currentUser); sm("Verification email sent.", 1); } catch (_) { sm("Try again in a few minutes."); } };
$("send-reset").onclick = async () => { try { await sendPasswordResetEmail(auth, auth.currentUser.email); sm("Reset link sent to your email.", 1); } catch (_) { sm("Could not send it."); } };
$("change-pw").onclick = async () => {
  const u = auth.currentUser; if ($("new-pw").value.length < 6) return sm("New password needs 6+ characters.");
  try { await reauthenticateWithCredential(u, EmailAuthProvider.credential(u.email, $("old-pw").value)); await updatePassword(u, $("new-pw").value); $("old-pw").value = $("new-pw").value = ""; sm("Password changed.", 1); }
  catch (_) { sm("Wrong current password, or log in again first."); }
};
$("del-acc").onclick = async () => {
  const u = auth.currentUser; if ($("del-confirm").value !== "DELETE") return sm("Type DELETE to confirm.");
  try {
    const s = await getDocs(query(collection(db, "sites"), where("owner", "==", u.uid)));
    for (const d of s.docs) { if (d.data().sub) await deleteDoc(doc(db, "published", d.data().sub)).catch(() => {}); await deleteDoc(d.ref); }
    await deleteUser(u); location.replace("login.html");
  } catch (_) { sm("For safety, log out and log in again, then try again."); }
};
$("set-out").onclick = () => $("logout").click();


/* ===== ideas (shuffle) ===== */
const IDEAS = [
  ["Yoga studio with class booking", "Make a yoga studio website with a weekly class schedule and a booking form"],
  ["Wedding photographer gallery", "Make a wedding photographer portfolio with a gallery, packages and a contact form"],
  ["Coffee shop with loyalty card", "Make a coffee shop website with a menu, opening hours and a digital loyalty card"],
  ["Streetwear clothing store", "Make a streetwear clothing store with a product grid, sizes and a cart"],
  ["Personal trainer landing page", "Make a landing page for a personal trainer with programs, pricing and results"],
  ["Restaurant with reservations", "Make a restaurant website with menu tabs, a story section and table reservations"],
  ["Sports club with a schedule", "Make a sports club website with a weekly schedule that visitors or I can fill in"],
  ["Music producer portfolio", "Make a dark portfolio site for a music producer with a beat player list and booking"],
  ["Barbershop with booking", "Make a barbershop website with services, prices, barbers and an appointment form"],
  ["Plant shop", "Make an online plant shop with care guides, a product grid and a cart"]
];
function ideas() {
  const box = document.querySelector(".ideas"); box.innerHTML = "";
  [...IDEAS].sort(() => Math.random() - 0.5).slice(0, 4).forEach(([label, p]) => {
    const b = document.createElement("button"); b.type = "button"; b.textContent = label;
    b.onclick = () => { $("home-input").value = p; $("home-send").disabled = false; $("home-input").focus(); };
    box.append(b);
  });
}
$("shuffle").onclick = ideas; ideas();

/* ===== your sites on the home page (empty until you build one) ===== */
let mine = [], hf = "all";
const ago = (t) => { const m = Math.floor((Date.now() - t) / 60000); if (m < 1) return "just now"; if (m < 60) return m + " min ago"; const h = Math.floor(m / 60); if (h < 24) return h + " h ago"; const d = Math.floor(h / 24); return d + (d === 1 ? " day ago" : " days ago"); };
async function loadHome() {
  if (!user) return;
  try {
    const s = await getDocs(query(collection(db, "sites"), where("owner", "==", user.uid)));
    mine = s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((x, y) => y.updatedAt - x.updatedAt);
  } catch (_) { mine = []; }
  drawHome();
}
function drawHome() {
  const pub = mine.filter((r) => r.sub);
  $("h-all").textContent = "All (" + mine.length + ")"; $("h-pub").textContent = "Published (" + pub.length + ")";
  $("home-hist").hidden = !mine.length;
  $("h-all").setAttribute("aria-pressed", String(hf === "all")); $("h-pub").setAttribute("aria-pressed", String(hf === "pub"));
  const L = $("h-list"); L.innerHTML = "";
  (hf === "pub" ? pub : mine).slice(0, 24).forEach((r) => {
    const c = document.createElement("div"); c.className = "hcard";
    const th = document.createElement("div"); th.className = "thumb";
    const f = document.createElement("iframe"); f.setAttribute("sandbox", ""); f.loading = "lazy"; f.tabIndex = -1; f.title = r.title;
    f.srcdoc = inlineWith((r.html || "").replace(/<script[\s\S]*?<\/script>/gi, ""), r.assets || [], false); th.append(f);
    const t = document.createElement("div"), b = document.createElement("b"), sm = document.createElement("small");
    b.textContent = r.title; sm.textContent = "Updated " + ago(r.updatedAt);
    if (r.sub) { const lv = document.createElement("span"); lv.className = "live"; lv.textContent = " · Live"; sm.append(lv); }
    t.append(b, sm);
    const acts = document.createElement("div"); acts.className = "acts";
    const del = document.createElement("button"); del.type = "button"; del.className = "ghost"; del.textContent = "Delete";
    del.onclick = async (e) => { e.stopPropagation(); if (!confirm("Delete this site?")) return; if (r.sub) await deleteDoc(doc(db, "published", r.sub)).catch(() => {}); await deleteDoc(doc(db, "sites", r.id)); mine = mine.filter((x) => x.id !== r.id); drawHome(); };
    acts.append(del);
    c.onclick = () => openSite(r); c.append(th, t, acts); L.append(c);
  });
}
$("h-all").onclick = () => { hf = "all"; drawHome(); };
$("h-pub").onclick = () => { hf = "pub"; drawHome(); };
$("b-hist").onclick = () => { if (busy) return; $("new").click(); $("home-hist").scrollIntoView({ behavior: "smooth" }); };

/* ===== is the address free? (checked while you type) ===== */
const RESERVED = ["www", "app", "api", "admin", "login", "mail", "webly", "ftp"];
let ct;
$("sub").addEventListener("input", () => {
  clearTimeout(ct); const s = $("sub").value.trim().toLowerCase(), m = $("pmsg"); m.className = "msg";
  if (s.length < 3) { m.textContent = ""; return; }
  ct = setTimeout(async () => {
    if (!/^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/.test(s) || RESERVED.includes(s)) { m.textContent = "Use 3–30 letters, numbers or dashes (not a reserved name)."; return; }
    try {
      const ex = await getDoc(doc(db, "published", s));
      if (ex.exists() && ex.data().owner !== user.uid) m.textContent = "✗ " + s + "." + DOMAIN + " is already taken. Try “" + s + "-2” or “get-" + s + "”.";
      else { m.className = "msg ok"; m.textContent = "✓ " + s + "." + DOMAIN + " is available"; }
    } catch (_) {}
  }, 400);
});


/* ===== payments: Buy now buttons -> the owner's own payment links (Stripe Payment Links) ===== */
function products() {
  const seen = {}, out = [];
  new DOMParser().parseFromString(inline(html), "text/html").querySelectorAll("[data-product]").forEach((el) => {
    const n = el.getAttribute("data-product");
    if (n && !seen[n]) { seen[n] = 1; out.push({ n, p: el.getAttribute("data-price") || "" }); }
  });
  return out;
}
function drawPay() {
  const L = $("pay-list"); L.innerHTML = ""; $("paymsg").textContent = "";
  const ps = html ? products() : [];
  $("pay-empty").hidden = ps.length > 0; $("pay-body").hidden = !ps.length;
  $("pp-user").value = (cur && cur.paypal && cur.paypal.u) || ""; $("pp-cur").value = (cur && cur.paypal && cur.paypal.c) || "EUR";
  ps.forEach(({ n, p }) => {
    const row = document.createElement("div"), l = document.createElement("label"), i = document.createElement("input");
    row.className = "payrow"; l.textContent = n + (p ? "  ·  " + p : "");
    i.placeholder = "https://buy.stripe.com/…"; i.value = ((cur && cur.pay) || {})[n] || ""; i.dataset.n = n;
    row.append(l, i); L.append(row);
  });
}
$("t-pay").onclick = () => tab("pay");
$("pay-save").onclick = async () => {
  const m = $("paymsg"), pay = {}; m.className = "msg";
  for (const i of $("pay-list").querySelectorAll("input")) {
    const v = i.value.trim(); if (!v) continue;
    if (!/^https:\/\/[^\s]+$/i.test(v)) { m.textContent = "A payment link must start with https://"; return; }
    pay[i.dataset.n] = v;
  }
  cur.pay = pay;
  const u = $("pp-user").value.trim().replace(/^.*paypal\.me\//i, "").replace(/[^A-Za-z0-9._-]/g, "");
  cur.paypal = u ? { u, c: $("pp-cur").value } : null;
  try {
    await save(cur.prompt); renderPreview(html); m.className = "msg ok";
    m.textContent = cur.sub ? "Saved. Go to the Publish tab and press “Update site” to put it live." : "Saved. Publish your site to put the buttons live.";
  } catch (_) { m.textContent = "Could not save. Check the Firestore rules."; }
};
/* This small script runs inside the published site: Buy now -> PayPal.me/Stripe link of the SELLER. */
function payRuntime(PAY, PP) {
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-product]"); if (!b) return;
    e.preventDefault();
    var u = PAY[b.getAttribute("data-product")];
    if (!u && PP) {
      var s = String(b.getAttribute("data-price") || "").replace(/[^0-9.,]/g, "");
      if (s.indexOf(",") > -1 && s.indexOf(".") > -1) s = s.replace(/\./g, "");
      var p = parseFloat(s.replace(",", "."));
      if (p > 0) u = "https://www.paypal.me/" + PP.u + "/" + p.toFixed(2) + PP.c;
    }
    if (!u) { alert("Payments are not set up for this product yet."); return; }
    try { if (window.top === window) location.href = u; else window.open(u, "_blank", "noopener"); } catch (x) { window.open(u, "_blank", "noopener"); }
  }, true);
}
function withPay(h) {
  const j = (o) => JSON.stringify(o).replace(/</g, "\\u003c");
  const s = LINKS + "<script>(" + payRuntime.toString() + ")(" + j((cur && cur.pay) || {}) + "," + j((cur && cur.paypal) || null) + ")<\/script>";
  return /<\/body>/i.test(h) ? h.replace(/<\/body>/i, () => s + "</body>") : h + s;
}
