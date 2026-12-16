// Hits every endpoint of a running Trade Notes server and prints a short summary.
// Usage: node scripts/smoke.js [baseUrl] [--save]   (--save writes docs/sample-feed.json and docs/sample-board.json)
import { writeFile } from 'node:fs/promises';

const base = (process.argv.find((a) => a.startsWith('http')) || 'http://localhost:8080').replace(/\/$/, '');
const save = process.argv.includes('--save');

async function get(path) {
  const t0 = Date.now();
  const r = await fetch(base + path);
  const body = await r.json().catch(() => null);
  return { status: r.status, ms: Date.now() - t0, body };
}

const health = await get('/api/health');
console.log('health', health.status, JSON.stringify(health.body));

let board = await get('/api/board');
for (let i = 0; i < 40 && board.status === 503; i++) {
  await new Promise((r) => setTimeout(r, 5000));
  board = await get('/api/board');
}
console.log('board', board.status, `${board.ms}ms`, board.body?.headline?.text, `traders=${board.body?.traders?.length}`, `stale=${board.body?.stale}`);
for (const p of board.body?.damning || []) console.log('  damning:', `@${p.author.handle}`, p.notes.map((n) => `${n.direction} ${n.asset}: ${n.verdict.label}`).join(' | '), p.url);

const feed = await get('/api/feed');
const counts = {};
for (const p of feed.body?.posts || []) for (const n of p.notes) counts[n.verdict.code] = (counts[n.verdict.code] || 0) + 1;
console.log('feed', feed.status, `${feed.ms}ms`, `posts=${feed.body?.count}`, JSON.stringify(counts));

const sampleUrl = feed.body?.posts?.[0]?.url;
if (sampleUrl) {
  const n = await get(`/api/note?url=${encodeURIComponent(sampleUrl)}`);
  console.log('note(feed post)', n.status, `${n.ms}ms`, n.body?.tracked, n.body?.post?.verdict?.label);
}
const fake = await get(`/api/note?url=${encodeURIComponent('https://x.com/nottracked_zq9/status/1234567890123')}`);
console.log('note(untracked handle)', fake.status, JSON.stringify(fake.body?.error));
const bad = await get(`/api/note?url=${encodeURIComponent('https://example.com/nope')}`);
console.log('note(bad url)', bad.status, JSON.stringify(bad.body?.error));

if (save) {
  await writeFile('docs/sample-feed.json', JSON.stringify(feed.body, null, 2));
  await writeFile('docs/sample-board.json', JSON.stringify(board.body, null, 2));
  console.log('saved docs/sample-feed.json and docs/sample-board.json');
}
