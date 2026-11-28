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
  html = h; $("frame").srcdoc = h; $("code").textContent = h;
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
    let data = {};
    try { data = await res.json(); } catch (_) {}
    if (!res.ok || !data.html) throw new Error(data.error || (res.status === 404
      ? "The AI part only runs once the site is on Vercel. Deploy it, then try again."
      : "The server stopped (error " + res.status + "). It probably took too long. Try a simpler idea, or try again."));
    setSite(data.html);
    wait.classList.remove("dots");
    wait.textContent = "Your site is ready. Tell me what you want to change.";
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
