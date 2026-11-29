import { auth } from "./firebase-init.js";
import {
  GoogleAuthProvider, signInWithPopup, createUserWithEmailAndPassword,
  signInWithEmailAndPassword, sendPasswordResetEmail, onAuthStateChanged, updateProfile
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

const $ = (id) => document.getElementById(id);
const GO = "app.html";
let mode = "in";
let signingUp = false;

onAuthStateChanged(auth, (user) => { if (user && !signingUp) location.replace(GO); });

function say(text, ok) { const m = $("msg"); m.textContent = text; m.className = "msg" + (ok ? " ok" : ""); }

function friendly(err) {
  const map = {
    "auth/invalid-email": "That email doesn’t look right.",
    "auth/missing-password": "Enter your password.",
    "auth/weak-password": "Use a password with at least 6 characters.",
    "auth/email-already-in-use": "This email already has an account. Switch to Log in.",
    "auth/invalid-credential": "Wrong email or password.",
    "auth/user-not-found": "No account with this email. Switch to Create account.",
    "auth/wrong-password": "Wrong email or password.",
    "auth/too-many-requests": "Too many tries. Wait a few minutes and try again.",
    "auth/popup-closed-by-user": "Google sign-in was closed. Try again.",
    "auth/popup-blocked": "Your browser blocked the Google pop-up. Allow pop-ups and try again.",
    "auth/unauthorized-domain": "Add this website’s domain in Firebase → Authentication → Settings → Authorized domains.",
    "auth/network-request-failed": "No connection. Check your internet and try again."
  };
  return map[err.code] || "Something went wrong. Try again.";
}

function setMode(m) {
  mode = m; const up = m === "up";
  $("tab-in").setAttribute("aria-selected", String(!up));
  $("tab-up").setAttribute("aria-selected", String(up));
  $("title").textContent = up ? "Create your account." : "Welcome back.";
  $("sub").textContent = up ? "It takes less than a minute." : "Log in to continue to Webly.";
  $("submit").textContent = up ? "Create account" : "Log in";
  $("name").hidden = $("l-name").hidden = !up;
  $("forgot").hidden = up;
  $("password").autocomplete = up ? "new-password" : "current-password";
  say("");
}
$("tab-in").onclick = () => setMode("in");
$("tab-up").onclick = () => setMode("up");

async function run(btn, fn) {
  btn.disabled = true; say("");
  try { await fn(); } catch (e) { signingUp = false; say(friendly(e)); } finally { btn.disabled = false; }
}

$("form").addEventListener("submit", (e) => {
  e.preventDefault();
  const email = $("email").value.trim(), pass = $("password").value, name = $("name").value.trim();
  if (!email || !pass) { say("Enter your email and password."); return; }
  run($("submit"), async () => {
    if (mode === "up") {
      signingUp = true;
      const cred = await createUserWithEmailAndPassword(auth, email, pass);
      if (name) await updateProfile(cred.user, { displayName: name });
      location.replace(GO);
    } else {
      await signInWithEmailAndPassword(auth, email, pass);
    }
  });
});

$("google").onclick = () => run($("google"), () => signInWithPopup(auth, new GoogleAuthProvider()));

$("forgot").onclick = () => {
  const email = $("email").value.trim();
  if (!email) { say("Type your email above, then click “Forgot password?”."); return; }
  run($("forgot"), async () => { await sendPasswordResetEmail(auth, email); say("Reset link sent. Check your inbox and spam folder.", true); });
};
