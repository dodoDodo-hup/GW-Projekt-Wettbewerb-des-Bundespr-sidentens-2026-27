import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getFirestore, collection, doc, setDoc, onSnapshot } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

/* Passwort zum Bearbeiten (Hinweis: steht für jeden sichtbar im Code, siehe Erklärung) */
const PASSWORD = "schlesien123";

/* >>> HIER DEINE FIREBASE-DATEN EINTRAGEN (siehe Anleitung) <<< */
const firebaseConfig = {apiKey: "AIzaSyBCKGgRwMtmXn-5KtAwX5edppDD24GWpvc",
  authDomain: "schlesischesessen.firebaseapp.com",
  projectId: "schlesischesessen",
  storageBucket: "schlesischesessen.firebasestorage.app",
  messagingSenderId: "385273733255",
  appId: "1:385273733255:web:ffe273a009c4dd4aae5822"
};
  apiKey: "DEIN_API_KEY",
  authDomain: "DEIN_PROJEKT.firebaseapp.com",
  projectId: "DEIN_PROJEKT",
  storageBucket: "DEIN_PROJEKT.firebasestorage.app",
  messagingSenderId: "DEINE_SENDER_ID",
  appId: "DEINE_APP_ID"
};

(function () {
  var COLORS = ["--a1", "--a2", "--a3", "--a4", "--a5"];
  var DEFAULT_INTRO = "Willkommen! Hier sammeln wir gemeinsam Notizen. Such dir unten einen Tab aus oder spring direkt zu einem Bereich.";
  var LOCAL_KEY = "notizen-v1-local";
  var ACTIVE_KEY = "notizen-active";
  var UNLOCK_KEY = "notizen-unlocked";

  var state = {
    title: "Meine Notizen",
    intro: DEFAULT_INTRO,
    tabs: [0, 1, 2, 3, 4].map(function (i) { return { name: "Tab " + (i + 1), text: "" }; })
  };
  var active = 0;
  var mode = "pending";      // pending | shared | local
  var readOnly = false;
  var unlocked = false;
  try { unlocked = sessionStorage.getItem(UNLOCK_KEY) === "1"; } catch (e) {}
  var fs = null;
  var renaming = -1;
  var tabEls = [];
  var timers = {}, busy = {}, again = {};

  try {
    var a = parseInt(localStorage.getItem(ACTIVE_KEY), 10);
    if (a >= 0 && a < 5) active = a;
  } catch (e) {}

  var titleEl = document.getElementById("title");
  var introEl = document.getElementById("intro");
  var jumpEl = document.getElementById("jump");
  var tabsEl = document.getElementById("tabs");
  var panel = document.getElementById("panel");
  var editor = document.getElementById("editor");
  var statusEl = document.getElementById("status");
  var hintEl = document.getElementById("hint");
  var renameBtn = document.getElementById("rename");

  function setStatus(t) { statusEl.textContent = t; }

  function applyLock() {
    var lock = mode === "pending" || readOnly || !unlocked;
    titleEl.readOnly = lock;
    introEl.readOnly = lock;
    editor.readOnly = lock;
    renameBtn.disabled = lock;
  }

  function renderJump() {
    jumpEl.innerHTML = "";
    state.tabs.forEach(function (t, i) {
      var b = document.createElement("button");
      b.type = "button";
      b.style.setProperty("--c", "var(" + COLORS[i] + ")");
      var n = document.createElement("span");
      n.className = "name";
      n.textContent = t.name;
      var p = document.createElement("span");
      p.className = "peek";
      var first = t.text.split("\n").filter(function (s) { return s.trim(); })[0];
      p.textContent = first ? first.trim() : "Noch leer";
      b.appendChild(n);
      b.appendChild(p);
      b.addEventListener("click", function () {
        select(i);
        tabsEl.scrollIntoView({ behavior: "smooth", block: "start" });
        if (!editor.readOnly) editor.focus({ preventScroll: true });
      });
      jumpEl.appendChild(b);
    });
  }

  function build() {
    tabsEl.innerHTML = "";
    tabEls = state.tabs.map(function (t, i) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "tab";
      b.id = "tab-" + i;
      b.setAttribute("role", "tab");
      b.setAttribute("aria-controls", "panel");
      b.style.setProperty("--c", "var(" + COLORS[i] + ")");
      var l = document.createElement("span");
      l.className = "label";
      l.textContent = t.name;
      b.appendChild(l);
      b.addEventListener("click", function () { select(i); });
      b.addEventListener("dblclick", function () { if (!renameBtn.disabled) startRename(i); });
      b.addEventListener("keydown", function (e) {
        if (e.target !== b) return;
        var n = null;
        if (e.key === "ArrowRight") n = (i + 1) % 5;
        if (e.key === "ArrowLeft") n = (i + 4) % 5;
        if (e.key === "Home") n = 0;
        if (e.key === "End") n = 4;
        if (n !== null) { e.preventDefault(); select(n); tabEls[n].focus(); }
      });
      tabsEl.appendChild(b);
      return b;
    });
  }

  function select(i) {
    active = i;
    tabEls.forEach(function (b, k) {
      var on = k === i;
      b.setAttribute("aria-selected", on ? "true" : "false");
      b.tabIndex = on ? 0 : -1;
    });
    panel.setAttribute("aria-labelledby", "tab-" + i);
    document.documentElement.style.setProperty("--accent", "var(" + COLORS[i] + ")");
    editor.value = state.tabs[i].text;
    renderJump();
    try { localStorage.setItem(ACTIVE_KEY, String(i)); } catch (e) {}
  }

  /* ---------- saving ---------- */
  function payload(key) {
    if (key === "meta") return { title: state.title, intro: state.intro };
    var i = parseInt(key.slice(1), 10);
    return { name: state.tabs[i].name, text: state.tabs[i].text };
  }

  function saveLocal() {
    try {
      localStorage.setItem(LOCAL_KEY, JSON.stringify(state));
      setStatus("Gespeichert (nur auf diesem Gerät)");
    } catch (e) { setStatus("Speichern nicht möglich"); }
  }

  function persist(key) {
    if (mode === "pending" || readOnly || !unlocked) return;
    setStatus("Speichert …");
    clearTimeout(timers[key]);
    timers[key] = setTimeout(function () {
      if (mode === "local") saveLocal(); else flush(key);
    }, 600);
  }

  async function flush(key) {
    if (busy[key]) { again[key] = true; return; }
    busy[key] = true;
    try {
      do {
        again[key] = false;
        await setDoc(doc(fs, "notes", key), payload(key));
      } while (again[key]);
      setStatus("Für alle gespeichert");
    } catch (err) {
      if (err && err.code === "permission-denied") {
        readOnly = true; applyLock();
        setStatus("Nur lesen: Schreiben ist nicht erlaubt (Firebase-Regeln prüfen)");
      } else if (err && err.code === "unavailable") {
        setStatus("Speichern fehlgeschlagen, versuch es gleich nochmal");
      } else {
        setStatus("Speichern fehlgeschlagen");
      }
    }
    busy[key] = false;
  }

  /* ---------- incoming shared data ---------- */
  function applyRemote(id, data) {
    if (!data) return;
    if (id === "meta") {
      if (typeof data.title === "string") {
        state.title = data.title;
        if (document.activeElement !== titleEl) titleEl.value = data.title;
        document.title = data.title.trim() || "Meine Notizen";
      }
      if (typeof data.intro === "string") {
        state.intro = data.intro;
        if (document.activeElement !== introEl) introEl.value = data.intro;
      }
      return;
    }
    var m = /^t([0-4])$/.exec(id);
    if (!m) return;
    var i = parseInt(m[1], 10);
    if (typeof data.name === "string" && data.name && renaming !== i) {
      state.tabs[i].name = data.name;
      var l = tabEls[i].querySelector(".label");
      if (l) l.textContent = data.name;
    }
    if (typeof data.text === "string") {
      var editing = i === active && document.activeElement === editor;
      if (!editing) {
        state.tabs[i].text = data.text;
        if (i === active) editor.value = data.text;
      }
    }
  }

  /* ---------- renaming a tab ---------- */
  function startRename(i) {
    select(i);
    var l = tabEls[i].querySelector(".label");
    renaming = i;
    l.contentEditable = "true";
    l.focus();
    var r = document.createRange();
    r.selectNodeContents(l);
    var s = window.getSelection();
    s.removeAllRanges();
    s.addRange(r);
    function finish(commit) {
      l.contentEditable = "false";
      l.removeEventListener("blur", onBlur);
      l.removeEventListener("keydown", onKey);
      renaming = -1;
      var name = l.textContent.replace(/\s+/g, " ").trim().slice(0, 24);
      if (commit && name && name !== state.tabs[i].name) {
        state.tabs[i].name = name;
        persist("t" + i);
      }
      l.textContent = state.tabs[i].name;
      renderJump();
    }
    function onBlur() { finish(true); }
    function onKey(e) {
      e.stopPropagation();
      if (e.key === "Enter") { e.preventDefault(); finish(true); tabEls[i].focus(); }
      if (e.key === "Escape") { e.preventDefault(); finish(false); tabEls[i].focus(); }
    }
    l.addEventListener("blur", onBlur);
    l.addEventListener("keydown", onKey);
  }

  /* ---------- Passwort-Sperre ---------- */
  var lockForm = document.getElementById("lockform");
  var pwEl = document.getElementById("pw");
  var unlockBtn = document.getElementById("unlock");
  var lockBtn = document.getElementById("lock");
  var lockMsg = document.getElementById("lockmsg");

  function renderLock() {
    pwEl.hidden = unlocked;
    unlockBtn.hidden = unlocked;
    lockBtn.hidden = !unlocked;
    lockMsg.textContent = unlocked ? "Bearbeiten freigeschaltet" : "";
    lockMsg.className = "lockmsg";
  }
  lockForm.addEventListener("submit", function (e) {
    e.preventDefault();
    if (pwEl.value.trim() === PASSWORD) {
      unlocked = true;
      pwEl.value = "";
      try { sessionStorage.setItem(UNLOCK_KEY, "1"); } catch (err) {}
      renderLock();
      applyLock();
    } else {
      lockMsg.textContent = "Falsches Passwort";
      lockMsg.className = "lockmsg error";
      pwEl.select();
    }
  });
  lockBtn.addEventListener("click", function () {
    unlocked = false;
    try { sessionStorage.removeItem(UNLOCK_KEY); } catch (err) {}
    renderLock();
    applyLock();
  });

  /* ---------- wiring ---------- */
  titleEl.addEventListener("input", function () {
    state.title = titleEl.value;
    document.title = titleEl.value.trim() || "Meine Notizen";
    persist("meta");
  });
  introEl.addEventListener("input", function () {
    state.intro = introEl.value;
    persist("meta");
  });
  editor.addEventListener("input", function () {
    state.tabs[active].text = editor.value;
    renderJump();
    persist("t" + active);
  });
  renameBtn.addEventListener("click", function () { startRename(active); });

  titleEl.value = state.title;
  introEl.value = state.intro;
  build();
  select(active);
  renderLock();
  applyLock();
  setStatus("Verbinde …");

  /* ---------- start: shared mode if possible, else local ---------- */
  function goLocal(reason) {
    mode = "local";
    try {
      var raw = localStorage.getItem(LOCAL_KEY);
      if (raw) {
        var s = JSON.parse(raw);
        if (s && Array.isArray(s.tabs) && s.tabs.length === 5) {
          state.title = typeof s.title === "string" ? s.title : state.title;
          state.intro = typeof s.intro === "string" ? s.intro : state.intro;
          s.tabs.forEach(function (t, i) {
            if (t && typeof t.name === "string") state.tabs[i].name = t.name;
            if (t && typeof t.text === "string") state.tabs[i].text = t.text;
          });
        }
      }
    } catch (e) {}
    titleEl.value = state.title;
    introEl.value = state.intro;
    document.title = state.title.trim() || "Meine Notizen";
    build();
    select(active);
    applyLock();
    setStatus("Bereit (nur auf diesem Gerät)");
    hintEl.textContent = reason;
  }

  async function init() {
    if (!firebaseConfig.apiKey || firebaseConfig.apiKey.indexOf("DEIN") === 0) {
      goLocal("Firebase ist noch nicht eingerichtet. Alles bleibt vorerst in diesem Browser.");
      return;
    }
    try {
      fs = getFirestore(initializeApp(firebaseConfig));
    } catch (e) {
      goLocal("Verbindung zu Firebase nicht möglich. Alles bleibt in diesem Browser.");
      return;
    }
    mode = "shared";
    applyLock();
    hintEl.textContent = "Änderungen sehen alle sofort, die diese Seite geöffnet haben.";
    setStatus("Lade gemeinsame Notizen …");

    var gotFresh = false;
    var slow = setTimeout(function () {
      if (!gotFresh) setStatus("Gemeinsame Daten noch nicht erreichbar, Stand evtl. veraltet");
    }, 10000);

    onSnapshot(collection(fs, "notes"), function (snap) {
      snap.forEach(function (d) { applyRemote(d.id, d.data()); });
      renderJump();
      if (!snap.metadata.fromCache && !gotFresh) {
        gotFresh = true;
        clearTimeout(slow);
        setStatus("Bereit");
      }
    }, function (err) {
      clearTimeout(slow);
      if (err && err.code === "permission-denied") {
        readOnly = true; applyLock();
        setStatus("Kein Zugriff: Firebase-Regeln prüfen");
      } else {
        setStatus("Verbindung zu den gemeinsamen Notizen verloren");
      }
    });
  }
  init();
})();
