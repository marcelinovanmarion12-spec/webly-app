import { auth } from "./firebase-init.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

const $ = (id) => document.getElementById(id);
let user = null, html = "", busy = false;

onAuthStateChanged(auth, (u) => {
  if (!u) { location.replace("login.html"); return; }
  user = u; $("who").textContent = u.displayName || u.email;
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
const SHIM = "<script>(function(){function mk(){var m={};return{getItem:function(k){return Object.prototype.hasOwnProperty.call(m,k)?m[k]:null},setItem:function(k,v){m[k]=String(v)},removeItem:function(k){delete m[k]},clear:function(){m={}},key:function(i){return Object.keys(m)[i]||null},get length(){return Object.keys(m).length}}}['localStorage','sessionStorage'].forEach(function(n){try{window[n].getItem('x')}catch(e){try{Object.defineProperty(window,n,{value:mk(),configurable:true})}catch(_){}}});window.addEventListener('error',function(e){try{parent.postMessage({webly:1,msg:String(e.message||'error')},'*')}catch(_){}});})();<\/script>";
function prep(h) {
  if (/<head[^>]*>/i.test(h)) return h.replace(/<head[^>]*>/i, (m) => m + SHIM);
  if (/<html[^>]*>/i.test(h)) return h.replace(/<html[^>]*>/i, (m) => m + SHIM);
  return SHIM + h;
}
let errShown = false;
window.addEventListener("message", (e) => {
  if (e.source !== $("frame").contentWindow || !e.data || !e.data.webly || errShown) return;
  errShown = true; add("ai err", "Your site has a script error (" + e.data.msg + "). Tell me to fix it and I will.");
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
  html = h; errShown = false; $("frame").srcdoc = prep(h); $("code").textContent = h;
  $("open").disabled = $("download").disabled = false; showView("prev");
}

$("open").onclick = () => {
  const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
  window.open(url, "_blank");
};
$("download").onclick = () => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([html], { type: "text/html" }));
  a.download = "my-site.html"; a.click();
};

$("new").onclick = () => {
  if (busy) return;
  html = ""; $("msgs").innerHTML = ""; $("frame").srcdoc = ""; $("code").textContent = "";
  $("open").disabled = $("download").disabled = true; showView("prev");
  $("builder").hidden = true; $("home").hidden = false; $("home-input").value = ""; $("home-send").disabled = true;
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

async function generate(prompt) {
  busy = true; $("chat-send").disabled = true; $("home-send").disabled = true;
  add("user", prompt);
  const wait = add("ai", "Building your site. Big sites can take a couple of minutes, so please keep this page open"); wait.classList.add("dots");
  try {
    const token = await user.getIdToken();
    const res = await fetch("/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify({ prompt, currentHtml: html || undefined })
    });
    if (!res.ok) {
      let data = {};
      try { data = await res.json(); } catch (_) {}
      throw new Error(data.error || (res.status === 404
        ? "The AI part only runs once the site is on Vercel. Deploy it, then try again."
        : "The server stopped (error " + res.status + "). Try again."));
    }
    // The site arrives piece by piece: show it while it is being written.
    const reader = res.body.getReader(), dec = new TextDecoder();
    let text = "", last = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      text += dec.decode(value, { stream: true });
      wait.textContent = "Writing your site… " + Math.round(text.length / 1000) + " KB so far";
      if (Date.now() - last > 2500 && /<body/i.test(text)) { last = Date.now(); html = tidy(text, true); $("frame").srcdoc = prep(html); $("code").textContent = html; showView("prev"); }
    }
    text += dec.decode();
    if (!/<\w/.test(text)) throw new Error("The AI did not return a website. Try again.");
    const complete = /<\/html>/i.test(text);
    setSite(tidy(text, true));
    wait.classList.remove("dots");
    wait.textContent = complete ? "Your site is ready. Tell me what you want to change."
      : "Your site is ready, but it was very long so the end may be cut short. Ask me to finish or simplify it.";
  } catch (e) {
    wait.classList.remove("dots"); wait.classList.add("err"); wait.textContent = e.message;
  } finally {
    busy = false; $("chat-send").disabled = !$("chat-input").value.trim();
  }
}

$("home-form").addEventListener("submit", (e) => {
  e.preventDefault(); const p = $("home-input").value.trim(); if (!p || busy) return;
  $("home").hidden = true; $("builder").hidden = false; $("home-input").value = "";
  generate(p);
});
$("chat-form").addEventListener("submit", (e) => {
  e.preventDefault(); const p = $("chat-input").value.trim(); if (!p || busy) return;
  $("chat-input").value = ""; generate(p);
});
