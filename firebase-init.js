import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// Your Firebase keys (these are safe to be public in a website)
const firebaseConfig = {
  apiKey: "AIzaSyCKLZ_SAxbKAbZ_yYBV1lbdDaw_b5A8I8o",
  authDomain: "webly-6d611.firebaseapp.com",
  projectId: "webly-6d611",
  appId: "1:437403053738:web:99539bf62d5571e0456ad3"
};
const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
