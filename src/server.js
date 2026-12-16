// Trade Notes server: plain node:http, zero runtime dependencies.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCentaur } from './centaur.js';
import { createEngine } from './engine.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const PORT = Number(process.env.PORT || 8080);
const REFRESH_MS = Number(process.env.REFRESH_MS || 180_000);
const SOURCE = 'Centaur API v2 (live)';

const api = createCentaur();
const engine = createEngine(api, { snapshotPath: process.env.SNAPSHOT_PATH || join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'snapshot.json') });

const freshness = () => ({ stale: engine.state.stale, lastRefresh: engine.state.lastRefresh, rateLimitedUntil: api.isBlocked() ? api.stats.rateLimitedUntil : null });

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };

function send(res, status, body, headers = {}) {
  for (const k of Object.keys(headers)) if (headers[k] === undefined) delete headers[k];
  res.writeHead(status, headers);
  res.end(body);
}

// Full (non-lite) note lookups spend upstream budget: limit them per client IP.
const ipHits = new Map();
function ipAllowed(ip, max = 6, windowMs = 10 * 60_000) {
  const now = Date.now();
  const hits = (ipHits.get(ip) || []).filter((t) => now - t < windowMs);
  if (hits.length >= max) return false;
  hits.push(now);
  ipHits.set(ip, hits);
  if (ipHits.size > 10_000) ipHits.delete(ipHits.keys().next().value);
  return true;
}

const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('timeout'), { code: 'TIMEOUT' })), ms))]);

function json(res, status, obj, extra = {}) {
  const body = JSON.stringify({ source: SOURCE, computedAt: obj.computedAt || new Date().toISOString(), ...obj });
  send(res, status, body, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, OPTIONS',
    'access-control-allow-headers': 'content-type',
    ...extra,
  });
}

async function serveStatic(req, res, pathname) {
  let p = pathname === '/' ? '/index.html' : pathname;
  p = normalize(decodeURIComponent(p)).replace(/^(\.\.[/\\])+/, '');
  const file = join(ROOT, p);
  if (!file.startsWith(ROOT + sep)) return send(res, 403, 'forbidden');
  try {
    let data = await readFile(file);
    if (file.endsWith('index.html')) {
      // Open Graph text = the live headline (escaped), so shared links show the real number.
      const h = engine.state.board?.headline;
      const desc = h?.text ? `${h.text}. ${h.howMatched}` : 'Community Notes for trading calls: is there a position behind the post? Live from the Centaur API.';
      const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
      const host = /^[a-z0-9.:-]+$/i.test(req.headers.host || '') ? req.headers.host : 'trade-notes.fly.dev';
      const proto = host.startsWith('localhost') || host.startsWith('127.') ? 'http' : 'https';
      data = Buffer.from(data.toString('utf8').replaceAll('__OG_DESC__', esc(desc)).replaceAll('__OG_IMAGE__', `${proto}://${host}/og.png`));
    }
    send(res, 200, data, {
      'content-type': TYPES[extname(file)] || 'application/octet-stream',
      'cache-control': extname(file) === '.html' ? 'no-cache' : 'public, max-age=300',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'strict-origin-when-cross-origin',
      ...(extname(file) === '.html'
        ? { 'content-security-policy': "default-src 'self'; script-src 'self' https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: https:; connect-src 'self' https://fonts.googleapis.com https://fonts.gstatic.com https://cdn.jsdelivr.net; frame-ancestors 'none'; base-uri 'none'" }
        : {}),
    });
  } catch {
    send(res, 404, 'not found', { 'content-type': 'text/plain' });
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const { pathname } = url;
  try {
    if (req.method === 'OPTIONS' && pathname.startsWith('/api/')) return json(res, 204, {});
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'method not allowed');

    if (pathname === '/api/health') {
      const s = engine.state;
      return json(res, 200, { ok: !!s.feed || !s.lastError, upstream: 'centaur', lastRefresh: s.lastRefresh, posts: s.feed?.posts.length ?? 0, windowPosts: s.allPosts.length, stale: s.stale, phase: s.phase, lastError: s.lastError?.message ?? null, rateLimitedUntil: api.isBlocked() ? api.stats.rateLimitedUntil : null, upstreamCalls: api.stats.requests });
    }

    if (pathname === '/api/feed') {
      const feed = await engine.waitForFeed();
      if (!feed) return json(res, 503, { error: 'warming_up', message: engine.state.lastError?.message || 'Still computing the first batch of notes, retry in a few seconds.', posts: [] }, { 'retry-after': '5' });
      return json(res, 200, { computedAt: feed.computedAt, ...freshness(), count: feed.posts.length, order: 'contradictions_first', posts: feed.posts });
    }

    if (pathname === '/api/board') {
      const b = engine.state.board;
      if (!b) {
        engine.refresh();
        return json(res, 503, { error: 'warming_up', message: 'The 7-day contradictions board is still being computed (about a minute after start). Retry shortly.', phase: engine.state.phase }, { 'retry-after': '10' });
      }
      return json(res, 200, { ...b, ...freshness() });
    }

    if (pathname === '/api/note') {
      const target = url.searchParams.get('url');
      if (!target) return json(res, 400, { error: 'missing_url', message: 'Pass ?url=<x.com status URL>' });
      const lite = url.searchParams.get('lite') === '1';
      // CORS only for lite lookups (precomputed answers); the site itself is same-origin.
      const cors = lite ? {} : { 'access-control-allow-origin': undefined };
      const ip = String(req.headers['fly-client-ip'] || req.socket.remoteAddress || '?');
      if (!lite && !engine.isPrecomputed(target) && !ipAllowed(ip)) {
        return json(res, 429, { error: 'busy', message: 'You have checked a lot of posts in a short time. Try again in a few minutes.' }, cors);
      }
      let r;
      try {
        r = await withTimeout(engine.noteForUrl(target, { lite }), 25_000);
      } catch (err) {
        if (err.code === 'TIMEOUT') return json(res, 504, { error: 'timeout', message: 'Centaur is slow right now; try again shortly.' }, cors);
        throw err;
      }
      return json(res, r.status, { ...r.body, computedAt: r.body.post?.computedAt || new Date().toISOString() }, cors);
    }

    if (pathname.startsWith('/api/')) return json(res, 404, { error: 'not_found' });
    return serveStatic(req, res, pathname);
  } catch (err) {
    console.error('request failed', pathname, err.message);
    if (pathname.startsWith('/api/')) return json(res, 502, { error: 'upstream_error', message: 'Centaur API request failed; try again shortly.' });
    send(res, 500, 'internal error');
  }
});

server.listen(PORT, async () => {
  console.log(`Trade Notes on http://localhost:${PORT}`);
  await engine.loadSnapshot();
  engine.refresh();
  setInterval(() => engine.refresh(), REFRESH_MS).unref();
});
