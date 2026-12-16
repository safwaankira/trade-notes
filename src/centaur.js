// Minimal Centaur API v2 client: 60s GET cache, max-N concurrency, one retry on 429/5xx.
// The API key is read from the environment and only ever sent to api.centaur.io.

export const DEFAULT_BASE = 'https://api.centaur.io/v2';

export class CentaurError extends Error {
  constructor(message, status, body) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

export function createLimiter(max) {
  let active = 0;
  const queue = [];
  const next = () => {
    if (active >= max || queue.length === 0) return;
    active++;
    const { fn, resolve, reject } = queue.shift();
    Promise.resolve()
      .then(fn)
      .then(resolve, reject)
      .finally(() => {
        active--;
        next();
      });
  };
  return (fn) =>
    new Promise((resolve, reject) => {
      queue.push({ fn, resolve, reject });
      next();
    });
}

/** Retry-After as delay-seconds or HTTP-date → milliseconds, or null if absent/unparseable. */
export function parseRetryAfter(v, now = Date.now()) {
  if (v == null || v === '') return null;
  const n = Number(v);
  if (Number.isFinite(n)) return n > 0 ? n * 1000 : null;
  const at = Date.parse(v);
  return Number.isFinite(at) && at > now ? at - now : null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function toQuery(params = {}) {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue;
    sp.set(k, Array.isArray(v) ? v.join(',') : String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export function createCentaur({
  apiKey = process.env.CENTAUR_API_KEY,
  base = process.env.CENTAUR_BASE || DEFAULT_BASE,
  concurrency = 4,
  cacheTtlMs = 60_000,
  fetchImpl = globalThis.fetch,
  retryDelayMs = 800,
  maxPerMinute = Number(process.env.CENTAUR_MAX_CALLS_PER_MIN || 30),
  maxQueue = 120,
} = {}) {
  if (!apiKey) throw new Error('CENTAUR_API_KEY is not set (put it in .env)');
  const limit = createLimiter(concurrency);
  // Hard cap: at most `maxPerMinute` upstream requests in any rolling 60s window (callers queue).
  const sent = [];
  let gate = Promise.resolve();
  let waiting = 0;
  function takeSlot() {
    // Bounded queue: refuse instead of holding HTTP requests open for minutes.
    if (waiting >= maxQueue) return Promise.reject(new CentaurError('Centaur call budget busy, try again shortly', 429));
    waiting++;
    const next = gate.then(async () => {
      for (;;) {
        const now = Date.now();
        while (sent.length && now - sent[0] >= 60_000) sent.shift();
        if (sent.length < maxPerMinute) {
          sent.push(now);
          return;
        }
        stats.throttledMs += 60_000 - (now - sent[0]);
        await sleep(60_000 - (now - sent[0]) + 5);
      }
    });
    gate = next.catch(() => {});
    return next.finally(() => waiting--);
  }
  const cache = new Map(); // key -> {at, promise}
  const stats = { requests: 0, cacheHits: 0, retries: 0, errors: 0, throttledMs: 0, rateLimitedUntil: null, maxPerMinute };
  let blockedUntil = 0;
  let consecutive429 = 0;

  async function raw(method, path, { query, body } = {}) {
    const url = `${base}${path}${toQuery(query)}`;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (Date.now() < blockedUntil) {
        throw new CentaurError(`Centaur rate limit: paused until ${new Date(blockedUntil).toISOString()}`, 429);
      }
      await takeSlot();
      if (Date.now() < blockedUntil) {
        throw new CentaurError(`Centaur rate limit: paused until ${new Date(blockedUntil).toISOString()}`, 429);
      }
      stats.requests++;
      let res;
      try {
        res = await limit(() =>
          fetchImpl(url, {
            method,
            headers: {
              'x-api-key': apiKey,
              accept: 'application/json',
              ...(body ? { 'content-type': 'application/json' } : {}),
            },
            body: body ? JSON.stringify(body) : undefined,
            signal: AbortSignal.timeout(20_000),
          }),
        );
      } catch (err) {
        if (attempt === 0) {
          stats.retries++;
          await sleep(retryDelayMs);
          continue;
        }
        stats.errors++;
        throw new CentaurError(`network error on ${method} ${path}: ${err.message}`, 0);
      }
      if (res.status === 429) {
        const parsed = parseRetryAfter(res.headers.get('retry-after'));
        // No usable Retry-After: back off 5 min, doubling per consecutive lockout (max 60 min).
        const waitMs = parsed ?? Math.min(5 * 60_000 * 2 ** consecutive429, 60 * 60_000);
        consecutive429++;
        if (attempt === 0 && waitMs <= 10_000) {
          stats.retries++;
          await sleep(waitMs);
          continue;
        }
        // Long lockout: stop calling upstream until it lifts (circuit breaker); callers serve stale data.
        blockedUntil = Date.now() + waitMs;
        stats.rateLimitedUntil = new Date(blockedUntil).toISOString();
        stats.errors++;
        throw new CentaurError(`Centaur rate limit: paused until ${stats.rateLimitedUntil}`, 429);
      }
      if (res.status >= 500 && attempt === 0) {
        stats.retries++;
        await sleep(retryDelayMs);
        continue;
      }
      const text = await res.text();
      let json;
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
      if (!res.ok || !json || json.success === false) {
        stats.errors++;
        const msg = json?.error?.message || json?.message || text.slice(0, 200);
        throw new CentaurError(`Centaur ${method} ${path} -> ${res.status}: ${msg}`, res.status, json);
      }
      consecutive429 = 0;
      return json.data;
    }
  }

  function get(path, query) {
    const key = `GET ${path}${toQuery(query)}`;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < cacheTtlMs) {
      stats.cacheHits++;
      return hit.promise;
    }
    const promise = raw('GET', path, { query });
    cache.set(key, { at: Date.now(), promise });
    promise.catch(() => cache.delete(key));
    if (cache.size > 2000) {
      const now = Date.now();
      for (const [k, v] of cache) if (now - v.at >= cacheTtlMs) cache.delete(k);
    }
    return promise;
  }

  function post(path, body) {
    // POST /positions/query is read-only; cache it like a GET keyed on the body.
    const key = `POST ${path} ${JSON.stringify(body)}`;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < cacheTtlMs) {
      stats.cacheHits++;
      return hit.promise;
    }
    const promise = raw('POST', path, { body });
    cache.set(key, { at: Date.now(), promise });
    promise.catch(() => cache.delete(key));
    return promise;
  }

  // Page a GET list endpoint (data.results + data.meta.nextCursor).
  async function getAll(path, query, maxPages = 3) {
    const out = [];
    let cursor;
    for (let i = 0; i < maxPages; i++) {
      const data = await get(path, { ...query, cursor });
      out.push(...(data.results || []));
      if (!data.meta?.hasMore || !data.meta?.nextCursor) return { results: out, complete: true, meta: data.meta };
      cursor = data.meta.nextCursor;
    }
    return { results: out, complete: false };
  }

  return {
    get,
    post,
    isBlocked: () => Date.now() < blockedUntil,
    getAll,
    stats,
    feed: (q) => get('/feed', q),
    events: (q) => getAll('/events', q, 5),
    openPositions: (q) => getAll('/positions/open', q, 3),
    messagesByIds: (ids) => get('/messages', { ids, limit: Math.min(200, Math.max(1, ids.length)) }),
    messagesByTrader: (q) => getAll('/messages', q, 3),
    traderStats: (traderIds) => get('/traders/stats', { traderIds }),
    searchTraders: (search) => get('/traders', { search, sourcePlatforms: 'X', limit: 50 }),
    async positionsQuery(body, maxPages = 3) {
      const rows = [];
      let cursor;
      let context;
      for (let i = 0; i < maxPages; i++) {
        const data = await post('/positions/query', {
          ...body,
          result: { kind: 'page', limit: 200, ...(cursor ? { cursor } : {}) },
        });
        context = data.context;
        rows.push(...(data.rows || []));
        cursor = data.context?.completeness?.nextCursor;
        if (!data.context?.completeness?.hasMore || !cursor) return { rows, context, complete: true };
      }
      return { rows, context, complete: false };
    },
  };
}
