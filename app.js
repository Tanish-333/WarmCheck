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
