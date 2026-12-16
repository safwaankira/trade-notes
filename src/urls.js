// X URL parsing and handle matching.

const HOSTS = new Set(['x.com', 'twitter.com', 'mobile.twitter.com', 'mobile.x.com', 'www.x.com', 'www.twitter.com', 'fxtwitter.com', 'vxtwitter.com', 'fixupx.com']);
const HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/;

/**
 * Parse an X status URL. Returns {handle, statusId} or null.
 * Accepts x.com / twitter.com (+ mobile / fx mirrors), with or without scheme, query, trailing segments (/photo/1).
 */
export function parseStatusUrl(input) {
  if (typeof input !== 'string') return null;
  let s = input.trim();
  if (!s || s.length > 500) return null;
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  let u;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if (!HOSTS.has(u.hostname.toLowerCase())) return null;
  const parts = u.pathname.split('/').filter(Boolean);
  // /<handle>/status/<id>[/...]  or  /i/web/status/<id> (no handle)
  const idx = parts.findIndex((p) => p === 'status' || p === 'statuses');
  if (idx < 1 || !parts[idx + 1]) return null;
  const statusId = parts[idx + 1];
  if (!/^\d{5,25}$/.test(statusId)) return null;
  const handle = parts[idx - 1];
  if (handle === 'web' && parts[0] === 'i') return { handle: null, statusId };
  if (!HANDLE_RE.test(handle)) return null;
  return { handle, statusId };
}

/** Status id from a stored source URL (feed source.url / messages preview.url). */
export function statusIdOf(url) {
  if (typeof url !== 'string') return null;
  const m = url.match(/\/status(?:es)?\/(\d+)/);
  return m ? m[1] : null;
}

export function normalizeHandle(h) {
  if (typeof h !== 'string') return '';
  return h.trim().replace(/^@/, '').toLowerCase();
}

/** Exact, case-insensitive handle match against a /traders row (source.handle or source.profileUrl). */
export function traderMatchesHandle(trader, handle) {
  const want = normalizeHandle(handle);
  if (!want || trader?.source?.platform && trader.source.platform !== 'X') return false;
  if (normalizeHandle(trader?.source?.handle) === want) return true;
  const prof = trader?.source?.profileUrl;
  if (typeof prof === 'string') {
    const m = prof.match(/^https?:\/\/(?:www\.)?(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})\/?$/i);
    if (m && m[1].toLowerCase() === want) return true;
  }
  return false;
}

export function findTraderByHandle(traders, handle) {
  return (traders || []).find((tr) => traderMatchesHandle(tr, handle)) || null;
}
