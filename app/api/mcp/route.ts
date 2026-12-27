/**
 * Celra remote MCP server: POST /api/mcp (Streamable HTTP, stateless, JSON responses).
 *
 * Who calls this: MCP clients (Claude custom connectors, ChatGPT connectors, Claude Code, any MCP client) with
 * `Authorization: Bearer celra_pat_...`, a personal access token made in Settings > API & MCP.
 * Why stateless: every request is authenticated and handled on its own, so it works on Vercel serverless with no
 * shared memory. GET (server-sent stream) and DELETE (session end) are answered by the SDK transport (405 in stateless).
 * Order of checks: token shape -> token lookup (hash, constant-time compare, revoked/expired, still on the team) ->
 * per-token rate limit (Postgres, 60/min) -> tools scoped to the token's workspace and scopes.
 * Never logs the Authorization header or the token.
 */
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js"
import { rawQuery } from "@/lib/supabase-server"
import { parseBearer } from "@/lib/mcp/tokens"
import { authenticateToken, consumeRateLimit, RATE_LIMIT_PER_MINUTE } from "@/lib/mcp/token-store"
import { buildMcpServer } from "@/lib/mcp/server"
import type { ToolCtx } from "@/lib/mcp/tools"
import { recordAuditEvent, type AuditAction } from "@/lib/roles/audit-events"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

function jsonRpcError(status: number, message: string, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify({ jsonrpc: "2.0", error: { code: -32001, message }, id: null }), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  })
}

const UNAUTHORIZED = () =>
  jsonRpcError(401, "Missing or invalid Celra access token. Create one in Settings > API & MCP.", {
    "WWW-Authenticate": 'Bearer realm="celra", error="invalid_token"',
  })

async function handle(request: Request): Promise<Response> {
  const token = parseBearer(request.headers.get("authorization"))
  if (!token) return UNAUTHORIZED()

  let ctx: ToolCtx
  try {
    const auth = await authenticateToken(rawQuery, token)
    if (!auth) return UNAUTHORIZED()
    const rate = await consumeRateLimit(rawQuery, auth.tokenId)
    if (!rate.allowed) {
      return jsonRpcError(429, `Rate limit reached (${RATE_LIMIT_PER_MINUTE} requests per minute per token). Try again in a minute.`, { "Retry-After": "60" })
    }
    ctx = {
      accountId: auth.accountId,
      scopes: auth.scopes,
      actorId: auth.createdBy,
      audit: (action, target, meta) =>
        recordAuditEvent(rawQuery, { accountId: auth.accountId, actorId: auth.createdBy, action: action as AuditAction, target, meta: { ...meta, via: "mcp" } }),
    }
  } catch (e) {
    const msg = (e as Error)?.message || ""
    console.error("[mcp] auth failed:", msg.slice(0, 200))
    if (/api_tokens/.test(msg)) return jsonRpcError(503, "The MCP server is not set up yet (run migration 60).")
    return jsonRpcError(500, "Server error. Please try again.")
  }

  const server = buildMcpServer(ctx, rawQuery)
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
  try {
    await server.connect(transport)
    return await transport.handleRequest(request)
  } catch (e) {
    console.error("[mcp] request failed:", ((e as Error)?.message || "").slice(0, 200))
    return jsonRpcError(500, "Server error. Please try again.")
  } finally {
    // JSON-response mode has finished writing by the time handleRequest resolves, so closing here is safe.
    server.close().catch(() => undefined)
  }
}

export const POST = handle
export const GET = handle
export const DELETE = handle
