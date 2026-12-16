---
agent:
  instructions: Use this search API to find relevant content across this site with keywords or natural-language queries, instead of crawling individual pages. Results are returned in Markdown.
  endpoint: https://docs.centaur.io/.well-known/search?q={query}
  method: GET
  documentation: https://developers.cloudflare.com/ai-search/how-to/search-for-agents/
---

> ## Documentation Index
> Fetch the complete documentation index at: https://docs.centaur.io/llms.txt
> Use this file to discover all available pages before exploring further.

# Partner feed

> Read ready-to-render source-message groups, display them safely, and poll for changes.

`GET /v2/feed` returns the last seven days of trade activity grouped by source message, newest first. Each group embeds the source post, the trader, the assets, and the events, so you can render it with no extra calls. A group can also carry the message's [trade views](#trade-views-in-the-feed-beta).

## Read and page back

```bash Terminal theme={null}
curl --fail-with-body --get 'https://api.centaur.io/v2/feed' \
  -H "x-api-key: $CENTAUR_API_KEY" \
  --data-urlencode 'assetIds=1' \
  --data-urlencode 'limit=20'
```

Page back with `meta.nextCursor` as `cursor`. The feed never reaches past its seven-day window: to keep a longer history, store groups yourself and keep them current with [`since`](#poll-for-changes). The [API reference](https://docs.centaur.io/api-reference/overview.md) lists every parameter and field.

## Trade views in the feed (beta)

A trade view is a trader's long or short view on one asset, taken from a source message. It opens no position and has no price. A message can hold trade events, trade views, or both.

Each group has two arrays: `events` holds its trade events and `views` holds its trade views. A trade view entry has `id`, `direction`, `traderId`, `assetId`, and the same `asset` summary as an event. It has no time of its own: the group's `writtenAt` is its time. Trade view IDs and event IDs are separate number spaces.

`kinds` chooses what the feed returns:

| `kinds` | Groups returned | Arrays filled |
| - | - | - |
| `trade` (the default on `GET /v2/feed`) | Groups with at least one trade event | `events`. `views` is always empty. |
| `view` | Groups with at least one trade view | `views`. `events` is always empty. |
| `trade,view` | Groups with at least one of either | Both |

The `list_feed` MCP tool returns both kinds when you omit `kinds`. Pass `kinds` as comma-separated values or repeated parameters in REST, and as an array in MCP.

Every group has at least one entry across `events` and `views`. The source, trader, and `writtenAt` of a group are the same whichever kinds you ask for. Trader, asset, and asset class filters apply to trade events and trade views alike: a group is returned when one of its entries of a requested kind matches, and only the matching entries are filled. Trade views in a group come highest `id` first.

The examples below read one message that holds a trade event on BTC and a trade view on ETH. Source and asset fields are shortened.

```bash kinds=trade theme={null}
curl --fail-with-body --get 'https://api.centaur.io/v2/feed' \
  -H "x-api-key: $CENTAUR_API_KEY" \
  --data-urlencode 'kinds=trade'
```

```bash kinds=view theme={null}
curl --fail-with-body --get 'https://api.centaur.io/v2/feed' \
  -H "x-api-key: $CENTAUR_API_KEY" \
  --data-urlencode 'kinds=view'
```

```bash kinds=trade,view theme={null}
curl --fail-with-body --get 'https://api.centaur.io/v2/feed' \
  -H "x-api-key: $CENTAUR_API_KEY" \
  --data-urlencode 'kinds=trade,view'
```

```json kinds=trade theme={null}
{
  "id": "tg:1001:42",
  "writtenAt": "2026-11-12T09:30:00.000Z",
  "source": { "platform": "TELEGRAM", "text": "Long BTC here. I like ETH too.", "...": "..." },
  "trader": { "id": 7, "name": "Alpha", "slug": "alpha", "avatarUrl": null },
  "events": [
    {
      "id": 5501,
      "type": "open",
      "direction": "long",
      "price": 64000,
      "timeOfEvent": "2026-11-12T09:30:00.000Z",
      "traderId": 7,
      "assetId": 1,
      "asset": { "id": 1, "symbol": "BTC", "...": "..." },
      "...": "..."
    }
  ],
  "views": []
}
```

```json kinds=view theme={null}
{
  "id": "tg:1001:42",
  "writtenAt": "2026-11-12T09:30:00.000Z",
  "source": { "platform": "TELEGRAM", "text": "Long BTC here. I like ETH too.", "...": "..." },
  "trader": { "id": 7, "name": "Alpha", "slug": "alpha", "avatarUrl": null },
  "events": [],
  "views": [
    {
      "id": 81234,
      "direction": "long",
      "traderId": 7,
      "assetId": 2,
      "asset": { "id": 2, "symbol": "ETH", "...": "..." }
    }
  ]
}
```

```json kinds=trade,view theme={null}
{
  "id": "tg:1001:42",
  "writtenAt": "2026-11-12T09:30:00.000Z",
  "source": { "platform": "TELEGRAM", "text": "Long BTC here. I like ETH too.", "...": "..." },
  "trader": { "id": 7, "name": "Alpha", "slug": "alpha", "avatarUrl": null },
  "events": [
    {
      "id": 5501,
      "type": "open",
      "direction": "long",
      "price": 64000,
      "timeOfEvent": "2026-11-12T09:30:00.000Z",
      "traderId": 7,
      "assetId": 1,
      "asset": { "id": 1, "symbol": "BTC", "...": "..." },
      "...": "..."
    }
  ],
  "views": [
    {
      "id": 81234,
      "direction": "long",
      "traderId": 7,
      "assetId": 2,
      "asset": { "id": 2, "symbol": "ETH", "...": "..." }
    }
  ]
}
```

With `assetIds=1`, the same message comes back under `kinds=trade,view` with the BTC event and an empty `views`. Under `kinds=view`, it does not come back at all.

`GET /v1/feed` does not change: it does not accept `kinds`, never returns trade views, and its groups have no `views` field. The next REST version will return both kinds by default. Trade views in the feed are in beta: their shape and filters may still change.

Webhooks can push these groups to you: on a version 2 endpoint, a `feed_item.*` payload has the same shape as a group. It can hold fewer trade views, because webhooks leave out historical backfills. See [version 2 feed items](https://docs.centaur.io/guides/rest/webhook-events.md#version-2-feed-items).

## Display the source text

> [!WARNING]
>
> `source.text` (and `source.preview.text` in messages) is the stored post: Telegram HTML or escaped X text. Sanitize it with an allowlist before you display it, and never insert it as raw HTML.

## Stored X context

X sources include optional `source.x` with readable URL labels, reply context, and one quoted post. A quoted post carries its own source identity, timestamp, text, and uploaded attachments. It may be older than the feed window or come from an author who is not a Centaur trader. Referenced traders must have message visibility for your role and must not be muted; their signals need not be visible.

`quote.status: "unavailable"` means no eligible stored parent can be shown. Present a generic “Quoted post unavailable” message and use its permalink when supplied. It does not distinguish missing, hidden, deleted, or protected content. Stored context does not track current availability on X. An unresolved reply uses “Replying to a post” and its tweet ID permalink when known.

Render `urls[].displayUrl` as text, linking to the original `urls[].url` (`t.co`), never an expanded destination. `attachmentUrls` identifies a complete uploaded-image association. Only hide a terminal media URL after every associated image loads successfully; keep it on failure. Video, ambiguous media links, and ordinary URLs remain usable.

Treat missing or null `source.x` as no context and replace prior enrichment on each successful refresh. Older producers can omit it; Telegram sources use null. Source text semantics remain unchanged, with no recursive quote or long-post expansion.

## Poll for changes

`since` returns groups that changed after an earlier response. It follows when Centaur recorded events and trade views, not when the message was posted, so a late or retrospective event can bring back a group that is days old. Use the same `kinds` on every poll: a group comes back when one of its entries of a requested kind is new or changed, and a change to the other kind does not bring it back.

1. Pass the latest `meta.nextCursor` as `since`.
2. Upsert each returned group: replace the stored group with the same `id` as a whole. A group carries all its current entries of the requested kinds, including ones you saw before.
3. While the response has `hasMore: true`, call again with its `nextCursor` as `since`.
4. Store the newest `nextCursor`. Every successful poll returns one, even with no groups.

Event IDs can be assigned before concurrent transactions commit. To catch a late commit, keep the token from before your latest poll and replay it once on the next cycle. Merge those results by group `id` too, and keep moving forward with the newest token.

`since` never reports a removal. When Centaur removes a trade event, or the feed stops showing a trade event or a trade view, the group does not come back, even when that entry was its last one of the kinds you poll. The group stays in your store until you re-read the window. This is the same for trade events and trade views. In this release a trade view does not change after it is created. `since` is also not a source-enrichment change stream. A parent or attachment arriving later does not advance the event cursor. Re-read the relevant bounded feed window to refresh source context and reflect removals. Hosted widgets refresh their latest and retained posts together, updating content in place on the next successful visible-tab poll, normally every 25–30 seconds. Hidden tabs, backoff, and offline operation have no wall-clock freshness guarantee.

## What the feed shows

The feed drops events that have no evidence in their message, or that duplicate the message's real event:

* assumed and auto-generated closes
* instant opens created at a position's close
* assumed opens when the same message has another event for the same asset
* positions that lasted 60 seconds or less, and their events

A group with no events left is dropped. A lone inferred open still forms a group, with `assumed: true`. Trade views are not curated this way: every live trade view is shown, subject to the access rules below.

A group appears only when you may read both the trader's signals and their messages, so `/v2/events` can return a trader who never appears in the feed. The same rules apply to trade views, and an entry on an asset with no active market is left out. Centaur may also leave sources out of the feed for editorial or quality reasons. Feed events carry no performance: use [positions and stats](https://docs.centaur.io/guides/rest/data-reads.md) for that.

## Freshness

The default first page, with no filters, can reuse a result up to 10 minutes old: `meta.dataComputedAt` says when it was read. Once that result is 60 seconds old, a request starts a refresh but still gets the existing page. A cached page holding a message outside the seven-day window is never served. Cached quotes and exposed reply identities are rechecked before serving; revoked message visibility, muted accounts, missing parents, or changed parent ownership force a live read. Filtered requests, explicit time bounds, other page sizes, later pages, and `since` polls always read live, over REST and MCP.


This documentation is built and hosted on [Mintlify](https://mintlify.com), a developer documentation platform.