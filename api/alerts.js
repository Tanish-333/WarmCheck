/*
 * GET /api/alerts?bbox=west,south,east,north
 *
 * Passes the request on to Environment Canada's free weather alerts API
 * (api.weather.gc.ca), so the browser never has cross-site issues. Cached for 5 minutes.
 */
'use strict';

const NUMBER = '-?\\d{1,3}(\\.\\d{1,6})?';
const BBOX = new RegExp(`^${NUMBER},${NUMBER},${NUMBER},${NUMBER}$`);

async function handler(req, res, deps = {}) {
  const fetchFn = deps.fetch || fetch;
  const bbox = String((req.query && req.query.bbox) || '');
  if (!BBOX.test(bbox)) return res.status(400).json({ error: 'bbox must be west,south,east,north' });

  const url = `https://api.weather.gc.ca/collections/weather-alerts/items?f=json&lang=en&limit=50&bbox=${bbox}`;
  try {
    const upstream = await fetchFn(url, { headers: { Accept: 'application/geo+json, application/json' } });
    if (!upstream.ok) return res.status(502).json({ error: `Environment Canada answered ${upstream.status}` });
    const data = await upstream.json();
    res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');
    return res.status(200).json(data);
  } catch (err) {
    console.error(err);
    return res.status(502).json({ error: 'Could not reach Environment Canada.' });
  }
}

module.exports = handler;
