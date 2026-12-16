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

# Webhooks

> Receive signed HTTPS notifications when trades, trade views, feed items, or positioning views change.

Centaur sends each change as one signed JSON `POST` to your HTTPS endpoint, with the same IDs and shapes as the REST reads.

| Family | Event types | Mirrors | One event per |
| - | - | - | - |
| Trade events | `trade_event.*` | `GET /v2/events` | trade event |
| Trade views (beta), version 2 only | `trade_view.*` | `GET /v2/views` | trade view |
| Theses, version 2 only | `thesis.*` | [`GET /v2/theses`](https://docs.centaur.io/guides/rest/theses) | thesis |
| Feed items | `feed_item.*` | [`GET /v2/feed`](https://docs.centaur.io/guides/rest/feed) | source message |
| Positioning | `positioning.*.updated` | [Position Intelligence](https://docs.centaur.io/guides/rest/signal-intelligence.md) | view |

[Webhook payloads](https://docs.centaur.io/guides/rest/webhook-events.md) shows each type. Trade, trade view, and feed events cover only traders whose signals and messages are both public and who are not excluded from the feed for editorial reasons.

## Register an endpoint

You need an active [partner account](https://docs.centaur.io/guides/overview/authentication.md#get-a-partner-account). Register endpoints under **Settings > Webhooks** in the Centaur app, or with an API key that has the [`webhooks.manage` scope](https://docs.centaur.io/guides/overview/authentication#scopes):

```bash Terminal theme={null}
curl --fail-with-body 'https://api.centaur.io/v2/webhooks' \
  -H "x-api-key: $CENTAUR_API_KEY" \
  --json '{
    "url": "https://example.com/centaur-webhooks",
    "eventTypes": ["feed_item.created", "feed_item.updated", "feed_item.deleted"],
    "filters": { "assetClasses": ["crypto"] }
  }'
```

Store the `secret` from the response. It is shown only once. The [API reference](https://docs.centaur.io/api-reference/overview.md) lists every field and the URL rules.

## Payload schema versions

Every endpoint has a payload schema version, `payloadSchemaVersion` on the endpoint. Each delivery carries it as `schemaVersion`.

* **Version 1** is the original contract. It sends trade events, feed items, and positioning updates. Its `feed_item.*` payloads list `current`, `added`, and `removed` trade events. It does not change.
* **Version 2** adds trade views (beta). It adds the `trade_view.created` event and the `filters.kinds` filter. Its `feed_item.*` payloads have the shape of a `GET /v2/feed` group, with `events` and `views`, but leave out trade views that Centaur added as historical backfill. Trade event and positioning payloads are the same as in version 1.

[Webhook payloads](https://docs.centaur.io/guides/rest/webhook-events.md) shows both versions.

`POST /v2/webhooks` and **Settings > Webhooks** create version 2 endpoints. `POST /v1/webhooks` creates version 1 endpoints. Endpoints that existed before version 2 stay on version 1 until you upgrade them.

### Upgrade an endpoint

Before you upgrade, make your receiver accept version 2 feed items. Then upgrade the endpoint under **Settings > Webhooks**, or with the API:

```bash Terminal theme={null}
curl --fail-with-body "https://api.centaur.io/v2/webhooks/$ENDPOINT_ID/upgrade" \
  -H "x-api-key: $CENTAUR_API_KEY" \
  --json '{ "payloadSchemaVersion": 2 }'
```

The endpoint keeps its URL, secret, event types, and filters. New deliveries carry `schemaVersion: 2`, and you can then subscribe to `trade_view.*` and `thesis.*` and set `filters.kinds`. Feed item deliveries that were queued before the upgrade, their retries, and replays of them keep their version 1 payload and `schemaVersion: 1`, so branch on `schemaVersion`.

An upgrade is one-way. Asking for version 1 again returns `409 INVALID_ENDPOINT_STATE`. Setting a `trade_view.*` event type or `filters.kinds` on a version 1 endpoint with `PATCH /v2/webhooks/{id}` returns the same error.

REST v1 shows version 1 endpoints only. `GET /v1/webhooks` leaves version 2 endpoints out, and `/v1/webhooks/{id}` routes return `404` for them. They still count toward the limit of five endpoints.

### Choose events and filters

Filters narrow trade, trade view, and feed events. Thesis events match `assetIds` and `assetClasses` only: a thesis has many backers, so `traderIds` and `sourceIdentityIds` do not apply to it. Positioning events ignore filters. Every filter you set must match, with `assetIds` and `assetClasses` on the same asset. A feed item matches through its current or removed entries. Filter changes apply to events detected afterward.

On a version 2 endpoint, `filters.kinds` chooses what feed item events carry: `["trade"]` for trade events, `["view"]` for trade views, or both when you omit it. It does not affect `trade_event.*` or `trade_view.*` events. See [version 2 feed items](https://docs.centaur.io/guides/rest/webhook-events.md#version-2-feed-items).

## Verify signatures

Verify every delivery on the raw body, before parsing. Deliveries have no fixed IP addresses.

The `Centaur-Signature` header holds a timestamp `t` and one or more `v1` signatures:

```text Header theme={null}
Centaur-Signature: t=1759658400,v1=9d900da8b33831c814b94d20ac9baa0f1b532b0dbf7ebfb33b72b250a203c95a
```

1. Reject the delivery when `t` is more than 300 seconds from your clock.
2. For each secret you accept, compute the lowercase hex HMAC-SHA256 of `<t>.<raw body>`, keyed by the whole secret string, `whsec_` included.
3. Accept when any result equals any `v1`, compared in constant time.

```js Node.js theme={null}
import { createHmac, timingSafeEqual } from 'node:crypto'

const TOLERANCE_SECONDS = 5 * 60

export function verifyCentaurSignature({ header, rawBody, secrets, now = Date.now() }) {
  let timestamp
  const signatures = []

  for (const entry of header.split(',')) {
    const [key, value = ''] = entry.trim().split('=')
    if (key === 't') timestamp = Number(value)
    if (key === 'v1') signatures.push(Buffer.from(value, 'hex'))
  }

  if (!Number.isInteger(timestamp)) return false
  if (Math.abs(now / 1000 - timestamp) > TOLERANCE_SECONDS) return false

  return secrets.some((secret) => {
    const expected = createHmac('sha256', secret)
      .update(`${timestamp}.`)
      .update(rawBody)
      .digest()

    return signatures.some(
      (signature) => signature.length === expected.length && timingSafeEqual(signature, expected),
    )
  })
}
```

```python Python theme={null}
import hashlib
import hmac
import time

TOLERANCE_SECONDS = 5 * 60


def verify_centaur_signature(
    header: str,
    raw_body: bytes,
    secrets: list[str],
    now: float | None = None,
) -> bool:
    timestamp = None
    signatures = []
    for entry in header.split(","):
        key, _, value = entry.strip().partition("=")
        if key == "t" and value.isdecimal():
            timestamp = int(value)
        elif key == "v1":
            signatures.append(value.encode())

    if timestamp is None:
        return False
    if now is None:
        now = time.time()
    if abs(now - timestamp) > TOLERANCE_SECONDS:
        return False

    signed_payload = f"{timestamp}.".encode() + raw_body
    for secret in secrets:
        expected = hmac.new(secret.encode(), signed_payload, hashlib.sha256).hexdigest().encode()
        if any(hmac.compare_digest(expected, signature) for signature in signatures):
            return True
    return False
```

Pass the exact bytes received, for example from `express.raw()` or Flask's `request.get_data()`.

After you rotate the secret, deliveries carry a `v1` for both the old and the new secret for 24 hours. Accept both while you deploy.

### Test vectors

Set `now` to `1759658400` (`1759658400000` in Node.js). Both samples then accept the header below with either secret, and reject it if one body byte changes.

| Input | Value |
| - | - |
| Previous secret | `whsec_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8` |
| New secret | `whsec_ICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj8` |
| Raw body | `{"id":"01a0e77a-0a10-79f4-94ae-460be7c2ff7f","type":"trade_event.created"}` |
| Signature, previous secret | `9ddbc989941745c3b41bf8003a840bed37c2a755e9a9af58f14eef7b6140e11e` |
| Signature, new secret | `9d900da8b33831c814b94d20ac9baa0f1b532b0dbf7ebfb33b72b250a203c95a` |

```text Header theme={null}
t=1759658400,v1=9d900da8b33831c814b94d20ac9baa0f1b532b0dbf7ebfb33b72b250a203c95a,v1=9ddbc989941745c3b41bf8003a840bed37c2a755e9a9af58f14eef7b6140e11e
```

```bash Terminal theme={null}
printf '%s' '1759658400.{"id":"01a0e77a-0a10-79f4-94ae-460be7c2ff7f","type":"trade_event.created"}' \
  | openssl dgst -sha256 -hmac 'whsec_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8'
```

## Send a test delivery

`POST /v2/webhooks/{id}/test` queues the `trade_event.created` example to that endpoint, whatever its event types and filters, with `test: true` in the signed body and the endpoint's `schemaVersion`. Real events never carry `test`. The response gives the test's `eventId`, `deliveryId` and `status`, which is `HELD` while the endpoint is paused or disabled.

## Receive deliveries

* Answer 2xx within 10 seconds, including DNS and connection, then process. Redirects are not followed.
* Deduplicate on the event `id`. Delivery is at least once.
* Do not assume order. Deliveries run in parallel and retry later. For feed items, `current` (version 1) or `events` and `views` (version 2) are the message's state after the change.
* Ignore unknown fields. Payloads can gain fields without a `schemaVersion` change.

A non-2xx status, timeout, or network error fails an attempt. Centaur retries after about 1, 5, 15, 30, and 60 minutes (±20%), with the same `id` and `sequence` and a new signature timestamp `t`. After six failed attempts the delivery is dead.

Answer `410 Gone` to make Centaur disable the endpoint. Centaur also disables an endpoint after at least 50 failed attempts in a row with no success for about two hours (`sustained_failure`). Enabling or resuming it restarts the clock. An endpoint whose host starts resolving to a private address is disabled at once (`unsafe_url`). A disabled endpoint holds new deliveries for seven days: after you fix it, re-enable it and replay the range you need. Replay also resends dead deliveries.

The [API reference](https://docs.centaur.io/api-reference/overview.md) documents every endpoint route:

* `GET` and `POST /v2/webhooks`: list and register endpoints.
* `GET`, `PATCH` and `DELETE /v2/webhooks/{id}`: read, update and delete one.
* `POST /v2/webhooks/{id}/upgrade`: move an endpoint to payload schema version 2.
* `POST /v2/webhooks/{id}/pause`, `/resume`, `/disable`, `/enable`, `/rotate-secret`, `/test` and `/replay`.
* `GET /v2/webhooks/{id}/deliveries` and `/deliveries/{deliveryId}`: list deliveries and read one.

## Limitations

* Trade and feed changes are detected every 30 seconds. Positioning views recalculate at most every 1 to 15 minutes, depending on the view.
* An endpoint receives only changes detected after it was created, so it can get an update or deletion for an item it never saw created.
* Webhooks deliver positions of 60 seconds or less, which REST reads hide.
* Source edits, source deletions, and trader visibility changes send no events. Reconcile with REST reads.
* An asset filter matches a feed item on the trade events and trade views it carries and the trade events it lost, not on a trade view it lost. An asset-filtered endpoint that takes trade views only therefore gets no `feed_item.deleted` when the feed stops showing the item's only trade view.
* Trade view backfills send no events. A trade view is created once and does not change or get deleted in this release. When the feed stops showing one (muted or hidden trader, delisted asset, source moved to another trader), no `trade_view` event is sent and the next `feed_item` event for that message no longer carries it. Reconcile with `GET /v2/views`. See [changes that send nothing](https://docs.centaur.io/guides/rest/webhook-events.md#changes-that-send-nothing).
* Feed item events ignore the feed's seven-day window, but cover only messages posted in the last 30 days. A correction to an older message sends its `trade_event` changes but no `feed_item` event for that message. The same correction can still send `feed_item.updated` for newer messages.
* Trade prices can be null, and a later price sends no follow-up. A provisional price that becomes final sends [`trade_event.price_finalized`](https://docs.centaur.io/guides/rest/webhook-events#trade-events) only within seven days of its `trade_event.created`. Partial price failures can change Early Opportunities membership: check `coverage` and `missingPriceGroups`.
* A history correction deletes the trader's later events and recreates them, often unchanged, with new event and position IDs.
* Corrections arrive in bursts: `origin: replacement` pairs, sometimes `origin: new`, and `feed_item.updated`. `maxInFlight` (1 to 50, default 5, set on the endpoint) caps how many reach you at once. `origin` is not an old-to-new ID map.
* Subscribe to feed items only if you want fewer correction events.


This documentation is built and hosted on [Mintlify](https://mintlify.com), a developer documentation platform.