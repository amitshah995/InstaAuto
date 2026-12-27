// End-to-end over the real SDK transport (no network, fake query fn): initialize, tools/list honours scopes, tools/call is tenant-scoped.
import test from "node:test"
import assert from "node:assert/strict"
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js"
import { buildMcpServer } from "../lib/mcp/server.ts"

async function rpc(scopes: ("read" | "write")[], body: unknown, q: any) {
  const server = buildMcpServer({ accountId: "42", scopes, actorId: "42" }, q)
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
  await server.connect(transport)
  const res = await transport.handleRequest(
    new Request("http://localhost/api/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" },
      body: JSON.stringify(body),
    }),
  )
  const json = await res.json()
  await server.close()
  return { status: res.status, json }
}

test("tools/list shows only tools the scopes allow", async () => {
  const q = async () => []
  const ro = await rpc(["read"], { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }, q)
  assert.equal(ro.status, 200)
  const names = ro.json.result.tools.map((t: any) => t.name)
  assert.ok(names.includes("list_automations"))
  assert.ok(!names.includes("toggle_automation"))
  const rw = await rpc(["read", "write"], { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }, q)
  assert.ok(rw.json.result.tools.some((t: any) => t.name === "toggle_automation"))
  const schema = rw.json.result.tools.find((t: any) => t.name === "toggle_automation").inputSchema
  assert.deepEqual(schema.required.sort(), ["active", "automation_id"])
})

test("tools/call runs with the token's account and reports validation errors", async () => {
  const seen: any[][] = []
  const q = async (_sql: string, v: any[]) => {
    seen.push(v)
    return [{ id: "a1", name: "Price", is_active: true }]
  }
  const ok = await rpc(["read"], { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "list_automations", arguments: { limit: 5 } } }, q)
  assert.equal(ok.json.result.isError, undefined)
  assert.equal(JSON.parse(ok.json.result.content[0].text).automations[0].name, "Price")
  assert.deepEqual(seen[0], ["42", null, 5])

  const bad = await rpc(["read"], { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "list_automations", arguments: { limit: 9999 } } }, q)
  assert.ok(bad.json.result?.isError || bad.json.error)
})
