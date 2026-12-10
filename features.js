/* =========================================================
   WarmCheck extra features (loaded after app.js, uses its helpers)

   A. Shared helpers: distance, settings
   B. Finding addresses on the map (OpenStreetMap geocoding, cached)
   C. Warm places nearby (your official warming centres + OpenStreetMap)
   D. Live Map screen + "closest person who needs a check"
   E. Storm alerts from Environment Canada
   F. Text check-in (Twilio, through the /api functions on Vercel)
   ========================================================= */

'use strict';

/* =========================================================
   A. Shared helpers
   ========================================================= */

const WC = (typeof warmcheckSettings !== 'undefined' && warmcheckSettings) || {};
const AREA = WC.area || { name: 'Kitchener-Waterloo', lat: 43.4516, lng: -80.4925 };

/* Straight-line distance in km between two { lat, lng } points */
function distanceKm(a, b) {
  const rad = (deg) => (deg * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}

function formatKm(km) {
  return km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`;
}

const directionsUrl = (address) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* =========================================================
   B. Finding addresses on the map
   Uses OpenStreetMap's free Nominatim service (max 1 lookup per second).
   Results are saved on the person (lat, lng) so other devices don't look them up again.
   ========================================================= */

const GEO_KEY = 'warmcheck.geo';
const GEO_RETRY_MS = 24 * 60 * 60 * 1000;   // try a not-found address again after a day
const geo = { cache: {}, queue: [], busy: false };

try { geo.cache = JSON.parse(localStorage.getItem(GEO_KEY)) || {}; } catch (err) { geo.cache = {}; }

const geoKey = (address) => String(address || '').trim().toLowerCase();

/* The person's spot on the map, or null if we don't know it (yet) */
function coordsFor(p) {
  if (typeof p.lat === 'number' && typeof p.lng === 'number') return { lat: p.lat, lng: p.lng };
  const hit = geo.cache[geoKey(p.address)];
  return hit && typeof hit.lat === 'number' ? { lat: hit.lat, lng: hit.lng } : null;
}

/* Queue a lookup for everyone we can't place yet */
function geocodeMissing() {
  state.people.forEach((p) => {
    if (coordsFor(p) || !p.address) return;
    const hit = geo.cache[geoKey(p.address)];
    if (hit && Date.now() - hit.at < GEO_RETRY_MS) return;          // looked it up recently, not found
    if (!geo.queue.some((q) => q.id === p.id)) geo.queue.push(p);
  });
  if (!geo.busy && geo.queue.length) runGeocodeQueue();
}

async function runGeocodeQueue() {
  geo.busy = true;
  let found = false;
  // Prefer results near your area, but still allow anywhere
  const d = 0.6;
  const viewbox = [AREA.lng - d, AREA.lat + d, AREA.lng + d, AREA.lat - d].join(',');

  while (geo.queue.length) {
    const person = geo.queue.shift();
    const key = geoKey(person.address);
    if (coordsFor(person)) continue;
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&viewbox=${viewbox}`
        + `&q=${encodeURIComponent(person.address)}`;
      const res = await fetch(url, { headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error(`Geocoding answered ${res.status}`);
      const [hit] = await res.json();
      if (hit) {
        const point = { lat: Number(hit.lat), lng: Number(hit.lon), at: Date.now() };
        geo.cache[key] = point;
        found = true;
        // Save it on the person so every device gets it (allowed by the Firestore rules)
        store.updatePerson(person.id, { lat: point.lat, lng: point.lng }).catch(() => {});
      } else {
        geo.cache[key] = { lat: null, at: Date.now() };
      }
      localStorage.setItem(GEO_KEY, JSON.stringify(geo.cache));
    } catch (err) {
      console.warn('Could not look up an address:', err.message);
      geo.queue.length = 0;     // probably offline; try again on the next update
      break;
    }
    await sleep(1100);          // Nominatim's limit: 1 request per second
  }

  geo.busy = false;
  if (found) { renderMap(); loadWarmPlaces(); renderAll(); }
}

/* =========================================================
   C. Warm places nearby
   1. Official warming centres from firebase-config.js (warmcheckSettings.warmingCentres)
   2. Libraries, community centres and shelters from OpenStreetMap (marked "call ahead")
   ========================================================= */

const warm = { places: [], loadedFor: '', loading: false, failedAt: 0 };

function officialPlaces() {
  return (WC.warmingCentres || [])
    .filter((c) => c && typeof c.lat === 'number' && typeof c.lng === 'number' && c.name)
    .map((c) => ({ ...c, official: true, kind: 'Official warming centre' }));
}

function allWarmPlaces() {
  return [...officialPlaces(), ...warm.places];
}

/* The nearest warm place to a point. Official centres win if they are not much further away. */
function nearestWarmPlace(point) {
  if (!point) return null;
  let best = null;
  allWarmPlaces().forEach((place) => {
    const km = distanceKm(point, place);
    const score = place.official ? km * 0.7 : km;   // a real warming centre is worth a short extra walk
    if (!best || score < best.score) best = { place, km, score };
  });
  return best;
}

const OSM_KINDS = {
  library: 'Library',
  community_centre: 'Community centre',
  shelter: 'Shelter'
};

/* One OpenStreetMap search that covers everyone on the list */
async function loadWarmPlaces() {
  const points = state.people.map(coordsFor).filter(Boolean);
  points.push({ lat: AREA.lat, lng: AREA.lng });
  const pad = 0.03;
  const south = Math.min(...points.map((p) => p.lat)) - pad;
  const north = Math.max(...points.map((p) => p.lat)) + pad;
  const west = Math.min(...points.map((p) => p.lng)) - pad;
  const east = Math.max(...points.map((p) => p.lng)) + pad;
  const box = [south, west, north, east].map((n) => n.toFixed(3)).join(',');
  if (warm.loading || box === warm.loadedFor) return;
  if (Date.now() - warm.failedAt < 5 * 60 * 1000) return;   // it just failed; don't keep asking
  if ((north - south) * (east - west) > 4) return;   // people are spread very far apart; skip

  const cached = sessionStorage.getItem('warmcheck.warm.' + box);
  if (cached) {
    warm.places = JSON.parse(cached);
    warm.loadedFor = box;
    renderMap(); renderAll();
    return;
  }

  warm.loading = true;
  const query = `[out:json][timeout:20];(
    nwr["amenity"="library"](${box});
    nwr["amenity"="community_centre"](${box});
    nwr["social_facility"="shelter"](${box});
  );out center 200;`;
  try {
    const res = await fetch('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      body: new URLSearchParams({ data: query })
    });
    if (!res.ok) throw new Error(`OpenStreetMap answered ${res.status}`);
    const data = await res.json();
    warm.places = (data.elements || [])
      .map((e) => {
        const tags = e.tags || {};
        const lat = e.lat ?? (e.center && e.center.lat);
        const lng = e.lon ?? (e.center && e.center.lon);
        const kind = OSM_KINDS[tags.amenity] || OSM_KINDS[tags.social_facility] || 'Public building';
        const street = [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' ');
        return { name: tags.name, lat, lng, kind, address: street || tags.name, official: false };
      })
      .filter((p) => p.name && typeof p.lat === 'number' && typeof p.lng === 'number');
    warm.loadedFor = box;
    sessionStorage.setItem('warmcheck.warm.' + box, JSON.stringify(warm.places));
    renderMap(); renderAll();
  } catch (err) {
    console.warn('Could not load warm places:', err.message);
    warm.failedAt = Date.now();
  } finally {
    warm.loading = false;
  }
}

/* "Nearest warm place: Kitchener Library (call ahead), 800 m away" */
function warmPlaceText(p) {
  const near = nearestWarmPlace(coordsFor(p));
  if (!near) return '';
  const note = near.place.official
    ? `official warming centre${near.place.hours ? ', ' + near.place.hours : ''}`
    : `${near.place.kind.toLowerCase()}, call ahead`;
  return `Nearest warm place: ${near.place.name} (${note}), ${formatKm(near.km)} away`;
}

/* =========================================================
   D. Live Map screen
   Leaflet + OpenStreetMap tiles (free, no key). Pins update live with the data.
   ========================================================= */

const mapView = { map: null, people: null, warmLayer: null, me: null, fitted: false, markers: new Map() };

const PIN_COLORS = { help: '#8E4EC6', high: '#D13A3F', medium: '#C27C00', low: '#2F80ED', checked: '#30A46C' };

function pinColor(p) {
  if (!p.checked && p.textStatus === 'help') return PIN_COLORS.help;
  if (p.checked) return PIN_COLORS.checked;
  return PIN_COLORS[p.risk] || PIN_COLORS.low;
}

function ensureMap() {
  if (mapView.map) return true;
  if (typeof L === 'undefined') {
    $('#map-note').textContent = 'The map could not load. Check your internet connection.';
    return false;
  }
  mapView.map = L.map('map', { zoomControl: true }).setView([AREA.lat, AREA.lng], 12);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
  }).addTo(mapView.map);
  mapView.warmLayer = L.layerGroup().addTo(mapView.map);
  mapView.people = L.layerGroup().addTo(mapView.map);
  return true;
}

/* Popup content built from DOM nodes (never raw HTML from the database) */
function personPopup(p) {
  const box = el('div', 'map-popup');
  box.append(el('strong', '', p.name));
  box.append(el('p', '', p.address));
  const risk = RISKS[p.risk] ? RISKS[p.risk].label : 'Low';
  let status = p.checked ? `Checked by ${p.checkedBy || 'a volunteer'}` : `${risk} risk, not checked`;
  if (!p.checked && p.textStatus === 'help') status = `Asked for help by text${p.textReply ? ': "' + p.textReply + '"' : ''}`;
  box.append(el('p', 'map-popup-status', status));
  const warmText = warmPlaceText(p);
  if (warmText) box.append(el('p', 'map-popup-warm', warmText));
  const link = el('a', '', 'Directions');
  link.href = directionsUrl(p.address);
  link.target = '_blank';
  link.rel = 'noopener';
  box.append(link);
  return box;
}

function warmPopup(place) {
  const box = el('div', 'map-popup');
  box.append(el('strong', '', place.name));
  box.append(el('p', '', place.official ? `Official warming centre${place.hours ? ', ' + place.hours : ''}` : `${place.kind}. Call ahead to check it is open.`));
  const link = el('a', '', 'Directions');
  link.href = directionsUrl(place.address && place.address !== place.name
    ? `${place.name}, ${place.address}`
    : `${place.name}, ${AREA.name}`);
  link.target = '_blank';
  link.rel = 'noopener';
  box.append(link);
  return box;
}

function renderMap() {
  if (!mapView.map || document.body.dataset.view !== 'map') return;

  const seen = new Set();
  const placed = [];
  state.people.forEach((p) => {
    const point = coordsFor(p);
    if (!point) return;
    seen.add(p.id);
    placed.push([point.lat, point.lng]);
    const style = {
      radius: p.checked ? 7 : 11,
      color: '#fff',
      weight: 2,
      fillColor: pinColor(p),
      fillOpacity: 0.95
    };
    let marker = mapView.markers.get(p.id);
    if (!marker) {
      marker = L.circleMarker([point.lat, point.lng], style).addTo(mapView.people);
      mapView.markers.set(p.id, marker);
    } else {
      marker.setLatLng([point.lat, point.lng]);
      marker.setStyle(style);
    }
    marker.bindPopup(personPopup(p));
    if (!p.checked) marker.bringToFront();
  });
  mapView.markers.forEach((marker, id) => {
    if (!seen.has(id)) { marker.remove(); mapView.markers.delete(id); }
  });

  mapView.warmLayer.clearLayers();
  allWarmPlaces().forEach((place) => {
    const icon = L.divIcon({ className: `warm-pin ${place.official ? 'is-official' : ''}`, html: '', iconSize: [18, 18] });
    L.marker([place.lat, place.lng], { icon, keyboard: false, title: place.name })
      .bindPopup(warmPopup(place))
      .addTo(mapView.warmLayer);
  });

  if (!mapView.fitted && placed.length) {
    mapView.map.fitBounds(placed, { padding: [40, 40], maxZoom: 15 });
    mapView.fitted = true;
  }

  const missing = state.people.length - placed.length;
  const waiting = state.people.filter((p) => !p.checked).length;
  $('#map-note').textContent = !state.people.length
    ? 'No one is on the list yet.'
    : `${waiting} of ${state.people.length} still need a check.`
      + (missing ? ` ${missing} ${missing === 1 ? 'address is' : 'addresses are'} still being found on the map.` : '');
}

/* "Find the closest person": nearest person who still needs a check. People who asked for help come first. */
function findClosest() {
  const out = $('#closest-result');
  const go = (from, label) => {
    const candidates = state.people
      .filter((p) => !p.checked && coordsFor(p))
      .map((p) => ({ p, km: distanceKm(from, coordsFor(p)) }));
    if (!candidates.length) {
      out.hidden = false;
      out.replaceChildren(el('p', '', state.people.some((p) => !p.checked)
        ? 'Nobody who needs a check is on the map yet.'
        : 'Everyone is checked. Nice work!'));
      return;
    }
    const help = candidates.filter((c) => c.p.textStatus === 'help');
    const pool = help.length ? help : candidates;
    pool.sort((a, b) => a.km - b.km);
    const { p, km } = pool[0];

    out.hidden = false;
    const title = el('p', 'closest-title');
    title.append(el('strong', '', p.name), document.createTextNode(` is ${formatKm(km)} ${label}`));
    const why = el('p', 'closest-why', help.length
      ? 'They asked for help by text, so they go first.'
      : `${RISKS[p.risk] ? RISKS[p.risk].label : 'Low'} risk. ${p.address}`);
    const link = el('a', 'btn btn-primary', 'Directions');
    link.href = directionsUrl(p.address);
    link.target = '_blank';
    link.rel = 'noopener';
    out.replaceChildren(title, why, link);

    const point = coordsFor(p);
    mapView.map.setView([point.lat, point.lng], 15);
    const marker = mapView.markers.get(p.id);
    if (marker) marker.openPopup();
  };

  if (!ensureMap()) return;
  if (!navigator.geolocation) { go(mapView.map.getCenter(), 'from the middle of the map'); return; }
  $('#find-closest').disabled = true;
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      $('#find-closest').disabled = false;
      const me = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      if (mapView.me) mapView.me.remove();
      mapView.me = L.circleMarker([me.lat, me.lng], { radius: 8, color: '#0B1F3A', weight: 3, fillColor: '#fff', fillOpacity: 1 })
        .bindTooltip('You are here').addTo(mapView.map);
      go(me, 'from you');
    },
    () => {
      $('#find-closest').disabled = false;
      const c = mapView.map.getCenter();
      go({ lat: c.lat, lng: c.lng }, 'from the middle of the map');
    },
    { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 }
  );
}

function onShowMap() {
  if (document.body.dataset.view !== 'map') return;
  if (!ensureMap()) return;
  setTimeout(() => { mapView.map.invalidateSize(); renderMap(); }, 0);   // map needs a size once visible
}

initFns.push(() => {
  window.addEventListener('hashchange', onShowMap);
  onShowMap();
  $('#find-closest').addEventListener('click', findClosest);
  renderers.push(() => { geocodeMissing(); loadWarmPlaces(); renderMap(); });
});

/* =========================================================
   E. Storm alerts from Environment Canada
   Checks every 10 minutes. Add ?demoAlert=1 to the address to show a practice alert.
   ========================================================= */

const alerts = { list: [], checkedAt: null, failed: false, dismissed: '' };

const DEMO_ALERT = {
  alert_name_en: 'winter storm warning',
  alert_type: 'warning',
  feature_name_en: AREA.name,
  alert_text_en: 'PRACTICE ALERT (demo). Heavy snow and strong winds are expected. Travel will be difficult and wind chills near minus 30 may cause frostbite in minutes.',
  demo: true
};

async function fetchAlerts() {
  if (new URLSearchParams(location.search).has('demoAlert')) return [DEMO_ALERT];

  const d = 0.05;
  const bbox = [AREA.lng - d, AREA.lat - d, AREA.lng + d, AREA.lat + d].map((n) => n.toFixed(4)).join(',');
  const sources = [
    `/api/alerts?bbox=${bbox}`,     // through our own server function on Vercel
    `https://api.weather.gc.ca/collections/weather-alerts/items?f=json&lang=en&limit=50&bbox=${bbox}`
  ];
  for (const url of sources) {
    try {
      const res = await fetch(url, { headers: { Accept: 'application/geo+json, application/json' } });
      if (!res.ok) continue;
      const data = await res.json();
      if (!Array.isArray(data.features)) continue;
      return data.features.map((f) => f.properties || {});
    } catch (err) { /* try the next source */ }
  }
  throw new Error('No alert source answered');
}

/* Keep active alerts only, one per alert name, warnings first */
function cleanAlerts(list) {
  const now = Date.now();
  const byName = new Map();
  list.forEach((a) => {
    if (/ended|cancel/i.test(`${a.status_en || ''}`)) return;
    if (a.expiration_datetime && Date.parse(a.expiration_datetime) < now) return;
    const name = (a.alert_name_en || a.alert_short_name_en || 'weather alert').toLowerCase();
    if (!byName.has(name)) byName.set(name, a);
  });
  const rank = (a) => ({ warning: 0, watch: 1, advisory: 2, statement: 3 }[String(a.alert_type || '').toLowerCase()] ?? 4);
  return [...byName.values()].sort((a, b) => rank(a) - rank(b));
}

async function refreshAlerts() {
  try {
    alerts.list = cleanAlerts(await fetchAlerts());
    alerts.failed = false;
  } catch (err) {
    console.warn('Could not check weather alerts:', err.message);
    alerts.failed = true;
  }
  alerts.checkedAt = Date.now();
  renderAlerts();
}

const capitalize = (s) => String(s || '').replace(/^./, (c) => c.toUpperCase());

function renderAlerts() {
  const banner = $('#weather-alert');
  const status = $('#alert-status');
  const top = alerts.list[0];

  if (alerts.failed) status.textContent = `Could not reach Environment Canada right now. Trying again soon.`;
  else if (!top) status.textContent = `No Environment Canada alerts for ${AREA.name} right now. Checked at ${formatTime(alerts.checkedAt)}.`;
  else status.textContent = `${alerts.list.length} Environment Canada ${alerts.list.length === 1 ? 'alert' : 'alerts'} for ${AREA.name}. Checked at ${formatTime(alerts.checkedAt)}.`;

  const key = top ? `${top.alert_name_en}|${top.feature_name_en}` : '';
  banner.hidden = !top || alerts.dismissed === key;
  if (banner.hidden) return;

  const isWarning = String(top.alert_type || '').toLowerCase() === 'warning';
  banner.classList.toggle('is-warning', isWarning);
  $('#alert-title').textContent = `${top.demo ? 'Practice alert: ' : ''}${capitalize(top.alert_name_en || 'Weather alert')} in effect`;
  $('#alert-area').textContent = top.feature_name_en ? `For ${top.feature_name_en}. Source: Environment Canada.` : 'Source: Environment Canada.';
  $('#alert-text').textContent = top.alert_text_en || 'See weather.gc.ca for details.';
  $('#alert-more').hidden = !top.alert_text_en;
  $('#alert-storm').hidden = state.storm;   // offer Storm Mode only while it is off
}

/* The alert's button runs the normal Storm Mode flow (PIN and warning included) */
function startStormFromAlert() {
  const toggle = $('#storm-toggle');
  toggle.checked = true;
  toggle.dispatchEvent(new Event('change'));
}

initFns.push(() => {
  $('#alert-storm').addEventListener('click', startStormFromAlert);
  $('#alert-close').addEventListener('click', () => {
    const top = alerts.list[0];
    alerts.dismissed = top ? `${top.alert_name_en}|${top.feature_name_en}` : '';
    renderAlerts();
  });
  renderers.push(() => { if (alerts.checkedAt) renderAlerts(); });
  refreshAlerts();
  setInterval(refreshAlerts, 10 * 60 * 1000);
});

/* =========================================================
   F. Text check-in
   The button asks the coordinator key, then /api/send-checkins texts everyone not checked.
   Replies come back through /api/sms and update the list live.
   ========================================================= */

const KEY_STORE = 'warmcheck.coordinatorKey';

/* Line shown on cards and responder rows, e.g. "Text sent at 4:31 PM, waiting for a reply" */
function textStatusText(p) {
  if (p.checked) return '';
  if (p.textStatus === 'help') return `Asked for help by text${p.textReply ? ': "' + p.textReply + '"' : ''}`;
  if (p.textStatus === 'sent') return `Text sent at ${formatTime(p.textAt)}, waiting for a reply`;
  return '';
}

function textTargets() {
  return state.people.filter((p) => !p.checked && (p.phone || '').replace(/\D/g, '').length >= 10);
}

function openTextDialog() {
  if (store.mode !== 'firebase') {
    toast('Text check-in works on the live site (Vercel) with Firebase set up.');
    return;
  }
  const count = textTargets().length;
  if (!count) { toast('Nobody who needs a check has a phone number to text.'); return; }
  $('#text-dlg-text').textContent =
    `This texts ${count} ${count === 1 ? 'person' : 'people'} who still need a check: "Reply YES if you're safe and warm, or HELP if you need someone to come by." Replies update the list live.`;
  $('#text-key').value = sessionStorage.getItem(KEY_STORE) || '';
  $('#err-text-key').hidden = true;
  $('#text-dialog').showModal();
}

async function onTextSubmit(event) {
  event.preventDefault();
  const key = $('#text-key').value.trim();
  const error = $('#err-text-key');
  if (!key) { error.textContent = 'Please enter the coordinator key.'; error.hidden = false; return; }

  const button = $('#text-send');
  button.disabled = true;
  button.textContent = 'Sending...';
  try {
    const res = await fetch('/api/send-checkins', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key })
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) { error.textContent = 'That coordinator key is not right.'; error.hidden = false; return; }
    if (!res.ok) throw new Error(data.error || `Server answered ${res.status}`);

    sessionStorage.setItem(KEY_STORE, key);
    $('#text-dialog').close();
    const parts = [`Sent ${data.sent} ${data.sent === 1 ? 'text' : 'texts'}.`];
    if (data.failed) parts.push(`${data.failed} failed.`);
    if (data.capped) parts.push(`${data.capped} more waiting, press again.`);
    toast(parts.join(' '));
  } catch (err) {
    console.error(err);
    error.textContent = err.message.includes('not set up')
      ? err.message
      : 'Could not send texts. Is this the live site on Vercel with Twilio set up?';
    error.hidden = false;
  } finally {
    button.disabled = false;
    button.textContent = 'Send texts';
  }
}

initFns.push(() => {
  const dialog = $('#text-dialog');
  $('#text-all').addEventListener('click', openTextDialog);
  $('#text-form').addEventListener('submit', onTextSubmit);
  $('#text-cancel').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
  $('#text-key').addEventListener('input', () => { $('#err-text-key').hidden = true; });
});
