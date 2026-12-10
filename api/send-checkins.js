/*
 * POST /api/send-checkins   body: { "key": "<coordinator key>" }
 *
 * Texts every person who is NOT checked yet and has a phone number:
 *   "Reply YES if you're safe and warm, or HELP if you need someone to come by."
 * Their reply goes to /api/sms, which updates the Check List live.
 *
 * Only someone who knows COORDINATOR_KEY (a Vercel environment variable, never in the page)
 * can send texts, because every text costs money.
 */
'use strict';

const { env, toE164, listPeople, updatePerson, sendSms, safeEqual } = require('./_lib');

const MAX_TEXTS = 50;                 // safety cap per press
const RESEND_AFTER_MS = 15 * 60 * 1000;   // don't text the same person twice within 15 minutes

function firstName(name) {
  return String(name || '').trim().split(/\s+/)[0] || 'there';
}

function checkinMessage(person) {
  return `WarmCheck: Hi ${firstName(person.name)}, we're checking on neighbours during the storm. `
    + `Reply YES if you're safe and warm, or HELP if you need someone to come by. Emergency? Call 911.`;
}

async function handler(req, res, deps = {}) {
  const fetchFn = deps.fetch || fetch;
  const now = deps.now || Date.now;
  const cfg = deps.cfg || env();

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Use POST.' });
  }

  const missing = ['projectId', 'apiKey', 'twilioSid', 'twilioToken', 'twilioFrom', 'coordinatorKey']
    .filter((key) => !cfg[key]);
  if (missing.length) {
    return res.status(503).json({ error: 'Text check-in is not set up yet. Add the Twilio settings in Vercel (see README).' });
  }

  const body = typeof req.body === 'string' ? safeJson(req.body) : (req.body || {});
  if (!safeEqual(body.key, cfg.coordinatorKey)) {
    return res.status(401).json({ error: 'That coordinator key is not right.' });
  }

  let people;
  try {
    people = await listPeople(cfg, fetchFn);
  } catch (err) {
    console.error(err);
    return res.status(502).json({ error: 'Could not read the list from Firestore.' });
  }

  const time = now();
  const targets = people.filter((p) => !p.checked && toE164(p.phone)
    && !(p.textStatus === 'sent' && p.textAt && time - p.textAt < RESEND_AFTER_MS));
  const skipped = people.filter((p) => !p.checked).length - targets.length;

  let sent = 0;
  let failed = 0;
  for (const person of targets.slice(0, MAX_TEXTS)) {
    try {
      await sendSms(cfg, toE164(person.phone), checkinMessage(person), fetchFn);
      await updatePerson(cfg, person.id, { textStatus: 'sent', textAt: time, textReply: null }, fetchFn);
      sent++;
    } catch (err) {
      console.error(`Text to ${person.id} failed:`, err.message);
      failed++;
    }
  }

  return res.status(200).json({
    sent,
    failed,
    skipped,
    capped: Math.max(0, targets.length - MAX_TEXTS)
  });
}

function safeJson(text) {
  try { return JSON.parse(text); } catch (err) { return {}; }
}

module.exports = handler;
module.exports.checkinMessage = checkinMessage;
