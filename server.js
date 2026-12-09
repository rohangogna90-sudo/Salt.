/* Kurosaw catalog API - zero dependencies (only Node's built-in modules).
 *
 *   GET /api/list                 slim catalog for every card / search / home row (no episode links)
 *   GET /api/episodes?ids=1,2,3   episode links for those anime ids (called when someone opens the player)
 *   GET /api/health               for Render's health check / uptime pingers
 *
 * Data lives in data/anime.json. To update the catalog: replace that file, commit, push - Render redeploys.
 * Env vars (all optional):  PORT (Render sets it),  ALLOWED_ORIGINS = comma list, e.g. https://kurosaw.free.nf  (default: any site)
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const ORIGINS = (process.env.ALLOWED_ORIGINS || '*').split(',').map(s => s.trim().replace(/\/$/, '')).filter(Boolean);

/* ---------- data: loaded at start-up and re-checked automatically, so small edits show up without a redeploy ----------
 * DATA_URL (optional)  a public link to your anime.json, e.g. the "raw" GitHub link. Edit the file on GitHub and the API picks
 *                      the change up within REFRESH_SECONDS. Without it the API reads data/anime.json and re-reads it when it changes.
 * REFRESH_SECONDS      how often to check (default 60)
 * RELOAD_KEY (optional) lets you force an instant refresh:  /api/reload?key=YOUR_KEY
 */
const DATA_URL = process.env.DATA_URL || '';
const REFRESH = Math.max(10, +process.env.REFRESH_SECONDS || 60) * 1000;
const FILE = path.join(__dirname, 'data', 'anime.json');
let S = null;        /* current prepared data */
let srcSig = '';     /* signature of the source we last loaded */

function prepare(text) {
  const raw = JSON.parse(text);
  if (!Array.isArray(raw)) throw new Error('anime.json must be an array');
  const slim = raw.map(a => ({
    id: a.id, title: a.title, alternativeTitles: a.alternativeTitles, genre: a.genre,
    trending: a.trending, featured: a.featured, language: a.language, rating: a.rating, year: a.year,
    description: a.description, posterUrl: a.posterUrl, sliderUrl: a.sliderUrl, trailerUrl: a.trailerUrl,
    type: a.type, studio: a.studio, status: a.status, ageGroup: a.ageGroup,
    totalEpisodes: a.totalEpisodes, eps: (a.episodes || []).map(e => e.episodeNumber)
  }));
  const hay = raw.map(a => [a.title].concat(a.alternativeTitles || []).join(' | ').toLowerCase());
  const listJson = Buffer.from(JSON.stringify(slim));
  const links = new Map(); /* id -> { episodeNumber: url } */
  const epTag = {};        /* id -> etag of its links */
  raw.forEach(a => {
    const m = {};
    (a.episodes || []).forEach(e => { if (e.streamingUrl) m[e.episodeNumber] = e.streamingUrl; });
    links.set(a.id, m);
  });
  return {
    count: raw.length, listJson, slim, hay,
    listGzip: zlib.gzipSync(listJson, { level: 9 }),
    listBr: zlib.brotliCompressSync(listJson, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 } }),
    listTag: '"' + crypto.createHash('sha1').update(listJson).digest('hex').slice(0, 20) + '"',
    links, at: new Date().toISOString()
  };
}

async function readSource() {
  if (DATA_URL) {
    const r = await fetch(DATA_URL, { headers: { 'Cache-Control': 'no-cache' } });
    if (!r.ok) throw new Error('DATA_URL answered HTTP ' + r.status);
    return await r.text();
  }
  return fs.readFileSync(FILE, 'utf8');
}

/* returns true if the data changed */
async function refresh(force) {
  try {
    const text = await readSource();
    const sig = crypto.createHash('sha1').update(text).digest('hex');
    if (!force && sig === srcSig) return false;
    const next = prepare(text);       /* a broken file never replaces the working data */
    const first = !S;
    S = next; srcSig = sig;
    console.log((first ? 'Loaded ' : 'Updated: ') + S.count + ' anime | list ' + (S.listJson.length / 1024).toFixed(0) + ' KB raw, ' +
      (S.listGzip.length / 1024).toFixed(0) + ' KB gzip, ' + (S.listBr.length / 1024).toFixed(0) + ' KB brotli');
    return true;
  } catch (e) {
    console.error('Refresh failed (keeping the old data): ' + e.message);
    if (!S) throw e;
    return false;
  }
}

/* ---------- helpers ---------- */
function cors(req, res) {
  const origin = (req.headers.origin || '').replace(/\/$/, '');
  if (ORIGINS.includes('*')) res.setHeader('Access-Control-Allow-Origin', '*');
  else if (origin && ORIGINS.includes(origin)) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin'); }
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Max-Age', '86400');
}
function send(res, code, body, headers) {
  res.writeHead(code, headers);
  res.end(body);
}
function json(res, code, obj, cache) {
  send(res, code, JSON.stringify(obj), {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': cache || 'no-store'
  });
}

/* ---------- server ---------- */
const server = http.createServer((req, res) => {
  cors(req, res);
  if (req.method === 'OPTIONS') return send(res, 204, '', {});
  if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'method not allowed' });

  const url = new URL(req.url, 'http://x');
  const p = url.pathname.replace(/\/+$/, '') || '/';

  if (p === '/api/health') return json(res, 200, { ok: true, anime: S.count, dataLoadedAt: S.at, source: DATA_URL ? 'url' : 'file' });

  if (p === '/api/reload') {
    if (!process.env.RELOAD_KEY || url.searchParams.get('key') !== process.env.RELOAD_KEY) return json(res, 403, { error: 'forbidden' });
    return refresh(true).then(ch => json(res, 200, { ok: true, anime: S.count, changed: ch }), e => json(res, 500, { error: e.message }));
  }

  if (p === '/api/list') {
    const d = S; /* data can be swapped while we answer; keep one version */
    const h = {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-cache',  /* browsers must re-check every time; an unchanged list costs only a tiny 304 reply */
      'ETag': d.listTag,
      'Vary': 'Accept-Encoding'
    };
    if (req.headers['if-none-match'] === d.listTag) return send(res, 304, '', h);
    const ae = String(req.headers['accept-encoding'] || '');
    let body = d.listJson;
    if (/\bbr\b/.test(ae)) { body = d.listBr; h['Content-Encoding'] = 'br'; }
    else if (/\bgzip\b/.test(ae)) { body = d.listGzip; h['Content-Encoding'] = 'gzip'; }
    h['Content-Length'] = body.length;
    return send(res, 200, req.method === 'HEAD' ? '' : body, h);
  }

  if (p === '/api/search') {
    const d = S, sp = url.searchParams;
    const q = String(sp.get('q') || '').trim().toLowerCase();
    const words = q.split(/\s+/).filter(Boolean);
    const genre = String(sp.get('genre') || '').trim().toLowerCase();
    const status = String(sp.get('status') || '').trim().toLowerCase();
    const type = String(sp.get('type') || '').trim().toLowerCase();
    const year = parseInt(sp.get('year'), 10) || 0;
    const limit = Math.min(100, Math.max(1, parseInt(sp.get('limit'), 10) || 20));
    const offset = Math.max(0, parseInt(sp.get('offset'), 10) || 0);
    const hits = [];
    d.slim.forEach((a, i) => {
      if (genre && !(a.genre || []).some(g => String(g).toLowerCase() === genre)) return;
      if (status && String(a.status || '').toLowerCase() !== status) return;
      if (type && String(a.type || '').toLowerCase() !== type) return;
      if (year && a.year !== year) return;
      let score = 0;
      if (words.length) {
        const h = d.hay[i];
        if (!words.every(w => h.includes(w))) return;
        const t = String(a.title || '').toLowerCase();
        score = t.startsWith(q) ? 3 : t.includes(q) ? 2 : 1; /* title match ranks above alternative-name match */
      }
      hits.push({ a, i, score });
    });
    hits.sort((x, y) => y.score - x.score || x.i - y.i);   /* same score: keep catalog order (ongoing first) */
    const results = hits.slice(offset, offset + limit).map(({ a }) => ({
      id: a.id, title: a.title, posterUrl: a.posterUrl, year: a.year, rating: a.rating, genre: a.genre,
      status: a.status, language: a.language, type: a.type, ageGroup: a.ageGroup, totalEpisodes: a.totalEpisodes
    }));
    return json(res, 200, { total: hits.length, offset, limit, results }, 'public, max-age=30');
  }

  if (p === '/api/episodes') {
    const ids = String(url.searchParams.get('ids') || '').split(',').map(Number).filter(n => Number.isInteger(n) && n > 0).slice(0, 40);
    if (!ids.length) return json(res, 400, { error: 'ids required, e.g. ?ids=1,2' });
    const out = {};
    ids.forEach(id => { if (S.links.has(id)) out[id] = S.links.get(id); });
    return json(res, 200, out, 'public, max-age=30');
  }

  if (p === '/') return json(res, 200, { name: 'Kurosaw API', endpoints: ['/api/list', '/api/search?q=', '/api/episodes?ids=', '/api/health'] });
  json(res, 404, { error: 'not found' });
});
refresh(true).then(() => {
  server.listen(PORT, '0.0.0.0', () => console.log('Kurosaw API listening on ' + PORT + (DATA_URL ? ' (data from DATA_URL)' : ' (data from data/anime.json)') + ', checking for changes every ' + REFRESH / 1000 + 's'));
  setInterval(() => { refresh(false); }, REFRESH);
}).catch(e => { console.error('Cannot start: ' + e.message); process.exit(1); });
