/* =========================================================
   WarmCheck app logic (vanilla JS, no framework)

   Sections:
   1. Helpers
   2. Router (switches between the five screens)
   ========================================================= */

'use strict';

/* Each feature adds a setup function here. They all run once the page has loaded. */
const initFns = [];
document.addEventListener('DOMContentLoaded', () => initFns.forEach((fn) => fn()));

/* =========================================================
   1. Helpers
   ========================================================= */

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

/* Show a short message at the bottom of the screen */
let toastTimer;
function toast(message) {
  const el = $('#toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
}

/* =========================================================
   2. Router
   The page is one HTML file. The URL hash (#home, #add, ...) picks the screen.
   ========================================================= */

const VIEWS = ['home', 'add', 'check', 'responder', 'tips'];
const VIEW_TITLES = {
  home: 'WarmCheck | No neighbor left in the cold',
  add: 'Add a Person | WarmCheck',
  check: 'Check List | WarmCheck',
  responder: 'Responder View | WarmCheck',
  tips: 'Safety Tips | WarmCheck'
};

function showView() {
  const wanted = location.hash.slice(1);
  const name = VIEWS.includes(wanted) ? wanted : 'home';

  $$('.view').forEach((view) => { view.hidden = view.dataset.view !== name; });
  $$('.nav a').forEach((link) => {
    if (link.dataset.nav === name) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });

  document.body.dataset.view = name;
  document.title = VIEW_TITLES[name];
  window.scrollTo(0, 0);

  // Move keyboard / screen reader focus to the new screen's heading
  const heading = $(`.view[data-view="${name}"] h1`);
  if (heading) heading.focus({ preventScroll: true });
}

initFns.push(() => {
  window.addEventListener('hashchange', showView);
  showView();
});

/* =========================================================
   3. Data layer
   One small "store" object hides where data lives:
   - Firestore (live, shared across devices) when firebase-config.js is filled in
   - localStorage (this browser only) as a demo-mode fallback

   Both offer the same functions, so the rest of the app does not care.
   Collections:  people/{id}   settings/storm  ({ active: true | false })
   ========================================================= */

/* The live data the screens draw from */
const state = {
  people: [],      // every person, each with an `id`
  storm: false,    // is Storm Mode on?
  ready: false,    // has the first data arrived?
  error: null      // text to show if the database cannot be reached
};

/* Screens register a render function here; it runs whenever data changes */
const renderers = [];
function renderAll() { renderers.forEach((fn) => fn()); }

/* True when firebase-config.js has real values and the Firebase library loaded */
function firebaseIsConfigured() {
  return typeof firebase !== 'undefined'
    && typeof firebaseConfig !== 'undefined'
    && !!firebaseConfig.apiKey
    && !firebaseConfig.apiKey.startsWith('YOUR_')
    && !firebaseConfig.projectId.startsWith('YOUR_');
}

/* ---------- Firestore store ---------- */
function createFirestoreStore() {
  firebase.initializeApp(firebaseConfig);
  const db = firebase.firestore();
  const people = db.collection('people');
  const stormDoc = db.collection('settings').doc('storm');

  /* Firestore only confirms a write once the server answers. On bad wifi that can take a
     while, so after 8 seconds we move on (Firestore keeps retrying in the background). */
  const settle = (promise) => Promise.race([promise, new Promise((resolve) => setTimeout(resolve, 8000))]);

  return {
    mode: 'firebase',

    // onSnapshot = Firestore pushes every change to us instantly
    onPeople(callback, onError) {
      return people.onSnapshot(
        (snap) => callback(snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }))),
        onError
      );
    },
    onStorm(callback) {
      return stormDoc.onSnapshot((doc) => callback(!!(doc.exists && doc.data().active)));
    },

    addPerson(person) { return settle(people.add(person)); },

    addPeople(list) {
      const batch = db.batch();
      list.forEach((person) => batch.set(people.doc(), person));
      return settle(batch.commit());
    },

    updatePerson(id, changes) { return settle(people.doc(id).update(changes)); },

    // Turning Storm Mode ON also resets everyone to "not checked" (one batch, max 500 people)
    async setStorm(active) {
      const batch = db.batch();
      if (active) {
        const snap = await people.get();
        snap.forEach((doc) => batch.update(doc.ref, { checked: false, checkedAt: null, checkedBy: null }));
      }
      batch.set(stormDoc, { active, updatedAt: Date.now() });
      return settle(batch.commit());
    }
  };
}

/* ---------- localStorage store (demo mode) ---------- */
function createLocalStore() {
  const KEY = 'warmcheck.demo';
  const listeners = new Set();

  const load = () => {
    try { return JSON.parse(localStorage.getItem(KEY)) || { people: [], storm: false }; }
    catch (err) { return { people: [], storm: false }; }
  };
  const save = (data) => {
    localStorage.setItem(KEY, JSON.stringify(data));
    listeners.forEach((fn) => fn());
  };
  const newId = () => 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  // Other tabs of the same browser update us too, so you can try the "live" feel with two tabs
  window.addEventListener('storage', (event) => {
    if (event.key === KEY) listeners.forEach((fn) => fn());
  });

  const subscribe = (read, callback) => {
    const run = () => callback(read(load()));
    listeners.add(run);
    setTimeout(run, 0);
    return () => listeners.delete(run);
  };

  return {
    mode: 'local',
    onPeople(callback) { return subscribe((d) => d.people, callback); },
    onStorm(callback) { return subscribe((d) => d.storm, callback); },

    async addPerson(person) {
      const data = load();
      data.people.push({ id: newId(), ...person });
      save(data);
    },
    async addPeople(list) {
      const data = load();
      list.forEach((person) => data.people.push({ id: newId(), ...person }));
      save(data);
    },
    async updatePerson(id, changes) {
      const data = load();
      const person = data.people.find((p) => p.id === id);
      if (person) Object.assign(person, changes);
      save(data);
    },
    async setStorm(active) {
      const data = load();
      if (active) data.people.forEach((p) => { p.checked = false; p.checkedAt = null; p.checkedBy = null; });
      data.storm = active;
      save(data);
    }
  };
}

/* Pick a store and start listening */
let store;

function startData() {
  const note = $('#mode-note');

  if (firebaseIsConfigured()) {
    store = createFirestoreStore();
    note.textContent = 'Live mode: shared with every device using this database.';
  } else {
    store = createLocalStore();
    note.textContent = 'Demo mode: data stays in this browser only. Add your Firebase config to share it live.';
  }

  store.onPeople(
    (people) => { state.people = people; state.ready = true; state.error = null; renderAll(); },
    (err) => {
      console.error(err);
      state.error = 'Could not reach the database. Check your Firestore rules and internet connection.';
      state.ready = true;
      note.textContent = state.error;
      note.classList.add('is-error');
      renderAll();
    }
  );
  store.onStorm((active) => { state.storm = active; renderAll(); });
}

initFns.push(startData);

/* =========================================================
   4. Home screen: Storm Mode and live stat cards
   ========================================================= */

/* A person counts as checked when `checked` is true */
const checkedCount = () => state.people.filter((p) => p.checked).length;

function renderStorm() {
  $('#storm-banner').hidden = !state.storm;
  document.body.classList.toggle('storm-active', state.storm);
  $('#storm-toggle').checked = state.storm;
  $('#storm-state').textContent = state.storm ? 'On' : 'Off';
}

function renderStats() {
  const total = state.people.length;
  const checked = checkedCount();
  $('#stat-total').textContent = total;
  $('#stat-checked').textContent = checked;
  $('#stat-need').textContent = total - checked;
}

async function onStormToggle(event) {
  const turnOn = event.target.checked;

  // Turning on wipes everyone's check marks for ALL devices, so ask first
  if (turnOn && checkedCount() > 0) {
    const ok = confirm(`Storm Mode resets ${checkedCount()} checked people to "not checked" for everyone. Continue?`);
    if (!ok) { event.target.checked = false; return; }
  }

  try {
    await store.setStorm(turnOn);
    toast(turnOn ? 'Storm Mode is on. Everyone needs a fresh check.' : 'Storm Mode is off.');
  } catch (err) {
    console.error(err);
    event.target.checked = state.storm;
    toast('Could not change Storm Mode. Please try again.');
  }
}

initFns.push(() => {
  $('#storm-toggle').addEventListener('change', onStormToggle);
  renderers.push(renderStorm, renderStats);
});
