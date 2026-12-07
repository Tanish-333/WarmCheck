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

/* Is a coordinator PIN set in firebase-config.js? */
const pinRequired = () => typeof coordinatorPin !== 'undefined' && !!coordinatorPin;

let pendingStorm = false;   // what the person asked for, while the dialog is open

/* The switch itself only asks. If a PIN or a warning is needed, a dialog on the page handles it. */
function onStormToggle(event) {
  const turnOn = event.target.checked;
  event.target.checked = state.storm;   // keep showing the real state until it is confirmed

  // Turning on wipes everyone's check marks for ALL devices, so warn first
  const resets = turnOn ? checkedCount() : 0;
  if (!pinRequired() && !resets) { applyStorm(turnOn); return; }
  openStormDialog(turnOn, resets);
}

function openStormDialog(turnOn, resets) {
  pendingStorm = turnOn;
  $('#storm-dlg-title').textContent = turnOn ? 'Turn on Storm Mode?' : 'Turn off Storm Mode?';

  const parts = [];
  if (resets) parts.push(`This resets ${resets} checked ${resets === 1 ? 'person' : 'people'} to "not checked" for everyone.`);
  if (pinRequired()) parts.push('Enter the coordinator PIN to continue.');
  $('#storm-dlg-text').textContent = parts.join(' ');

  $('#storm-pin-field').hidden = !pinRequired();
  $('#storm-pin').value = '';
  $('#err-pin').hidden = true;
  $('#storm-confirm').textContent = turnOn ? 'Turn on' : 'Turn off';
  $('#storm-dialog').showModal();
}

function onStormConfirm(event) {
  event.preventDefault();
  if (pinRequired() && $('#storm-pin').value.trim() !== coordinatorPin) {
    $('#err-pin').hidden = false;
    $('#storm-pin').focus();
    return;
  }
  $('#storm-dialog').close();
  applyStorm(pendingStorm);
}

async function applyStorm(turnOn) {
  try {
    await store.setStorm(turnOn);
    toast(turnOn ? 'Storm Mode is on. Everyone needs a fresh check.' : 'Storm Mode is off.');
  } catch (err) {
    console.error(err);
    toast('Could not change Storm Mode. Please try again.');
  }
}

initFns.push(() => {
  $('#storm-toggle').addEventListener('change', onStormToggle);

  const stormDialog = $('#storm-dialog');
  $('#storm-form').addEventListener('submit', onStormConfirm);
  $('#storm-cancel').addEventListener('click', () => stormDialog.close());
  stormDialog.addEventListener('click', (event) => { if (event.target === stormDialog) stormDialog.close(); });
  $('#storm-pin').addEventListener('input', () => { $('#err-pin').hidden = true; });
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

/* =========================================================
   6. Shared list helpers (used by Check List and Responder View)
   ========================================================= */

/* Most urgent first: high risk, then people not yet checked, then by name */
function sortPeople(list) {
  const weight = (p) => (RISKS[p.risk] ? RISKS[p.risk].weight : 3);
  return [...list].sort((a, b) =>
    weight(a) - weight(b)
    || Number(!!a.checked) - Number(!!b.checked)
    || (a.name || '').localeCompare(b.name || '')
  );
}

/*
 * Keeps a list of DOM elements in step with the data WITHOUT rebuilding everything.
 * Existing cards are updated in place (so CSS transitions can run, e.g. red -> green),
 * new ones are added, missing ones removed, and the order is fixed at the end.
 */
function syncList(container, items, cache, create, update) {
  const seen = new Set();
  items.forEach((item) => {
    let el = cache.get(item.id);
    if (!el) { el = create(item); cache.set(item.id, el); }
    update(el, item);
    seen.add(item.id);
  });
  cache.forEach((el, id) => {
    if (!seen.has(id)) { el.remove(); cache.delete(id); }
  });
  // Put elements in order, moving as few of them as possible
  let ref = container.firstElementChild;
  items.forEach((item) => {
    const el = cache.get(item.id);
    if (el === ref) ref = ref.nextElementSibling;
    else container.insertBefore(el, ref);
  });
}

/* "3:42 PM" today, or "Dec 5, 3:42 PM" for an older check */
function formatTime(ms) {
  const date = new Date(ms);
  const time = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return date.toDateString() === new Date().toDateString()
    ? time
    : `${date.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${time}`;
}

/* Small helper to build an element */
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/* Fill a `.tags` list with a person's needs */
function fillTags(list, needs) {
  list.replaceChildren(...(needs || []).map((need) => el('li', '', need)));
  list.hidden = !(needs && needs.length);
}

/* =========================================================
   7. Check List screen
   ========================================================= */

const VOLUNTEER_KEY = 'warmcheck.volunteer';   // remembers the volunteer's name
const listView = { filter: 'all', search: '', cards: new Map() };

const FILTERS = {
  all: () => true,
  unchecked: (p) => !p.checked,
  checked: (p) => !!p.checked,
  high: (p) => p.risk === 'high'
};

/* Build one card (once). Text is filled in by updateCard. */
function createCard() {
  const card = el('article', 'person-card');
  card.innerHTML = `
    <div class="person-top">
      <h3 class="person-name"></h3>
      <span class="badge"></span>
    </div>
    <p class="person-address"><svg class="icon" aria-hidden="true"><use href="#i-pin"/></svg><span></span></p>
    <p class="person-notes"></p>
    <ul class="tags" aria-label="Needs"></ul>
    <p class="status"><span class="status-dot" aria-hidden="true"></span><span class="status-text"></span></p>
    <button type="button" class="btn" data-action="toggle"></button>`;
  return card;
}

/* Copy a person's data onto their card */
function updateCard(card, p) {
  const wasUnchecked = card.dataset.checked === 'false';   // true only if this card existed and was not checked
  const isChecked = !!p.checked;

  card.dataset.id = p.id;
  card.dataset.checked = String(isChecked);
  card.classList.toggle('is-checked', isChecked);

  // Brief green pulse when someone is checked while you are watching
  if (wasUnchecked && isChecked) {
    card.classList.remove('flash');
    void card.offsetWidth;            // restart the animation
    card.classList.add('flash');
  }

  $('.person-name', card).textContent = p.name;
  $('.person-address span', card).textContent = p.address;

  const notes = $('.person-notes', card);
  notes.textContent = p.notes || '';
  notes.hidden = !p.notes;

  const risk = RISKS[p.risk] || RISKS.low;
  const badge = $('.badge', card);
  badge.textContent = `${risk.label} risk`;
  badge.className = `badge badge-${RISKS[p.risk] ? p.risk : 'low'}`;

  fillTags($('.tags', card), p.needs);

  $('.status-text', card).textContent = isChecked
    ? `Checked at ${formatTime(p.checkedAt)} by ${p.checkedBy || 'a volunteer'}`
    : 'Not checked';

  const button = $('.btn', card);
  button.className = `btn ${isChecked ? 'btn-secondary' : 'btn-primary'}`;
  button.innerHTML = isChecked
    ? '<svg class="icon" aria-hidden="true"><use href="#i-undo"/></svg> Undo check'
    : '<svg class="icon" aria-hidden="true"><use href="#i-check"/></svg> Mark as Checked';
  button.setAttribute('aria-label', `${isChecked ? 'Undo check for' : 'Mark as checked:'} ${p.name}`);
}

/* The empty-state message depends on why the list is empty */
function emptyMessage() {
  if (!state.people.length) {
    return { title: 'No one is on the list yet', text: 'Add the first person to start checking on your neighbors.', add: true };
  }
  if (listView.search) {
    return { title: 'No matches', text: `Nobody matches "${listView.search}". Try a different name or address.` };
  }
  if (listView.filter === 'unchecked') {
    return { title: 'Everyone is safe.', text: 'Nobody needs a check right now.', safe: true };
  }
  if (listView.filter === 'checked') {
    return { title: 'Nobody has been checked yet', text: 'People you mark as checked will show up here.' };
  }
  return { title: 'No high risk people', text: 'Nobody on the list is marked high risk.' };
}

function renderEmpty(box) {
  const msg = emptyMessage();
  box.innerHTML = `
    <span class="empty-icon ${msg.safe ? 'is-safe' : ''}"><svg class="icon" aria-hidden="true"><use href="#${msg.safe ? 'i-check' : 'i-snow'}"/></svg></span>
    <h2></h2>
    <p></p>
    ${msg.add ? `<div class="form-actions">
      <a class="btn btn-primary" href="#add">Add a Person</a>
      <button type="button" class="btn btn-secondary demo-only" data-demo>Load demo data</button>
    </div>` : ''}`;
  $('h2', box).textContent = msg.title;
  $('p', box).textContent = msg.text;
}

function renderCheckList() {
  const grid = $('#people-grid');
  const empty = $('#list-empty');
  const count = $('#list-count');

  if (!state.ready) { count.textContent = 'Loading people...'; return; }

  const query = listView.search.toLowerCase();
  const visible = sortPeople(state.people).filter((p) => {
    if (!FILTERS[listView.filter](p)) return false;
    if (!query) return true;
    return [p.name, p.address, p.notes, ...(p.needs || [])].join(' ').toLowerCase().includes(query);
  });

  syncList(grid, visible, listView.cards, createCard, updateCard);

  count.textContent = state.people.length
    ? `Showing ${visible.length} of ${state.people.length} ${state.people.length === 1 ? 'person' : 'people'}`
    : '';
  empty.hidden = visible.length > 0;
  if (!empty.hidden) renderEmpty(empty);
}

/* ---------- "Who is checking?" popup ---------- */
let pendingCheckId = null;

function openCheckDialog(person) {
  pendingCheckId = person.id;
  $('#dlg-person').textContent = `${person.name}, ${person.address}`;
  $('#volunteer-name').value = localStorage.getItem(VOLUNTEER_KEY) || '';
  $('#err-volunteer').hidden = true;
  $('#check-dialog').showModal();
}

async function onCheckSubmit(event) {
  event.preventDefault();
  const name = $('#volunteer-name').value.trim();
  if (!name) {
    $('#err-volunteer').hidden = false;
    $('#volunteer-name').focus();
    return;
  }
  localStorage.setItem(VOLUNTEER_KEY, name);   // remember for next time
  $('#check-dialog').close();

  const person = state.people.find((p) => p.id === pendingCheckId);
  try {
    await store.updatePerson(pendingCheckId, { checked: true, checkedAt: Date.now(), checkedBy: name });
    toast(`${person ? person.name : 'Person'} marked as checked.`);
  } catch (err) {
    console.error(err);
    toast('Could not save the check. Please try again.');
  }
}

async function undoCheck(person) {
  try {
    await store.updatePerson(person.id, { checked: false, checkedAt: null, checkedBy: null });
    toast(`Check undone for ${person.name}.`);
  } catch (err) {
    console.error(err);
    toast('Could not undo. Please try again.');
  }
}

initFns.push(() => {
  renderers.push(renderCheckList);

  // One click handler for every card button
  $('#people-grid').addEventListener('click', (event) => {
    const button = event.target.closest('[data-action="toggle"]');
    if (!button) return;
    const person = state.people.find((p) => p.id === button.closest('.person-card').dataset.id);
    if (!person) return;
    if (person.checked) undoCheck(person);
    else openCheckDialog(person);
  });

  $('#search').addEventListener('input', (event) => {
    listView.search = event.target.value.trim();
    renderCheckList();
  });

  $('#filter-chips').addEventListener('click', (event) => {
    const chip = event.target.closest('.chip');
    if (!chip) return;
    listView.filter = chip.dataset.filter;
    $$('#filter-chips .chip').forEach((c) => c.setAttribute('aria-pressed', String(c === chip)));
    renderCheckList();
  });

  const dialog = $('#check-dialog');
  $('#check-form').addEventListener('submit', onCheckSubmit);
  $('#dlg-cancel').addEventListener('click', () => dialog.close());
  // Clicking the dark area outside the popup closes it
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
});

/* =========================================================
   8. Responder View: only people who still need a check
   ========================================================= */

const responder = { cards: new Map() };

function createResponderRow() {
  const row = el('li', 'resp-row');
  row.innerHTML = `
    <div class="resp-info">
      <span class="badge"></span>
      <h3 class="resp-name"></h3>
      <p class="resp-address"></p>
      <p class="resp-meta"></p>
    </div>
    <div class="resp-actions">
      <a class="btn btn-call" data-call><svg class="icon" aria-hidden="true"><use href="#i-phone"/></svg> Call</a>
      <a class="btn btn-dir" target="_blank" rel="noopener"><svg class="icon" aria-hidden="true"><use href="#i-directions"/></svg> Directions</a>
    </div>`;
  return row;
}

function updateResponderRow(row, p) {
  const key = RISKS[p.risk] ? p.risk : 'low';
  row.className = `resp-row risk-${key}`;

  const badge = $('.badge', row);
  badge.textContent = `${RISKS[key].label} risk`;
  badge.className = `badge badge-${key}`;

  $('.resp-name', row).textContent = p.name;
  $('.resp-address', row).textContent = p.address;

  const meta = [...(p.needs || []), p.notes].filter(Boolean).join(' · ');
  const metaEl = $('.resp-meta', row);
  metaEl.textContent = meta;
  metaEl.hidden = !meta;

  // Call = tel: link, Directions = Google Maps search for the address
  const call = $('[data-call]', row);
  const dialable = (p.phone || '').replace(/[^\d+]/g, '');
  call.hidden = !dialable;
  call.href = `tel:${dialable}`;
  call.setAttribute('aria-label', `Call ${p.name}${p.phone ? ' at ' + p.phone : ''}`);

  const directions = $('.btn-dir', row);
  directions.href = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p.address)}`;
  directions.setAttribute('aria-label', `Directions to ${p.name}, ${p.address} (opens Google Maps)`);
}

function renderResponder() {
  if (!state.ready) return;

  const total = state.people.length;
  const checked = checkedCount();
  const need = total - checked;
  const percent = total ? Math.round((checked / total) * 100) : 0;

  const number = $('#resp-number');
  number.textContent = need;
  number.classList.toggle('is-zero', need === 0 && total > 0);   // green: everyone is safe
  number.classList.toggle('is-empty', total === 0);              // neutral: nobody added yet
  $('#resp-label').textContent = need === 1 ? 'person still needs a check' : 'people still need a check';

  $('#resp-detail').textContent = `${checked} of ${total} checked`;
  $('#resp-percent').textContent = `${percent}% checked`;
  $('#resp-bar').style.width = `${percent}%`;
  $('#resp-progress').setAttribute('aria-valuenow', percent);

  const waiting = sortPeople(state.people.filter((p) => !p.checked));
  syncList($('#resp-list'), waiting, responder.cards, createResponderRow, updateResponderRow);

  const empty = $('#resp-empty');
  empty.hidden = waiting.length > 0;
  if (!empty.hidden) {
    empty.innerHTML = total
      ? '<h2>Everyone is safe.</h2><p>Nobody needs a check right now.</p>'
      : '<h2>No one is on the list yet.</h2><p>Add people on the Add Person screen and they will show up here.</p>';
  }
}

initFns.push(() => renderers.push(renderResponder));

/* =========================================================
   9. Safety Tips: wind chill + frostbite calculator
   (The accordion itself is plain <details> elements in index.html.)
   ========================================================= */

/*
 * Wind chill formulas:
 *   US (NWS):     35.74 + 0.6215T - 35.75 V^0.16 + 0.4275 T V^0.16      (T in F, V in mph)
 *   Metric (EC):  13.12 + 0.6215T - 11.37 V^0.16 + 0.3965 T V^0.16      (T in C, V in km/h)
 * They only apply when it is cold and windy: 50F / 10C or colder, wind of 3 mph / 5 km/h or more.
 */
function calcWindChill(temp, wind, metric) {
  const coldEnough = metric ? temp <= 10 : temp <= 50;
  const windyEnough = metric ? wind >= 5 : wind >= 3;
  if (!coldEnough || !windyEnough) return null;

  const gust = Math.pow(wind, 0.16);
  return metric
    ? 13.12 + 0.6215 * temp - 11.37 * gust + 0.3965 * temp * gust
    : 35.74 + 0.6215 * temp - 35.75 * gust + 0.4275 * temp * gust;
}

/* Approximate time to frostbite on exposed skin, by wind chill (always compared in F) */
function frostbiteInfo(chillF) {
  if (chillF > -18) return { level: 'ok',     time: 'Frostbite is unlikely in a short time.', advice: 'Still dress in layers and cover your skin if you stay out for long.' };
  if (chillF > -35) return { level: 'warn',   time: 'Frostbite in about 30 minutes.',         advice: 'Cover all exposed skin and keep trips outside short.' };
  if (chillF > -48) return { level: 'danger', time: 'Frostbite in about 10 minutes.',         advice: 'Dangerous. Avoid going outside if you can.' };
  if (chillF > -67) return { level: 'danger', time: 'Frostbite in about 5 minutes.',          advice: 'Extremely dangerous. Stay indoors.' };
  return               { level: 'danger', time: 'Frostbite in 2 minutes or less.',        advice: 'Life-threatening cold. Stay indoors.' };
}

function renderCalculator() {
  const metric = $('#calc-form').elements.units.value === 'metric';
  const temp = parseFloat($('#calc-temp').value);
  const wind = parseFloat($('#calc-wind').value);
  const box = $('#calc-result');
  const setBox = (level, html) => { box.className = `calc-result ${level ? 'calc-' + level : ''}`; box.innerHTML = html; };

  // Update the labels for the chosen units
  $('#calc-temp-label').innerHTML = `Air temperature (&deg;${metric ? 'C' : 'F'})`;
  $('#calc-wind-label').textContent = `Wind speed (${metric ? 'km/h' : 'mph'})`;

  if (Number.isNaN(temp) || Number.isNaN(wind)) {
    setBox('', '<p class="calc-advice">Enter the air temperature and wind speed to see the result.</p>');
    return;
  }
  if (wind < 0) {
    setBox('', '<p class="calc-advice">Wind speed cannot be below zero.</p>');
    return;
  }

  const chill = calcWindChill(temp, wind, metric);
  if (chill === null) {
    setBox('ok', `
      <p class="calc-label">Feels like</p>
      <p class="calc-big">${Math.round(temp)}&deg;${metric ? 'C' : 'F'}</p>
      <p class="calc-advice">Wind chill only applies when it is ${metric ? '10&deg;C' : '50&deg;F'} or colder with wind of at least ${metric ? '5 km/h' : '3 mph'}. At these numbers it feels about like the air temperature.</p>`);
    return;
  }

  const chillF = metric ? chill * 9 / 5 + 32 : chill;
  const info = frostbiteInfo(chillF);
  setBox(info.level, `
    <p class="calc-label">Wind chill (feels like)</p>
    <p class="calc-big">${Math.round(chill)}&deg;${metric ? 'C' : 'F'}</p>
    <p class="calc-time">${info.time}</p>
    <p class="calc-advice">${info.advice}</p>`);
}

initFns.push(() => {
  const form = $('#calc-form');
  form.addEventListener('input', renderCalculator);
  form.addEventListener('submit', (event) => event.preventDefault());
  renderCalculator();
});

/* =========================================================
   10. Demo data (all names, addresses and numbers are made up)
   ========================================================= */

function demoPeople() {
  const now = Date.now();
  const base = { checked: false, checkedAt: null, checkedBy: null };
  return [
    { ...base, name: 'Margaret Hollis', address: '14 Birch Lane, Pinewood', phone: '(555) 555-0101', risk: 'high',
      needs: ['No heat', 'Needs medication', 'Lives alone'], notes: 'Uses oxygen at night. Neighbor at no. 16 has a spare key.' },
    { ...base, name: 'Harold Jensen', address: '88 Maple Court, Pinewood', phone: '(555) 555-0102', risk: 'high',
      needs: ['No heat', 'Mobility help', 'Lives alone'], notes: 'Furnace broke yesterday. Walks with a cane.' },
    { ...base, name: 'Walter Brandt', address: '220 Pine Street, Apt 3, Pinewood', phone: '(555) 555-0103', risk: 'medium',
      needs: ['Mobility help', 'Lives alone'], notes: 'Hard of hearing. Knock loudly.',
      checked: true, checkedAt: now - 25 * 60 * 1000, checkedBy: 'Sam' },
    { ...base, name: 'Rosa Delgado', address: '41 Orchard Road, Pinewood', phone: '(555) 555-0104', risk: 'medium',
      needs: ['Needs medication', 'Has pets'], notes: 'Insulin must stay cold. Power has been flickering.' },
    { ...base, name: 'Priya Nair', address: '9 Cedar Court, Pinewood', phone: '(555) 555-0105', risk: 'low',
      needs: ['Has pets'], notes: 'Has a wood stove. Happy to take in a neighbor.',
      checked: true, checkedAt: now - 70 * 60 * 1000, checkedBy: 'Jo' },
    { ...base, name: 'Dana Whitfield', address: '302 Lakeview Drive, Unit 6, Pinewood', phone: '(555) 555-0106', risk: 'low',
      needs: ['Lives alone'], notes: 'Car is snowed in. Needs groceries.' }
  ].map((person, i) => ({ ...person, createdAt: now - (6 - i) * 1000 }));
}

async function loadDemoData() {
  // Skip anyone already on the list so pressing the button twice does not duplicate people
  const have = new Set(state.people.map((p) => p.name));
  const fresh = demoPeople().filter((p) => !have.has(p.name));
  if (!fresh.length) { toast('The demo people are already on the list.'); return; }

  try {
    await store.addPeople(fresh);
    toast(`Added ${fresh.length} demo people.`);
  } catch (err) {
    console.error(err);
    toast('Could not load demo data. Please try again.');
  }
}

initFns.push(() => {
  // Demo buttons are hidden unless the address ends in ?demo (for example yoursite.com/?demo)
  document.body.classList.toggle('show-demo', new URLSearchParams(location.search).has('demo'));

  // Works for every "Load demo data" button, even ones added later
  document.addEventListener('click', (event) => {
    if (event.target.closest('[data-demo]')) loadDemoData();
  });
});
