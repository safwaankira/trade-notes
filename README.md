# Trade Notes — Community Notes for trading calls

**Under every trading call on X, a note from the trader's real position data: did they actually hold what they're posting about?**

**Live: https://trade-notes.fly.dev** · Code: https://github.com/safwaankira/trade-notes · Data: [Centaur API v2](https://docs.centaur.io) (live) · MIT

Demo: https://x.com/safwaan_uddin/status/2133263840674730350 (38 s video, live data)

| Desktop | Mobile |
|---|---|
| ![Trade Notes on desktop](docs/screenshot-desktop.png) | ![Trade Notes on mobile](docs/screenshot-mobile.png) |

Share card (1200×675, the same image "Save note as image" exports; open any note as `/?url=<x.com link>&card=1`): [`docs/screenshot-export.png`](docs/screenshot-export.png) · Extension on a simulated X timeline: [`docs/screenshot-extension.png`](docs/screenshot-extension.png)

Screenshots are taken from the live site (desktop 1440px wide, mobile 390px) and are point-in-time; the extension shot uses a local fixture of an X status page.

## The headline number

> **53% of 1,854 calls on X this week had no matching Centaur position on record.**
> Matched on trader + asset + direction: an open position now or at post time, or an open within ±24h of the post.

As of 2026-12-16 18:42 UTC (the live site recomputes every few minutes, so its numbers move; the snapshot is in [`docs/sample-board.json`](docs/sample-board.json)), across 207 traders: 867 calls (46.8%) were backed, 978 (52.8%) were talk with no trade, 46 were full exits within 72h of posting, 10 were partial trims after posting, and 9 came right after an exit. The page's Open Graph description carries the current number.

How it's computed:

1. Every X post in Centaur's 7-day feed (`GET /feed?kinds=trade,view`) is split into **calls**, one per (trader, asset, direction) in its `views` and its `open`/`increase` events.
2. A call is **backed** when the trader had a matching position on the same asset in the same direction: open now (`/positions/open`), open when they posted (`/positions/query`, or later events on that position), or opened/added within ±24h of the post (`/events`).
3. Excluded from the count: posts that only announce an exit ("closed ETH"), calls with missing data, and replies that would otherwise be red (see below).
4. A call that exited before posting is never counted as backed, even if an open falls inside the ±24h window.
5. Headline = 100% − backed calls ÷ calls.

## What you see

One page that mirrors an X timeline:

- **Top:** the live headline number and how it's matched; the 3 most damning live notes (one exited-before-posting, the fastest shill → exit, and talk-only from the biggest account; top-level posts only, one per trader); and a box to paste any X post URL, with 3 one-click sample links from the live feed (one per verdict type).
- **Timeline, contradictions first:** real posts (avatar, name, handle, time, text, link to the original). Directly under each post sits a **Trade Note · from Centaur position data** with a colored verdict, one plain sentence, at most two stats and links to the evidence posts. Filters: Contradictions first / Exited / Talk only / Trimmed / Backed.
- **Contradictions board:** every trader with 2+ calls in 7 days, showing % backed, % talk-only, fastest shill → exit and 30D win rate.
- **Sharing:** every note has **Save note as image** (a 1200×675 PNG of the post plus its note, ready to quote-post) and **Copy note** (plain text plus a link back).
- **Chrome extension:** the same note on x.com itself, as a collapsed pill under tracked traders' tweets.

## Verdict rules

Deterministic, in [`src/verdict.js`](src/verdict.js), unit-tested on fixtures built from live Centaur rows. The first rule that fits wins:

| Verdict | Color | Rule |
|---|---|---|
| **Shill → exit in Nh** | red | A **full close** of a same-direction position, within 72h **after** the post. The position must have been open at post time (or opened by the post itself) |
| **Exited before posting** | red | A **full close** of a same-direction position in the 24h **before** the post, and no position held at post time |
| **Trimmed Nh after posting** | amber | A partial `decrease` within 72h after the post, with no full close in that window. A trim, not an exit; Centaur events carry no size, so no % is shown |
| **Backed — holding since <date>, <+x%>** | green | Open position now (entry, current return), or held at post time, or opened within ±24h |
| **Exit posted** | green | The post itself announces the exit, so there's nothing to judge |
| **Talk, no trade — no position on <ASSET>** | amber | A view with no matching position at post time or now, and no open within ±24h |
| **Not enough data** | grey | Asset unresolved or a lookup failed or was truncated |

**Replies are never red.** Replies are conversation ("BTC not bottomed yet so no entry for me just yet"), not top-level calls. A reply that would get a red verdict is shown as **Not enough data — reply, not a top-level call** and left out of the headline.

**Direction always matters.** Every rule compares the *position's* direction with the post's. Closing a long and then posting bearish is consistent, not a contradiction. On live data, an event's `direction` matched its position's direction in 366 of 366 checks, and the code prefers the position's direction from `/positions/open` or `/positions/query` when available.

A post with several calls shows its worst verdict. The other calls are listed inside the note. `autoGenerated` closes (Centaur expiring stale positions) never count as exits, though they do prove a position existed at post time.

## How it uses Centaur

| Feature | Endpoint(s) |
|---|---|
| Posts and the calls in them | `GET /feed?kinds=trade,view&limit=100` (7-day window; full scan every 30 min, first page every 3 min) |
| "Holding since … +x%", entry price | `GET /positions/open?traderIds=<≤40 ids>&assetIds=<their assets>` (batched) |
| Held at post time, 90-day count on the asset | `POST /positions/query` with `cohort.traderIds`, `positions.state:"any"`, `positions.assetIds`, `include:["opening_sources"]` (one batched call for the posts on screen) |
| Shill → exit, exited before, opened within ±24h | `GET /events?traderIds=<≤150 ids>&types=open,increase,close,decrease&startTime` (full 8-day pull every 30 min, incremental every 3 min) |
| Evidence links to opening/exit posts | `GET /messages?ids=` → `source.preview.url` |
| 30D win rate, median return, counts | `GET /traders/stats?traderIds=<≤25 ids>` |
| Paste a URL: find the trader | Handles already in the window resolve locally; otherwise `GET /traders?search=<handle>&sourcePlatforms=X` with an exact, case-insensitive handle match |
| Paste a URL: find the post | `GET /messages?traderIds&sourcePlatforms=X&limit=100` (up to 3 pages, stops on match), then `GET /views` around `writtenAt`, `GET /events`, `GET /positions/open`, `POST /positions/query`, `GET /assets?assetIds` |
| Post not in Centaur: show the trader's calls | `GET /views?traderIds&limit=3`, `/positions/open`, `/events`, `/traders/stats` |

## Rate-limit design

Centaur limits each API key. During development, a version that fetched data per trader (~650 calls per refresh) hit a **429 with `retry-after: 2654`** (a 44-minute lockout). The current design:

- **Batched sync.** Positions, events and stats are fetched for many traders per request. A cold start takes 44 calls (measured live); a 3-minute refresh takes 3–6. Full resyncs run every 30 minutes.
- **Hard cap in code.** At most `CENTAUR_MAX_CALLS_PER_MIN` (default **30**) upstream requests in any rolling minute; extra calls queue. At most 4 run in parallel, GETs are cached for 60s, and failures retry once on 429/5xx.
- **Circuit breaker.** A 429 with a long `retry-after` stops all upstream calls until it lifts. The site keeps serving the last snapshot and shows "Live refresh is paused … showing data as of HH:MM".
- **Disk snapshot.** The data store is saved to `data/snapshot.json` (on Fly, a volume at `/data`) after each refresh and loaded on boot, so restarts are instant and cost no quota.
- **Cache-first lookups.** `/api/note` answers from the precomputed window first, with no calls. A lookup outside it costs about 6–10 calls and is cached for 5 minutes (keyed on handle + status id). These lookups are capped at 15 per 10 minutes overall and 6 per 10 minutes per client IP, with a 25s timeout. The upstream queue is bounded and refuses requests rather than piling them up. The extension uses `lite=1`, which never calls upstream, and full lookups don't send CORS headers.
- **A missing `Retry-After`** triggers a 5-minute backoff that doubles on repeated 429s (max 60 min). HTTP-date values are parsed too.

## Setup in 10 minutes

Needs Node 20.19+ or 22.9+ (for `--env-file-if-exists`). There are no runtime dependencies.

```bash
git clone https://github.com/safwaankira/trade-notes && cd trade-notes
cp .env.example .env         # paste your key from https://app.centaur.io/settings/api-keys
npm i                        # nothing to install, harmless
npm start                    # http://localhost:8080
```

The first start takes about a minute or two to pull the 7-day feed and positions under the 30 calls/min cap. After that, refreshes run every 3 minutes and restarts load the snapshot instantly.

```bash
npm test                                      # verdict rules, URL parsing, handle matching, client cap/breaker, engine budget, extension checks
node scripts/smoke.js http://localhost:8080   # hit every endpoint of the running server
```

### API

Every response is JSON and includes `"source": "Centaur API v2 (live)"`, `computedAt`, and `stale`/`lastRefresh`/`rateLimitedUntil`. CORS (`*`) is open on `/api/feed`, `/api/board`, `/api/health` and `/api/note?lite=1`. Full `/api/note` lookups spend upstream budget, so they send no CORS header: they work same-origin (the site) and from the extension's service worker.

| Route | Returns |
|---|---|
| `GET /api/feed` | Up to 70 recent X posts from the last 7 days (the cap in `selectFeed`), contradictions first: 20 exited (exited-before first, then fastest shill → exit), 20 talk-only, 10 trimmed, 20 backed. Each has `verdict`, `notes[]` (evidence + links) and `record` |
| `GET /api/note?url=<x.com status URL>` | `{tracked:true, post}`; `{tracked:false, trader, record, openPositions, latestViews}` if the post isn't in Centaur; `404 {error:"not_tracked"}` for handles Centaur doesn't follow. `&lite=1` answers only from the precomputed window |
| `GET /api/board` | `headline`, `damning[]` (top 3 notes), and per-trader rows: calls, % backed, % talk-only, fastest shill → exit |
| `GET /api/health` | `{ok, upstream:"centaur", lastRefresh, posts, stale, rateLimitedUntil, upstreamCalls}` |

### Deploy (Fly.io)

Deployed at https://trade-notes.fly.dev: app `trade-notes`, region `sin` (Fly no longer offers `bom`), one shared-cpu-1x / 256 MB machine (about $2/month), always on, health check on `/api/health`. The snapshot lives on a 1 GB volume mounted at `/data`, so restarts and deploys serve data instantly.

```bash
fly apps create trade-notes
fly volumes create tn_data -r sin -s 1 -y
fly secrets set CENTAUR_API_KEY=... --stage
fly deploy --ha=false
```

The API key stays on the server and is never sent to the browser or the extension.

## Chrome extension

The extension adds a collapsed pill like `Trade Note: TALK ONLY` under tweets from traders Centaur tracks. Click it to expand the full note.

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose the `extension/` folder.
3. Optional: in **Details → Extension options**, set your server (for example `http://localhost:8080`). Chrome asks for access to that host.

The only permission is host access to the server (`https://trade-notes.fly.dev/*`, plus optional hosts you approve). There is no `storage` permission: the server URL lives in the extension's own IndexedDB. Notes are cached per status id, a MutationObserver follows infinite scroll, and only tracked posts get a pill. After editing `public/note.*`, run `npm run sync-ext`.

## Honest limits

- **7-day window.** That's Centaur's feed window. Pasted URLs older than that still work through `/messages` (~90 days). The extension shows notes only for posts in the 7-day window.
- **Views don't link to positions.** Centaur gives a view no `positionId`, so matching is trader + asset + direction. A bullish post isn't backed by a short.
- **"No position" means none on record.** Centaur builds positions from what traders post. "Talk, no trade" means they never posted a trade on that asset, not proof they hold nothing privately.
- **Replies are judged conservatively.** A reply never gets a red verdict, so some real exits made in replies aren't flagged.
- **Exit prices** come from the `close`/`decrease` event (positions have no exit price). Some prices are `provisional`. Opens marked `assumed` were inferred by Centaur.
- **The 90-day per-asset count** is fetched only for posts on screen. Other posts derive "held at post time" from events alone.
- **Truncated data isn't guessed.** If a batched positions page is truncated, those traders become "Not enough data" rather than "talk only".
- **Untrusted text.** `source.text` is decoded from X entities and always rendered with `textContent`.
- **No LLMs anywhere.** Every note comes from the rules above.

## Project layout

```
src/centaur.js   API client: 60s cache, 4 in flight, ≤30 calls/min cap, retry once, 429 circuit breaker
src/verdict.js   verdict rules (pure)
src/notes.js     feed group → calls → notes + evidence lines
src/engine.js    batched sync, contradictions-first selection, board, URL lookups, snapshot
src/server.js    node:http server + static files
public/          single-page app (note.js / note.css are shared with the extension)
extension/       Chrome MV3 extension
test/            node --test suites + fixtures from live Centaur rows
docs/            sample /api/feed and /api/board responses, screenshots
```

## License

MIT — see [LICENSE](LICENSE).
