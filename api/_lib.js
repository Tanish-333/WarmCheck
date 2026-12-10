/*
 * Shared helpers for the WarmCheck server functions (Vercel runs every file in /api,
 * except files starting with "_", as its own little server endpoint).
 *
 * No npm packages needed: Firestore and Twilio are both called with plain fetch().
 */
'use strict';

const crypto = require('crypto');

/* ---------- Settings (set these in Vercel > Project > Settings > Environment Variables) ---------- */
function env() {
  return {
    projectId: process.env.FIREBASE_PROJECT_ID,
    apiKey: process.env.FIREBASE_API_KEY,
    twilioSid: process.env.TWILIO_ACCOUNT_SID,
    twilioToken: process.env.TWILIO_AUTH_TOKEN,
    twilioFrom: process.env.TWILIO_FROM_NUMBER,
    coordinatorKey: process.env.COORDINATOR_KEY,
    webhookUrl: process.env.TWILIO_WEBHOOK_URL   // optional, only if Twilio calls a different URL than this site
  };
}

/* ---------- Phone numbers ---------- */

/* "(519) 555-0123" -> "+15195550123". Returns "" when it does not look like a phone number. */
function toE164(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length === 10) return '+1' + digits;                       // Canada / US without the 1
  if (digits.length === 11 && digits.startsWith('1')) return '+' + digits;
  if (digits.length >= 8 && digits.length <= 15 && String(phone).trim().startsWith('+')) return '+' + digits;
  return '';
}

/* Two numbers are the same person if their last 10 digits match */
function samePhone(a, b) {
  const tail = (n) => String(n || '').replace(/\D/g, '').slice(-10);
  return tail(a).length >= 7 && tail(a) === tail(b);
}

/* ---------- Firestore over its REST API ---------- */

/* Firestore sends values like { stringValue: "Sam" }. Turn them into plain JS values. */
function decode(value) {
  if (!value || 'nullValue' in value) return null;
  if ('stringValue' in value) return value.stringValue;
  if ('booleanValue' in value) return value.booleanValue;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return value.doubleValue;
  if ('timestampValue' in value) return Date.parse(value.timestampValue);
  if ('arrayValue' in value) return (value.arrayValue.values || []).map(decode);
  if ('mapValue' in value) return decodeFields(value.mapValue.fields || {});
  return null;
}
function decodeFields(fields) {
  const out = {};
  Object.entries(fields || {}).forEach(([key, value]) => { out[key] = decode(value); });
  return out;
}

/* And the other way round, for the few kinds of values we write */
function encode(value) {
  if (value === null || value === undefined) return { nullValue: null };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') {
    return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  }
  return { stringValue: String(value) };
}

function docsUrl(cfg, path = '') {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/(default)/documents/people${path}`;
}

/* Every person on the list, as { id, name, phone, checked, ... } */
async function listPeople(cfg, fetchFn = fetch) {
  const people = [];
  let pageToken = '';
  for (let page = 0; page < 20; page++) {                 // 20 pages x 300 = 6000 people max
    const url = `${docsUrl(cfg)}?pageSize=300&key=${encodeURIComponent(cfg.apiKey)}`
      + (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '');
    const res = await fetchFn(url);
    if (!res.ok) throw new Error(`Firestore list failed (${res.status})`);
    const data = await res.json();
    (data.documents || []).forEach((doc) => {
      people.push({ id: doc.name.split('/').pop(), ...decodeFields(doc.fields) });
    });
    if (!data.nextPageToken) break;
    pageToken = data.nextPageToken;
  }
  return people;
}

/* Change only the given fields of one person (the Firestore rules decide which fields may change) */
async function updatePerson(cfg, id, changes, fetchFn = fetch) {
  const mask = Object.keys(changes).map((key) => `updateMask.fieldPaths=${encodeURIComponent(key)}`).join('&');
  const url = `${docsUrl(cfg, '/' + encodeURIComponent(id))}?key=${encodeURIComponent(cfg.apiKey)}&${mask}&currentDocument.exists=true`;
  const fields = {};
  Object.entries(changes).forEach(([key, value]) => { fields[key] = encode(value); });
  const res = await fetchFn(url, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields })
  });
  if (!res.ok) throw new Error(`Firestore update failed (${res.status})`);
}

/* ---------- Twilio ---------- */

async function sendSms(cfg, to, body, fetchFn = fetch) {
  const url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(cfg.twilioSid)}/Messages.json`;
  const res = await fetchFn(url, {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + Buffer.from(`${cfg.twilioSid}:${cfg.twilioToken}`).toString('base64'),
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: new URLSearchParams({ To: to, From: cfg.twilioFrom, Body: body }).toString()
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`Twilio send failed (${res.status}) ${detail.slice(0, 200)}`);
  }
}

/*
 * Twilio signs every webhook so nobody else can pretend to be Twilio.
 * Signature = base64( HMAC-SHA1( authToken, fullUrl + each POST param name+value, sorted by name ) )
 */
function twilioSignature(authToken, url, params) {
  const data = url + Object.keys(params || {}).sort().map((key) => key + params[key]).join('');
  return crypto.createHmac('sha1', authToken).update(Buffer.from(data, 'utf-8')).digest('base64');
}

/* Compare two secrets without leaking timing hints */
function safeEqual(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

/* Text for an XML reply (TwiML) */
function xmlEscape(text) {
  return String(text).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
}

module.exports = {
  env, toE164, samePhone, decodeFields, encode, listPeople, updatePerson,
  sendSms, twilioSignature, safeEqual, xmlEscape
};
