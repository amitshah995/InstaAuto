# Celra MCP server

Celra runs a remote [Model Context Protocol](https://modelcontextprotocol.io) server so people can connect Claude,
ChatGPT or any MCP client to their Celra account and ask questions like "which Reel brought the most leads this week?".

- Endpoint: `POST https://<your-domain>/api/mcp` (Streamable HTTP, stateless, JSON responses)
- Code: `app/api/mcp/route.ts`, `lib/mcp/*` (tokens, token store, tools, server)
- SDK: `@modelcontextprotocol/sdk` ^1.32.3 (`McpServer.registerTool` + `WebStandardStreamableHTTPServerTransport`)
- Migration: `migrations/60-api-tokens.sql` (table `api_tokens`)
- UI: Settings > API & MCP (`app/dashboard/settings/api/page.tsx`)

## Authentication

Personal access tokens (PATs), created in Settings > API & MCP.

- Format `celra_pat_<43 base64url chars>` (32 random bytes). Shown once; only the SHA-256 hash and a short display
  prefix are stored. Lookup is by hash, then the hash is compared again with `crypto.timingSafeEqual`.
- Sent as `Authorization: Bearer celra_pat_...`. Session cookies are not accepted on `/api/mcp`, and a PAT cannot
  create more PATs (the token routes require a signed browser session).
- Scopes: `read`, or `read` + `write`. A token belongs to the workspace being viewed when it was made
  (`account_id`) and records its creator (`created_by`). If the creator is a teammate and is removed from the team,
  their tokens stop working at once. With agency roles (migration 61) a token can never do more than its creator's role
  allows: viewers' tokens are read-only, and people with the agent (inbox only) role cannot use tokens.
- Revoke at any time from the same page. The owner (and admins) can revoke any token of the account; others only their own.
- Rate limit: 60 requests per minute per token, counted atomically in Postgres (works across serverless instances).
  Over the limit the server answers HTTP 429 with `Retry-After: 60`.

## Tools

| Tool | Scope | What it does |
| --- | --- | --- |
| `list_automations` | read | Automations with trigger, keywords, media id, on/off |
| `get_automation_stats` | read | Matches, DMs sent, failures (and attributed revenue) for one automation over N days |
| `toggle_automation` | write | Switch one automation on/off (audited) |
| `create_comment_automation` | write | Keyword comment rule for one post/Reel or all posts. Starts **off** unless `active: true` |
| `list_contacts` | read | Paged contacts, filter by tag or lead status |
| `get_contact` | read | One contact: consented email/phone, tags, notes, custom fields, lead status |
| `tag_contact` | write | Add/remove tags |
| `list_leads` | read | Leads (AI Sales Agent / flows), newest first |
| `list_recent_conversations` | read | Recent DM threads with the last message (clipped to 280 chars) |
| `get_analytics_summary` | read | Totals for a date range (max 366 days), including revenue in paise |

Deliberately missing: there is no tool that sends a DM. Instagram only lets a business reply to people who messaged
or commented first, and an assistant should not start conversations. No tool returns Instagram access tokens,
webhook secrets, connector keys, or phone numbers given without consent (`contacts.unverified_phone`).

Every SQL statement takes the workspace id from the verified token as `$1` and filters on it; tool input can never
change the tenant (`tests/mcp-tools.test.ts` checks this for every tool with a fake query function).

## Connecting a client

### Claude Code

```bash
claude mcp add --transport http celra https://<your-domain>/api/mcp \
  --header "Authorization: Bearer celra_pat_..."
```

### Claude Desktop (via the `mcp-remote` bridge, needs Node.js)

```json
{
  "mcpServers": {
    "celra": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://<your-domain>/api/mcp", "--header", "Authorization:${CELRA_TOKEN}"],
      "env": { "CELRA_TOKEN": "Bearer celra_pat_..." }
    }
  }
}
```

### Any client that supports remote HTTP servers with headers

```json
{
  "mcpServers": {
    "celra": {
      "type": "http",
      "url": "https://<your-domain>/api/mcp",
      "headers": { "Authorization": "Bearer celra_pat_..." }
    }
  }
}
```

Web chat apps that add a connector by URL only usually expect an OAuth sign-in. Celra does not offer OAuth yet, so
use a client where a header can be set (above). Adding OAuth 2.1 (the MCP authorization spec) is the follow-up.

## Testing by hand

```bash
curl -s https://<your-domain>/api/mcp \
  -H "Authorization: Bearer $CELRA_TOKEN" \
  -H "Content-Type: application/json" -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

## Operational notes

- No new environment variables. Run migration 60 before enabling the page; until then the routes answer
  "not set up yet".
- The token and the Authorization header are never logged. Tool errors are logged without input data.
- Audit: token creation/revocation and automation toggles/creation via MCP are written to `audit_events`
  (migration 61).
