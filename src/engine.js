// Background precompute + on-demand lookups.
//
// Upstream budget matters: Centaur rate-limits per API key (we hit a ~44 min lockout when fetching per trader).
// So data is kept in one store and refreshed with *batched* calls (many traderIds per request) and
// incremental polling. Steady state is ~5 calls per 3-minute cycle plus a full resync every 30 minutes.

import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { dirname } from 'node:path';
import { buildPost, finalizePost, missingMessageIds, hydrateMessageUrls, specsFromGroups, recordFromStats } from './notes.js';
import { isCall, fmtDuration } from './verdict.js';
import { parseStatusUrl, statusIdOf, findTraderByHandle } from './urls.js';

const MIN = 60_000;
const DAY = 86_400_000;
const EVENT_TYPES = 'open,increase,close,decrease';

export function computeBoard(posts, now = Date.now()) {
  const since = now - 7 * DAY;
  const byTrader = new Map();
  let calls = 0, backed = 0, talk = 0, shill = 0, exitedBefore = 0, trimmed = 0;
  for (const p of posts) {
    if (p.platform !== 'X' || Date.parse(p.writtenAt) < since) continue;
    for (const n of p.notes) {
      if (!isCall(n)) continue;
      calls++;
      if (n.backedByPosition) backed++;
      if (n.talkOnly) talk++;
      if (n.verdict.code === 'shill_exit') shill++;
      if (n.verdict.code === 'exited_before') exitedBefore++;
      if (n.verdict.code === 'trimmed_after') trimmed++;
      const id = p.author.traderId;
      const row = byTrader.get(id) || { traderId: id, name: p.author.name, handle: p.author.handle, avatarUrl: p.author.avatarUrl, profileUrl: p.author.profileUrl, record: p.record, calls: 0, backed: 0, talkOnly: 0, exits: 0, fastestExit: null };
      row.calls++;
      if (n.backedByPosition) row.backed++;
      if (n.talkOnly) row.talkOnly++;
      if (n.verdict.code === 'shill_exit' || n.verdict.code === 'exited_before') row.exits++;
      if (n.verdict.code === 'shill_exit' && n.exitAfterPost && (!row.fastestExit || n.exitAfterPost.minutes < row.fastestExit.minutes)) {
        row.fastestExit = { minutes: n.exitAfterPost.minutes, label: fmtDuration(n.exitAfterPost.minutes), asset: n.asset, postUrl: p.url };
      }
      byTrader.set(id, row);
    }
  }
  const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);
  const traders = [...byTrader.values()]
    .filter((r) => r.calls >= 2)
    .map((r) => ({ ...r, backedPct: pct(r.backed, r.calls), talkOnlyPct: pct(r.talkOnly, r.calls) }))
    .sort((a, b) => b.calls - a.calls || (a.backedPct ?? 0) - (b.backedPct ?? 0));
  const backedPct = pct(backed, calls);
  return {
    headline: {
      calls,
      backed,
      talkOnly: talk,
      shillExits: shill,
      exitedBefore,
      trimmedAfter: trimmed,
      backedPct,
      notBackedPct: backedPct == null ? null : Math.round((100 - backedPct) * 10) / 10,
      talkOnlyPct: pct(talk, calls),
      text: calls ? `${Math.round(100 - backedPct)}% of ${calls.toLocaleString('en-US')} calls on X this week had no matching Centaur position on record` : null,
      howMatched: 'Matched on trader + asset + direction: an open position now or at post time, or an open within ±24h of the post.',
      windowStart: new Date(since).toISOString(),
    },
    traders,
  };
}

const EXIT_CODES = new Set(['exited_before', 'shill_exit']);
const fastestExit = (p) => Math.min(...p.notes.filter((n) => n.verdict.code === 'shill_exit' && n.exitAfterPost).map((n) => n.exitAfterPost.minutes), Infinity);
const newest = (a, b) => Date.parse(b.writtenAt) - Date.parse(a.writtenAt);

/** Contradictions first: exited-before-posting, fastest full exit, then talk-only, then trims, then backed. */
export function selectFeed(posts, size = 40) {
  const x = posts.filter((p) => p.platform === 'X');
  const per = Math.ceil(size / 2);
  const exited = x.filter((p) => EXIT_CODES.has(p.verdict.code)).sort((a, b) =>
    (a.verdict.code === 'exited_before' ? 0 : 1) - (b.verdict.code === 'exited_before' ? 0 : 1) || fastestExit(a) - fastestExit(b) || newest(a, b));
  const talk = x.filter((p) => p.verdict.code === 'talk_only').sort(newest);
  const trimmed = x.filter((p) => p.verdict.code === 'trimmed_after').sort(newest);
  const backed = x.filter((p) => p.verdict.code === 'backed' || p.verdict.code === 'exit_posted').sort(newest);
  return [...exited.slice(0, per), ...talk.slice(0, per), ...trimmed.slice(0, Math.ceil(per / 2)), ...backed.slice(0, per)];
}

/** Most damning, one of each: exited-before-posting, fastest shill → exit, talk-only from the biggest account.
 *  Top-level posts only (no replies), one per trader. Empty slots are filled from the same ranking. */
export function pickDamning(posts, n = 3) {
  const reach = (p) => p.author.audienceCount || 0;
  const pool = posts.filter((p) => p.platform === 'X' && !p.isReply);
  const exitedBefore = pool.filter((p) => p.verdict.code === 'exited_before').sort((a, b) => reach(b) - reach(a) || newest(a, b));
  const shill = pool.filter((p) => p.verdict.code === 'shill_exit').sort((a, b) => fastestExit(a) - fastestExit(b) || reach(b) - reach(a));
  const talk = pool.filter((p) => p.verdict.code === 'talk_only').sort((a, b) => reach(b) - reach(a) || newest(a, b));
  const out = [];
  const seen = new Set();
  const take = (list) => {
    for (const p of list) {
      if (seen.has(p.author.traderId) || out.includes(p)) continue;
      seen.add(p.author.traderId);
      out.push(p);
      return true;
    }
    return false;
  };
  take(exitedBefore);
  take(shill);
  take(talk);
  for (const list of [exitedBefore, shill, talk]) while (out.length < n && take(list));
  return out.slice(0, n);
}

const chunk = (arr, n) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));

export function createEngine(api, opts = {}) {
  const FEED_SIZE = opts.feedSize ?? 40;
  const FULL_SYNC_MS = opts.fullSyncMs ?? 30 * MIN;
  const HOT_TTL = opts.hotTtlMs ?? 2.8 * MIN;
  const COLD_TTL = opts.coldTtlMs ?? 30 * MIN;
  const HISTORY_TTL = opts.historyTtlMs ?? 15 * MIN;
  const SNAPSHOT = opts.snapshotPath ?? null;
  const log = opts.log ?? ((...a) => console.log(new Date().toISOString(), ...a));

  const state = {
    feed: null, // {posts, computedAt}
    board: null,
    allPosts: [],
    lastRefresh: null,
    lastError: null,
    refreshing: null,
    phase: 'idle',
    stale: false,
  };
  const store = {
    groups: new Map(),
    feedFullAt: 0,
    events: new Map(),
    eventsFullAt: 0,
    eventsPolledAt: 0,
    eventsTraders: new Set(),
    open: new Map(),
    openAt: new Map(),
    stats: new Map(),
    statsAt: new Map(),
    history: new Map(), // traderId -> {rows, assetIds:[], at}
  };
  const urlByMessageId = new Map();
  const noteCache = new Map();
  const notTracked = new Map();
  const lookupTimes = []; // on-demand lookup budget

  // ---------- upstream sync ----------

  async function syncFeed(now) {
    const full = !store.groups.size || now - store.feedFullAt > FULL_SYNC_MS;
    const seen = new Set(store.groups.keys());
    const fresh = new Map();
    let cursor;
    for (let i = 0; i < (full ? 30 : 5); i++) {
      const d = await api.feed({ kinds: 'trade,view', limit: 100, cursor });
      const rows = d.results || [];
      let known = 0;
      for (const g of rows) {
        if (g.source?.platform !== 'X') continue;
        fresh.set(g.id, g);
        if (seen.has(g.id)) known++;
      }
      if (!d.meta?.hasMore || !d.meta?.nextCursor) break;
      if (!full && known > 0) break; // incremental: stop once we reach posts we already have
      cursor = d.meta.nextCursor;
    }
    if (full) {
      store.groups = fresh;
      store.feedFullAt = now;
    } else {
      for (const [id, g] of fresh) store.groups.set(id, g);
    }
    for (const [id, g] of store.groups) {
      if (now - Date.parse(g.writtenAt) > 7 * DAY) store.groups.delete(id);
      else if (g.source?.url) urlByMessageId.set(id, g.source.url);
    }
    return full;
  }

  async function syncEvents(traderIds, now) {
    const full = now - store.eventsFullAt > FULL_SYNC_MS;
    const missing = traderIds.filter((id) => !store.eventsTraders.has(id));
    const windowStart = new Date(now - 8 * DAY).toISOString();
    const truncated = new Set();
    const pull = async (ids, startTime, maxPages) => {
      const out = [];
      for (const part of chunk(ids, 150)) {
        const r = await api.getAll('/events', { traderIds: part, types: EVENT_TYPES, startTime, limit: 200 }, maxPages);
        out.push(...r.results);
        // Newest-first paging: a truncated pull is missing the oldest events, so never treat it as complete.
        if (!r.complete) for (const id of part) truncated.add(id);
      }
      return out;
    };
    if (full) {
      const rows = await pull(traderIds, windowStart, 40);
      store.events = new Map(rows.map((e) => [e.id, e]));
      store.eventsTraders = new Set(traderIds.filter((id) => !truncated.has(id)));
      store.eventsFullAt = now;
    } else {
      if (missing.length) for (const e of await pull(missing, windowStart, 20)) store.events.set(e.id, e);
      const since = new Date((store.eventsPolledAt || now) - 10 * MIN).toISOString();
      const known = traderIds.filter((id) => store.eventsTraders.has(id));
      if (known.length) for (const e of await pull(known, since, 5)) store.events.set(e.id, e);
      if (truncated.size) store.eventsFullAt = 0; // force a full resync next cycle
      for (const id of missing) if (!truncated.has(id)) store.eventsTraders.add(id);
    }
    store.eventsPolledAt = now;
    if (truncated.size) log(`events truncated for ${truncated.size} traders; their notes show "Not enough data"`);
    const cutoff = now - 9 * DAY;
    for (const [id, e] of store.events) if (Date.parse(e.timeOfEvent) < cutoff) store.events.delete(id);
  }

  async function syncOpen(traderIds, assetsOf, now) {
    // Chunks of 40 traders, filtered to the assets they posted about, so pages stay few and complete.
    for (const part of chunk(traderIds, 40)) {
      const assets = [...new Set(part.flatMap((id) => [...assetsOf(id)]))];
      const r = await api.getAll('/positions/open', { traderIds: part, assetIds: assets.length && assets.length <= 200 ? assets : undefined, limit: 200 }, 10);
      if (!r.complete) {
        // Never guess "not held" from a truncated list: leave these traders unknown (→ "Not enough data").
        log(`positions/open truncated for ${part.length} traders; marking unknown`);
        for (const id of part) (store.open.delete(id), store.openAt.delete(id));
        continue;
      }
      const by = new Map(part.map((id) => [id, []]));
      for (const p of r.results) by.get(p.traderId)?.push(p);
      for (const [id, rows] of by) {
        store.open.set(id, rows);
        store.openAt.set(id, now);
      }
    }
  }

  async function syncStats(traderIds, now) {
    for (const part of chunk(traderIds, 25)) {
      const d = await api.traderStats(part);
      for (const id of part) store.statsAt.set(id, now);
      for (const r of d.results || []) store.stats.set(r.traderId, r);
    }
  }

  async function syncHistory(specs, now) {
    // specs: Map traderId -> Set(assetIds). One batched query for all of them.
    const ids = [...specs.keys()];
    if (!ids.length) return;
    const assets = [...new Set(ids.flatMap((id) => [...specs.get(id)]))];
    for (const part of chunk(assets, 200)) {
      const r = await api.positionsQuery({ cohort: { traderIds: ids }, positions: { state: 'any', assetIds: part, openedAt: { gte: new Date(now - 90 * DAY).toISOString(), lt: new Date(now + 60_000).toISOString() } }, include: ['opening_sources'] }, 10);
      if (!r.complete) {
        log(`positions/query truncated for ${ids.length} traders; skipping 90-day history`);
        for (const id of ids) store.history.delete(id);
        return;
      }
      const by = new Map(ids.map((id) => [id, []]));
      for (const row of r.rows) by.get(row.traderId)?.push(row);
      for (const [id, rows] of by) {
        const prev = store.history.get(id);
        const merged = prev && prev.at === now ? prev.rows.concat(rows) : rows;
        store.history.set(id, { rows: merged, assetIds: [...specs.get(id)], at: now });
      }
    }
  }

  function bundleFor(traderId, withHistory) {
    const h = withHistory ? store.history.get(traderId) : null;
    return {
      ok: store.open.has(traderId) && store.eventsTraders.has(traderId),
      openNow: store.open.get(traderId) || [],
      history: h ? h.rows : null,
      events: eventsByTrader.get(traderId) || [],
      stats: store.stats.get(traderId) || null,
    };
  }
  let eventsByTrader = new Map();
  function indexEvents() {
    eventsByTrader = new Map();
    for (const e of store.events.values()) {
      if (!eventsByTrader.has(e.traderId)) eventsByTrader.set(e.traderId, []);
      eventsByTrader.get(e.traderId).push(e);
    }
  }

  function computeAll(now = Date.now()) {
    indexEvents();
    const groups = [...store.groups.values()].sort((a, b) => Date.parse(b.writtenAt) - Date.parse(a.writtenAt));
    const bundles = new Map();
    for (const id of new Set(groups.map((g) => g.trader?.id))) bundles.set(id, bundleFor(id, true));
    return groups.map((g) => buildPost(g, bundles, now));
  }

  function assetsByTrader(posts) {
    const m = new Map();
    for (const p of posts) for (const n of p.notes) if (n.assetId != null) {
      if (!m.has(p.author.traderId)) m.set(p.author.traderId, new Set());
      m.get(p.author.traderId).add(n.assetId);
    }
    return m;
  }

  async function publish(now = Date.now()) {
    const all = computeAll(now);
    const selected = selectFeed(all, FEED_SIZE);
    const damning = pickDamning(all, 3);
    const show = [...new Map([...selected, ...damning].map((p) => [p.id, p])).values()];
    const missing = missingMessageIds(show, urlByMessageId);
    if (missing.length && !api.isBlocked()) await hydrateMessageUrls(api, missing, urlByMessageId).catch(() => {});
    const fin = new Map(show.map((p) => [p.id, finalizePost(p, urlByMessageId)]));
    const iso = new Date(now).toISOString();
    state.allPosts = all.map((p) => fin.get(p.id) || p);
    state.feed = { posts: selected.map((p) => fin.get(p.id)), computedAt: iso };
    state.board = {
      ...computeBoard(state.allPosts, now),
      damning: damning.map((p) => fin.get(p.id)),
      postsScanned: all.length,
      tradersScanned: new Set(all.map((p) => p.author.traderId)).size,
      computedAt: iso,
    };
  }

  async function refreshOnce() {
    const t0 = Date.now();
    const req0 = api.stats.requests;
    state.phase = 'feed';
    const fullFeed = await syncFeed(t0);

    const groups = [...store.groups.values()].sort((a, b) => Date.parse(b.writtenAt) - Date.parse(a.writtenAt));
    const specs = specsFromGroups(groups);
    const traderIds = [...specs.keys()];
    // "Hot" = traders on screen: newest posts + whatever the last publish selected.
    const hot = new Set([...groups.slice(0, FEED_SIZE).map((g) => g.trader?.id), ...(state.feed?.posts || []).map((p) => p.author.traderId)]);

    state.phase = 'events';
    await syncEvents(traderIds, t0);

    state.phase = 'positions';
    const needOpen = traderIds.filter((id) => t0 - (store.openAt.get(id) || 0) > (hot.has(id) ? HOT_TTL : COLD_TTL));
    const assetsOf = (id) => specs.get(id).assetIds;
    await syncOpen(needOpen.filter((id) => hot.has(id)), assetsOf, t0);
    await syncOpen(needOpen.filter((id) => !hot.has(id)), assetsOf, t0);

    state.phase = 'stats';
    await syncStats(traderIds.filter((id) => t0 - (store.statsAt.get(id) || 0) > COLD_TTL), t0);

    // 90-day history only for posts that will be shown (one batched query, 15 min TTL).
    state.phase = 'history';
    const prelim = computeAll(t0);
    const shown = [...selectFeed(prelim, FEED_SIZE), ...pickDamning(prelim, 3)];
    const histSpecs = new Map();
    for (const [id, assets] of assetsByTrader(shown)) {
      const h = store.history.get(id);
      const fresh = h && t0 - h.at <= HISTORY_TTL;
      if (!fresh || ![...assets].every((a) => h.assetIds.includes(a))) histSpecs.set(id, new Set([...assets, ...(fresh ? h.assetIds : [])]));
    }
    await syncHistory(histSpecs, t0);

    state.phase = 'compute';
    await publish(Date.now());
    state.lastRefresh = new Date().toISOString();
    state.lastError = null;
    state.stale = false;
    state.phase = 'idle';
    for (const id of [...store.open.keys()]) if (!specs.has(id)) (store.open.delete(id), store.openAt.delete(id));
    for (const id of [...store.history.keys()]) if (t0 - store.history.get(id).at > 4 * HISTORY_TTL) store.history.delete(id);
    log(`refresh ok (${fullFeed ? 'full' : 'incremental'}): ${state.allPosts.length} posts, ${traderIds.length} traders, ${api.stats.requests - req0} upstream calls, ${Date.now() - t0}ms · ${state.board.headline.text}`);
    await saveSnapshot();
  }

  function refresh() {
    if (!state.refreshing) {
      if (api.isBlocked()) {
        state.lastError = { message: `Centaur rate limit, paused until ${api.stats.rateLimitedUntil}`, at: new Date().toISOString() };
        state.stale = !!state.feed;
        return Promise.resolve();
      }
      state.refreshing = refreshOnce()
        .catch(async (err) => {
          state.lastError = { message: err.message, at: new Date().toISOString() };
          state.phase = 'error';
          state.stale = !!state.feed;
          log('refresh failed:', err.message);
          // Publish whatever we have so the site keeps working on partial data.
          if (store.groups.size && store.open.size) await publish().catch(() => {});
        })
        .finally(() => {
          state.refreshing = null;
        });
    }
    return state.refreshing;
  }

  async function waitForFeed(timeoutMs = 45_000) {
    if (state.feed) return state.feed;
    const p = refresh();
    await Promise.race([p, new Promise((r) => setTimeout(r, timeoutMs))]);
    return state.feed;
  }

  // ---------- snapshot (survives restarts without re-spending the API budget) ----------

  async function saveSnapshot() {
    if (!SNAPSHOT) return;
    try {
      await mkdir(dirname(SNAPSHOT), { recursive: true });
      const data = {
        version: 1,
        savedAt: Date.now(),
        lastRefresh: state.lastRefresh,
        store: {
          groups: [...store.groups.values()],
          feedFullAt: store.feedFullAt,
          events: [...store.events.values()],
          eventsFullAt: store.eventsFullAt,
          eventsPolledAt: store.eventsPolledAt,
          eventsTraders: [...store.eventsTraders],
          open: [...store.open.entries()],
          openAt: [...store.openAt.entries()],
          stats: [...store.stats.entries()],
          statsAt: [...store.statsAt.entries()],
          history: [...store.history.entries()],
        },
        urls: [...urlByMessageId.entries()],
      };
      await writeFile(`${SNAPSHOT}.tmp`, JSON.stringify(data));
      await rename(`${SNAPSHOT}.tmp`, SNAPSHOT);
    } catch (err) {
      log('snapshot save failed:', err.message);
    }
  }

  async function loadSnapshot(maxAgeMs = 6 * 3_600_000) {
    if (!SNAPSHOT) return false;
    try {
      const data = JSON.parse(await readFile(SNAPSHOT, 'utf8'));
      if (data.version !== 1 || Date.now() - data.savedAt > maxAgeMs) return false;
      const s = data.store;
      store.groups = new Map(s.groups.map((g) => [g.id, g]));
      store.feedFullAt = s.feedFullAt;
      store.events = new Map(s.events.map((e) => [e.id, e]));
      store.eventsFullAt = s.eventsFullAt;
      store.eventsPolledAt = s.eventsPolledAt;
      store.eventsTraders = new Set(s.eventsTraders);
      store.open = new Map(s.open);
      store.openAt = new Map(s.openAt);
      store.stats = new Map(s.stats);
      store.statsAt = new Map(s.statsAt);
      store.history = new Map(s.history);
      for (const [k, v] of data.urls) urlByMessageId.set(k, v);
      await publish(Date.now());
      state.lastRefresh = data.lastRefresh;
      state.stale = true;
      log(`snapshot loaded (${Math.round((Date.now() - data.savedAt) / 60000)} min old): ${state.allPosts.length} posts`);
      return true;
    } catch {
      return false;
    }
  }

  // ---------- /api/note ----------

  async function assetsById(ids) {
    const m = new Map();
    if (!ids.length) return m;
    try {
      const d = await api.get('/assets', { assetIds: ids.slice(0, 200), limit: Math.min(200, ids.length) });
      for (const a of d.results || []) m.set(a.id, { id: a.id, name: a.name, symbol: a.symbol, slug: a.slug, logoUrl: a.logoUrl });
    } catch {
      /* symbols fall back to null */
    }
    return m;
  }

  // On-demand lookups for posts outside the precomputed window. Budget per lookup: views 1, events 1-2,
  // positions/open 1, positions/query 1, assets 1, stats 0-1, messages 0-1 (plus the trader search/scan).
  async function lookupBundle(trader, sinceMs, assetIds) {
    const startTime = new Date(sinceMs - 24 * 60 * MIN).toISOString();
    const [evs, open, hist, statsD] = await Promise.all([
      api.getAll('/events', { traderIds: trader.id, types: 'open,increase,close,decrease', startTime, limit: 200 }, 2),
      api.getAll('/positions/open', { traderIds: trader.id, limit: 200 }, 2),
      assetIds.length
        ? api.positionsQuery({ cohort: { traderIds: [trader.id] }, positions: { state: 'any', assetIds: assetIds.slice(0, 200), openedAt: { gte: new Date(Date.now() - 90 * DAY).toISOString(), lt: new Date(Date.now() + 60_000).toISOString() } }, include: ['opening_sources'] }, 2).then((r) => (r.complete ? r : null)).catch(() => null)
        : null,
      store.stats.has(trader.id) ? null : api.traderStats([trader.id]).catch(() => null),
    ]);
    return {
      ok: evs.complete !== false && open.complete !== false,
      events: evs.results,
      openNow: open.results,
      history: hist ? hist.rows : null,
      stats: store.stats.get(trader.id) || statsD?.results?.[0] || null,
    };
  }

  function groupShell(id, writtenAt, src, trader) {
    return {
      id,
      writtenAt,
      source: { platform: 'X', url: src?.preview?.url || null, text: src?.preview?.text || null, identity: src?.identity || trader.source || null, x: src?.preview?.isReply ? { replyTo: {} } : null },
      trader: { id: trader.id, name: trader.name, slug: trader.slug, avatarUrl: trader.avatarUrl },
      views: [],
      events: [],
    };
  }

  async function finishPosts(groups, bundle) {
    const bundles = new Map([[groups[0].trader.id, bundle]]);
    const raw = groups.map((g) => buildPost(g, bundles));
    const missing = missingMessageIds(raw, urlByMessageId);
    if (missing.length) await hydrateMessageUrls(api, missing, urlByMessageId);
    return raw.map((p) => finalizePost(p, urlByMessageId));
  }

  async function postForMessage(msg, trader) {
    const at = Date.parse(msg.source.preview.writtenAt);
    const iso = (ms) => new Date(ms).toISOString();
    const views = await api.getAll('/views', { traderIds: trader.id, startTime: iso(at - 2 * MIN), endTime: iso(at + 2 * MIN), limit: 200 }, 1);
    const v = views.results.filter((r) => r.messageId === msg.id);
    const bundle = await lookupBundle(trader, at, [...new Set(v.map((r) => r.assetId))]);
    const e = bundle.events.filter((r) => r.messageId === msg.id && !r.autoGenerated);
    const assets = await assetsById([...new Set([...v, ...e].map((r) => r.assetId))]);
    const g = groupShell(msg.id, msg.source.preview.writtenAt, msg.source, trader);
    g.views = v.map((r) => ({ ...r, asset: assets.get(r.assetId) || null }));
    g.events = e.map((r) => ({ ...r, asset: assets.get(r.assetId) || null }));
    return (await finishPosts([g], bundle))[0];
  }

  async function traderLevel(trader) {
    const views = ((await api.get('/views', { traderIds: trader.id, limit: 3 }).catch(() => null))?.results || []).slice(0, 3);
    const since = views.length ? Math.min(...views.map((v) => Date.parse(v.writtenAt))) : Date.now();
    const bundle = await lookupBundle(trader, since, []);
    const assets = await assetsById([...new Set([...bundle.openNow.map((p) => p.assetId), ...views.map((v) => v.assetId)])]);
    let latestViews = [];
    if (views.length) {
      const msgs = await api.messagesByIds([...new Set(views.map((v) => v.messageId))]).catch(() => ({ results: [] }));
      const byId = new Map((msgs.results || []).map((m) => [m.id, m]));
      const groups = [];
      for (const v of views) {
        let g = groups.find((x) => x.id === v.messageId);
        if (!g) groups.push((g = groupShell(v.messageId, v.writtenAt, byId.get(v.messageId)?.source, trader)));
        g.views.push({ ...v, asset: assets.get(v.assetId) || null });
      }
      latestViews = await finishPosts(groups, bundle);
    }
    return {
      record: recordFromStats(bundle.stats),
      openPositions: bundle.openNow.map((p) => ({
        positionId: p.id,
        asset: assets.get(p.assetId)?.symbol || null,
        assetName: assets.get(p.assetId)?.name || null,
        direction: p.direction,
        openAt: p.openAt,
        openPrice: p.openPrice,
        currentPrice: p.currentPrice,
        currentReturnPercentage: p.currentReturnPercentage,
      })),
      latestViews,
    };
  }

  // Scan the trader's recent X messages page by page; stop as soon as the status id matches (max 3 pages).
  async function findMessage(traderId, statusId) {
    let cursor;
    for (let i = 0; i < 3; i++) {
      const d = await api.get('/messages', { traderIds: traderId, sourcePlatforms: 'X', limit: 100, cursor });
      const hit = (d.results || []).find((m) => statusIdOf(m.source?.preview?.url) === statusId);
      if (hit) return hit;
      if (!d.meta?.hasMore || !d.meta?.nextCursor) return null;
      cursor = d.meta.nextCursor;
    }
    return null;
  }

  function traderSummary(t) {
    return { traderId: t.id, name: t.name, handle: t.source?.handle || null, displayName: t.source?.displayName || null, avatarUrl: t.avatarUrl || t.source?.avatarUrl || null, profileUrl: t.source?.profileUrl || null, audienceCount: t.source?.audienceCount ?? null };
  }

  function remember(key, value) {
    noteCache.set(key, { at: Date.now(), value });
    if (noteCache.size > 5000) noteCache.delete(noteCache.keys().next().value);
    return value;
  }

  function lookupAllowed() {
    const now = Date.now();
    while (lookupTimes.length && now - lookupTimes[0] > 10 * MIN) lookupTimes.shift();
    if (lookupTimes.length >= (opts.maxLookupsPer10Min ?? 15)) return false;
    lookupTimes.push(now);
    return true;
  }

  async function noteForUrl(input, { lite = false } = {}) {
    const parsed = parseStatusUrl(input);
    if (!parsed) return { status: 400, body: { error: 'bad_url', message: 'Expected an X post URL like https://x.com/<handle>/status/<id>' } };
    // Cache on handle + status id: a lookup via someone else's handle must not poison the real post.
    const key = `${(parsed.handle || '').toLowerCase()}:${parsed.statusId}`;
    const hit = noteCache.get(key);
    if (hit && Date.now() - hit.at < 5 * MIN) return hit.value;

    // 1. Already in the precomputed 7-day window? (no upstream calls, except evidence links for older posts)
    const cached = (state.feed?.posts || []).find((p) => p.statusId === parsed.statusId) || state.allPosts.find((p) => p.statusId === parsed.statusId);
    if (cached) {
      let post = cached;
      if (post.notes.some((n) => '_messageIds' in n)) {
        // lite never calls upstream: evidence links it doesn't already know stay unlinked.
        const missing = missingMessageIds([post], urlByMessageId);
        if (!lite && missing.length && !api.isBlocked() && lookupAllowed()) await hydrateMessageUrls(api, missing, urlByMessageId);
        post = finalizePost(post, urlByMessageId);
      }
      const value = { status: 200, body: { tracked: true, via: 'precomputed', stale: state.stale, post } };
      return lite ? value : remember(key, value);
    }

    // lite (used by the browser extension on every tweet): answer only from the precomputed window, no upstream calls.
    if (lite) return { status: 404, body: { error: 'not_in_window', message: 'Post is not in the precomputed 7-day window.' } };
    if (!parsed.handle) return { status: 400, body: { error: 'need_handle', message: 'Use the full x.com/<handle>/status/<id> URL' } };
    const h = parsed.handle.toLowerCase();
    const neg = notTracked.get(h);
    if (neg && Date.now() - neg < 30 * MIN) return { status: 404, body: { error: 'not_tracked', handle: parsed.handle } };
    // Handles that appear in the 7-day window are known-tracked; anything else costs a directory search.
    if (api.isBlocked()) return { status: 503, body: { error: 'upstream_paused', message: `Centaur rate limit reached; lookups resume at ${api.stats.rateLimitedUntil}` } };
    if (!lookupAllowed()) return { status: 429, body: { error: 'busy', message: 'Too many new lookups right now; try again in a few minutes.' } };

    // 2. Find the trader (from the window if we've seen them, else the directory).
    let trader = null;
    for (const g of store.groups.values()) {
      if (g.source?.identity?.handle?.toLowerCase() === h) {
        trader = { id: g.trader.id, name: g.trader.name, slug: g.trader.slug, avatarUrl: g.trader.avatarUrl, source: g.source.identity };
        break;
      }
    }
    if (!trader) trader = findTraderByHandle((await api.searchTraders(parsed.handle)).results, parsed.handle);
    if (!trader) {
      notTracked.set(h, Date.now());
      return { status: 404, body: { error: 'not_tracked', handle: parsed.handle } };
    }

    // 3. Find the post in their recent messages (up to 3 pages x 100, stops on match).
    const msg = await findMessage(trader.id, parsed.statusId);
    if (msg) {
      urlByMessageId.set(msg.id, msg.source.preview.url);
      const post = await postForMessage(msg, trader);
      if (post.notes.length) return remember(key, { status: 200, body: { tracked: true, via: 'messages', post } });
      return remember(key, { status: 200, body: { tracked: false, reason: 'no_call_in_post', post, trader: traderSummary(trader), ...(await traderLevel(trader)) } });
    }
    return remember(key, { status: 200, body: { tracked: false, reason: 'post_not_found', trader: traderSummary(trader), ...(await traderLevel(trader)) } });
  }

  function isPrecomputed(input) {
    const p = parseStatusUrl(input);
    return !!p && state.allPosts.some((x) => x.statusId === p.statusId);
  }

  return { state, store, refresh, waitForFeed, noteForUrl, loadSnapshot, isPrecomputed };
}
