/*
 * POST /api/sms   (Twilio calls this when someone replies to a WarmCheck text)
 *
 * YES / OK / SAFE ...  -> person is marked as checked ("Text reply"), card turns green live
 * anything else (HELP, or a YES that also says help/no/cold) -> flagged "Asked for help" and jumps to the top of the list
 *
 * In Twilio: Phone Numbers > your number > Messaging > "A message comes in"
 *   Webhook  https://YOUR-SITE.vercel.app/api/sms   HTTP POST
 */
'use strict';

const { env, samePhone, listPeople, updatePerson, twilioSignature, safeEqual, xmlEscape } = require('./_lib');

const SAFE_WORDS = /^(yes|y|yeah|yep|ok|okay|safe|fine|good|im ok|i'm ok|i am ok|all good)\b/i;

function twiml(res, message) {
  res.setHeader('Content-Type', 'text/xml');
  return res.status(200).send(
    `<?xml version="1.0" encoding="UTF-8"?><Response>${message ? `<Message>${xmlEscape(message)}</Message>` : ''}</Response>`
  );
}

function requestUrl(req, cfg) {
  if (cfg.webhookUrl) return cfg.webhookUrl;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  return `https://${host}${req.url}`;
}

async function handler(req, res, deps = {}) {
  const fetchFn = deps.fetch || fetch;
  const now = deps.now || Date.now;
  const cfg = deps.cfg || env();

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).send('Use POST.');
  }
  if (!cfg.twilioToken || !cfg.projectId || !cfg.apiKey) {
    return res.status(503).send('Text check-in is not set up yet.');
  }

  const params = req.body && typeof req.body === 'object' ? req.body : {};

  // Make sure this really came from Twilio
  const expected = twilioSignature(cfg.twilioToken, requestUrl(req, cfg), params);
  if (!safeEqual(req.headers['x-twilio-signature'], expected)) {
    return res.status(403).send('Bad signature.');
  }

  const from = params.From || '';
  const text = String(params.Body || '').trim().slice(0, 160);

  let people;
  try {
    people = await listPeople(cfg, fetchFn);
  } catch (err) {
    console.error(err);
    return twiml(res, 'WarmCheck: sorry, we could not save your reply. If you need help now, call 911.');
  }

  const matches = people.filter((p) => samePhone(p.phone, from));
  if (!matches.length) {
    return twiml(res, "WarmCheck: we couldn't find this number on our list. If you need help now, call 911.");
  }

  const time = now();
  const isSafe = SAFE_WORDS.test(text) && !/\b(help|not|no|cold|hurt)\b/i.test(text);
  const changes = isSafe
    ? { checked: true, checkedAt: time, checkedBy: 'Text reply', textStatus: 'safe', textAt: time, textReply: text }
    : { textStatus: 'help', textAt: time, textReply: text };

  try {
    for (const person of matches) await updatePerson(cfg, person.id, changes, fetchFn);
  } catch (err) {
    console.error(err);
    return twiml(res, 'WarmCheck: sorry, we could not save your reply. If you need help now, call 911.');
  }

  const name = String(matches[0].name || '').trim().split(/\s+/)[0];
  return twiml(res, isSafe
    ? `Thanks${name ? ' ' + name : ''}, you're marked as safe. Stay warm!`
    : "Thanks, we've told our volunteers and someone will check on you soon. If you are in danger, call 911.");
}

module.exports = handler;
module.exports.SAFE_WORDS = SAFE_WORDS;
