
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.0/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/13.5.0/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/13.5.0/firebase-firestore.js";
import { getStorage } from "https://www.gstatic.com/firebasejs/13.5.0/firebase-storage.js";

const firebaseConfig = {
    apiKey: "AIzaSyAU9FfPGGmXcBfbycHPbDO05BM3-RVKtB8",
    authDomain: "an-nibras-online-madrasah.firebaseapp.com",
    projectId: "an-nibras-online-madrasah",
    storageBucket: "an-nibras-online-madrasah.firebasestorage.app",
    messagingSenderId: "583162526279",
    appId: "1:583162526279:web:0975b38b7bf2e25fb10f62",
    measurementId: "G-Y50PKSYDW2"
};

const app = initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const db = getFirestore(app);
export const storage = getStorage(app);
