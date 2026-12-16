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

# API reference

> Base URL, authentication, versions, and machine-readable specs for the Centaur REST API.

The REST API is read-only, except for managing webhook endpoints. Send your API key in the `x-api-key` header to the v2 base URL:

```sh theme={null}
curl --fail-with-body 'https://api.centaur.io/v2/events?limit=10' \
  -H "x-api-key: $CENTAUR_API_KEY"
```

[Get access](https://docs.centaur.io/guides/overview/authentication.md) explains keys and scopes. The endpoint pages in this tab are generated from the OpenAPI spec.

## Conventions

* [Requests and responses](https://docs.centaur.io/api-reference/conventions/query-semantics.md): envelopes, identifiers, filters, pagination, time ranges, and ordering.
* [Errors and limits](https://docs.centaur.io/api-reference/conventions/errors.md): statuses, request limits, rate limits, and the MCP quota.

## Versions

Use v2 for new integrations. It has every read, including the trader directory and the separate trader activity collection. v1 stays available at `https://api.centaur.io/v1` for existing clients, with no retirement date. Switch versions with the selector at the top of this tab. To move trader reads to v2, see [Trader directory migration](https://docs.centaur.io/guides/rest/trader-directory-migration.md).

## Specs and tools

| Resource | v2 | v1 |
| - | - | - |
| OpenAPI | `https://api.centaur.io/v2/openapi.json` | `https://api.centaur.io/v1/openapi.json`, also served at `/openapi.json` |
| Swagger UI | `https://api.centaur.io/v2/docs` | `https://api.centaur.io/v1/docs` |

* MCP server: `https://mcp.centaur.io/mcp`. See [Connect an AI agent](https://docs.centaur.io/guides/mcp-agents/client-setup.md).
* For agents: `https://api.centaur.io/llms.txt` and the [Centaur skill](https://github.com/centaur-io/centaur-partners-skill).
* Health check: `GET /healthz`.


This documentation is built and hosted on [Mintlify](https://mintlify.com), a developer documentation platform.