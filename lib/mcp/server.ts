/**
 * Builds one MCP server instance for one authenticated request.
 *
 * Who calls this: app/api/mcp/route.ts, once per HTTP request (stateless Streamable HTTP: no session is kept between
 * requests, which suits Vercel serverless functions).
 * Why per request: the tenant (ctx.accountId) and the token's scopes are baked into the tool handlers, so a handler can
 * never see another account's id. Only the tools the token's scopes allow are listed.
 * SDK: @modelcontextprotocol/sdk 1.x, McpServer.registerTool + WebStandardStreamableHTTPServerTransport.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { MCP_TOOLS, runTool, type ToolCtx } from "./tools.ts"
import { hasScope } from "./tokens.ts"
import type { QueryFn } from "./token-store.ts"

export const MCP_SERVER_NAME = "celra"
export const MCP_SERVER_VERSION = "1.0.0"

export function buildMcpServer(ctx: ToolCtx, q: QueryFn): McpServer {
  const server = new McpServer(
    { name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION },
    {
      instructions:
        "Celra is an Instagram DM automation account. These tools read automations, contacts, leads, conversations and " +
        "analytics of ONE account, and (with the write scope) switch automations, create comment automations and tag " +
        "contacts. There is no tool to send a direct message. Money is reported in integer paise (INR); divide by 100 for rupees.",
    },
  )
  for (const def of MCP_TOOLS) {
    if (!hasScope(ctx.scopes, def.scope)) continue
    const handler = async (args: unknown) => {
      const r = await runTool(def.name, ctx, args, q)
      return r.ok
        ? { content: [{ type: "text" as const, text: JSON.stringify(r.data) }] }
        : { content: [{ type: "text" as const, text: r.error }], isError: true }
    }
    server.registerTool(
      def.name,
      {
        title: def.title,
        description: def.description,
        inputSchema: def.shape,
        annotations: { readOnlyHint: def.scope === "read", destructiveHint: false, openWorldHint: false },
      },
      handler as any,
    )
  }
  return server
}
