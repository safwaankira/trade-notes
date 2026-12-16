import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCentaur, parseRetryAfter } from '../src/centaur.js';

const ok = (data) => new Response(JSON.stringify({ success: true, data }), { status: 200 });

test('client caches GETs for 60s and never sends the key anywhere but the base URL', async () => {
  const seen = [];
  const api = createCentaur({ apiKey: 'k', base: 'https://api.example/v2', fetchImpl: async (url, init) => (seen.push([url, init.headers['x-api-key']]), ok({ results: [1] })) });
  await api.get('/feed', { limit: 1 });
  await api.get('/feed', { limit: 1 });
  assert.equal(seen.length, 1);
  assert.ok(seen[0][0].startsWith('https://api.example/v2/feed'));
  assert.equal(api.stats.cacheHits, 1);
});

test('429 with a long retry-after opens the circuit: no further upstream calls', async () => {
  let n = 0;
  const api = createCentaur({ apiKey: 'k', fetchImpl: async () => (n++, new Response('{"success":false}', { status: 429, headers: { 'retry-after': '2654' } })) });
  await assert.rejects(api.get('/feed'), /rate limit/);
  await assert.rejects(api.get('/events'), /paused until/);
  assert.equal(n, 1);
  assert.equal(api.isBlocked(), true);
});

test('5xx is retried once', async () => {
  let n = 0;
  const api = createCentaur({ apiKey: 'k', retryDelayMs: 1, fetchImpl: async () => (++n === 1 ? new Response('x', { status: 502 }) : ok({ results: [] })) });
  await api.get('/feed');
  assert.equal(n, 2);
});

test('hard cap: requests beyond maxPerMinute wait for the window', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let n = 0;
  const api = createCentaur({ apiKey: 'k', maxPerMinute: 2, fetchImpl: async () => (n++, ok({ results: [] })) });
  const p = Promise.all([api.get('/a'), api.get('/b'), api.get('/c')]);
  for (let i = 0; i < 20; i++) await Promise.resolve();
  assert.equal(n, 2, 'third call is held back');
  t.mock.timers.tick(60_010);
  await p;
  assert.equal(n, 3);
});

test('Retry-After: seconds, HTTP-date, or missing (→ default long backoff)', async () => {
  assert.equal(parseRetryAfter('2654'), 2654000);
  assert.equal(parseRetryAfter(new Date(Date.parse('2026-12-16T16:00:00Z') + 90_000).toUTCString(), Date.parse('2026-12-16T16:00:00Z')), 90_000);
  assert.equal(parseRetryAfter(null), null);
  let n = 0;
  const api = createCentaur({ apiKey: 'k', fetchImpl: async () => (n++, new Response('{}', { status: 429 })) });
  await assert.rejects(api.get('/feed'), /rate limit/);
  assert.equal(n, 1, 'no hammering without Retry-After');
  assert.ok(Date.parse(api.stats.rateLimitedUntil) - Date.now() >= 4 * 60_000);
});

test('bounded queue rejects instead of waiting forever', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const api = createCentaur({ apiKey: 'k', maxPerMinute: 1, maxQueue: 2, fetchImpl: async () => ok({ results: [] }) });
  const a = api.get('/a');
  const b = api.get('/b');
  await assert.rejects(api.get('/c'), /budget busy/);
  t.mock.timers.tick(61_000);
  await Promise.all([a, b]);
});
