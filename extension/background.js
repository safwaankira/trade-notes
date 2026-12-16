// Service worker: the only place that talks to the Trade Notes server.
importScripts('config.js');

const cache = new Map(); // statusId -> {at, value}
const TTL_HIT = 10 * 60_000;
const TTL_MISS = 30 * 60_000;
let inflight = 0;
const queue = [];

function runQueued(fn) {
  return new Promise((resolve, reject) => {
    queue.push({ fn, resolve, reject });
    pump();
  });
}
function pump() {
  while (inflight < 3 && queue.length) {
    const { fn, resolve, reject } = queue.shift();
    inflight++;
    fn().then(resolve, reject).finally(() => {
      inflight--;
      pump();
    });
  }
}

async function getNote(handle, statusId) {
  const hit = cache.get(statusId);
  if (hit && Date.now() - hit.at < (hit.value.ok ? TTL_HIT : TTL_MISS)) return hit.value;
  const server = (await tnGetServer()).replace(/\/$/, '');
  const url = `${server}/api/note?lite=1&url=${encodeURIComponent(`https://x.com/${handle}/status/${statusId}`)}`;
  const value = await runQueued(async () => {
    try {
      const r = await fetch(url, { headers: { accept: 'application/json' } });
      const body = await r.json().catch(() => null);
      return { ok: r.status === 200 && !!body?.tracked && !!body?.post, status: r.status, body, server };
    } catch (e) {
      return { ok: false, status: 0, error: String(e.message || e), server };
    }
  });
  if (value.status !== 0) cache.set(statusId, { at: Date.now(), value });
  if (cache.size > 3000) cache.delete(cache.keys().next().value);
  return value;
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'tn-note' && /^[A-Za-z0-9_]{1,15}$/.test(msg.handle) && /^\d{5,25}$/.test(msg.statusId)) {
    getNote(msg.handle, msg.statusId).then(sendResponse);
    return true;
  }
  if (msg?.type === 'tn-health') {
    tnGetServer().then(async (server) => {
      try {
        const r = await fetch(`${server.replace(/\/$/, '')}/api/health`);
        sendResponse({ ok: r.ok, body: await r.json() });
      } catch (e) {
        sendResponse({ ok: false, error: String(e.message || e) });
      }
    });
    return true;
  }
  if (msg?.type === 'tn-clear') {
    cache.clear();
    sendResponse({ ok: true });
  }
  return false;
});
