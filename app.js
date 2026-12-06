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

/* =========================================================
   5. Shared constants + Add a Person form
   ========================================================= */

const NEEDS = ['No heat', 'Needs medication', 'Mobility help', 'Lives alone', 'Has pets'];

/* `weight` is used for sorting: lower number = more urgent */
const RISKS = {
  high:   { label: 'High',   hint: 'Check first',       weight: 0 },
  medium: { label: 'Medium', hint: 'Check today',       weight: 1 },
  low:    { label: 'Low',    hint: 'Doing fine alone',  weight: 2 }
};

/* Build the needs chips and risk buttons from the lists above */
function buildFormOptions() {
  $('#needs-options').innerHTML = NEEDS.map((need, i) => `
    <label class="chip-check">
      <input type="checkbox" name="needs" value="${need}" id="need-${i}">
      <span>${need}</span>
    </label>`).join('');

  $('#risk-options').innerHTML = Object.entries(RISKS).map(([key, risk]) => `
    <label class="risk-option risk-${key}">
      <input type="radio" name="risk" value="${key}">
      <span><b>${risk.label}</b><small>${risk.hint}</small></span>
    </label>`).join('');
}

/* Show or clear an error under a field */
function setFieldError(field, message) {
  const error = $(`#err-${field}`);
  const input = $(`#f-${field}`);
  error.hidden = !message;
  error.textContent = message || '';
  if (input) {
    if (message) {
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', `err-${field}`);
    } else {
      input.removeAttribute('aria-invalid');
      input.removeAttribute('aria-describedby');
    }
  }
}

/* Check the form. Returns the cleaned data, or null if something is wrong. */
function readPersonForm(form) {
  const data = {
    name: form.name.value.trim(),
    address: form.address.value.trim(),
    phone: form.phone.value.trim(),
    notes: form.notes.value.trim(),
    needs: $$('input[name="needs"]:checked', form).map((box) => box.value),
    risk: (form.querySelector('input[name="risk"]:checked') || {}).value || ''
  };

  const digits = data.phone.replace(/\D/g, '');
  const errors = {
    name: data.name.length < 2 ? 'Please enter the full name.' : '',
    address: data.address.length < 5 ? 'Please enter the address so volunteers can find it.' : '',
    phone: digits.length < 7 || digits.length > 15 || /[^\d\s()+.\-]/.test(data.phone)
      ? 'Please enter a valid phone number, like (555) 555-0123.' : '',
    risk: data.risk ? '' : 'Please choose a risk level.'
  };

  Object.entries(errors).forEach(([field, message]) => setFieldError(field, message));

  const firstBad = Object.keys(errors).find((field) => errors[field]);
  if (firstBad) {
    const target = firstBad === 'risk' ? form.querySelector('input[name="risk"]') : $(`#f-${firstBad}`);
    target.focus();
    return null;
  }
  return data;
}

async function onPersonSubmit(event) {
  event.preventDefault();
  const form = event.target;
  const data = readPersonForm(form);
  if (!data) return;

  const button = $('#save-person');
  button.disabled = true;
  button.textContent = 'Saving...';

  try {
    await store.addPerson({
      ...data,
      checked: false,
      checkedAt: null,
      checkedBy: null,
      createdAt: Date.now()
    });

    // Success: hide the form, show the message
    $('#add-success-text').textContent = `${data.name} is now on the Check List. Volunteers can see them right away.`;
    form.reset();
    form.hidden = true;
    $('#add-success').hidden = false;
    $('#add-success-title').focus();
    toast('Person saved.');
  } catch (err) {
    console.error(err);
    toast('Could not save. Please check your connection and try again.');
  } finally {
    button.disabled = false;
    button.textContent = 'Save person';
  }
}

initFns.push(() => {
  buildFormOptions();
  const form = $('#person-form');
  form.addEventListener('submit', onPersonSubmit);

  // Clear a field's error as soon as the person fixes it
  ['name', 'address', 'phone'].forEach((field) => {
    $(`#f-${field}`).addEventListener('input', () => setFieldError(field, ''));
  });
  $('#risk-options').addEventListener('change', () => setFieldError('risk', ''));

  const showForm = () => { $('#add-success').hidden = true; form.hidden = false; };
  $('#add-another').addEventListener('click', () => { showForm(); $('#f-name').focus(); });

  // Coming back to this screen later should show a fresh form, not an old success message
  window.addEventListener('hashchange', () => { if (location.hash !== '#add') showForm(); });
});
