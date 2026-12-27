// MCP tools (lib/mcp/tools.ts): input validation, scope checks and tenant scoping, using a fake query function.
import test from "node:test"
import assert from "node:assert/strict"
import { MCP_TOOLS, TOOL_NAMES, parseDateRange, parseKeywords, runTool, type ToolCtx } from "../lib/mcp/tools.ts"

const ACCOUNT = "1784"
const U1 = "11111111-1111-4111-8111-111111111111"

function fakeQ(handler: (sql: string, v: any[]) => any[] = () => []) {
  const calls: { sql: string; v: any[] }[] = []
  const q = (async (sql: string, v: any[] = []) => {
    calls.push({ sql, v })
    return handler(sql, v)
  }) as any
  return { q, calls }
}
const readCtx = (over: Partial<ToolCtx> = {}): ToolCtx => ({ accountId: ACCOUNT, scopes: ["read"], actorId: ACCOUNT, ...over })
const writeCtx = (over: Partial<ToolCtx> = {}): ToolCtx => readCtx({ scopes: ["read", "write"], ...over })

/** Sample valid input per tool, so every tool can be run once. */
const SAMPLE: Record<string, any> = {
  list_automations: {},
  get_automation_stats: { automation_id: U1 },
  toggle_automation: { automation_id: U1, active: false },
  create_comment_automation: { keywords: "price", reply_text: "Here you go", all_posts: true },
  list_contacts: { tag: "vip" },
  get_contact: { contact_id: U1 },
  tag_contact: { contact_id: U1, add: ["vip"] },
  list_leads: {},
  list_recent_conversations: {},
  get_analytics_summary: { from: "2026-01-01", to: "2026-01-31" },
}

test("the advertised tool set", () => {
  assert.deepEqual(TOOL_NAMES.sort(), Object.keys(SAMPLE).sort())
  for (const t of MCP_TOOLS) assert.ok(!/send|message_user|dm_user/i.test(t.name), `${t.name}: no tool may send DMs`)
})

test("tenant scoping: every statement of every tool passes the token's account as $1 and filters on it", async () => {
  for (const t of MCP_TOOLS) {
    const { q, calls } = fakeQ((sql) => {
      if (/FROM automations WHERE user_id=\$1 AND id/.test(sql)) return [{ id: U1, name: "x", is_active: true }]
      if (/FROM contacts WHERE user_id=\$1 AND id/.test(sql)) return [{ id: U1, tags: [] }]
      if (/RETURNING/.test(sql)) return [{ id: U1 }]
      return [{ n: 0 }]
    })
    const r = await runTool(t.name, writeCtx(), SAMPLE[t.name], q)
    assert.ok(r.ok, `${t.name}: ${!r.ok && r.error}`)
    assert.ok(calls.length > 0, t.name)
    for (const c of calls) {
      assert.equal(c.v[0], ACCOUNT, `${t.name}: first param must be the account: ${c.sql}`)
      const scoped = /(user_id|account_id)\s*=\s*\$1/.test(c.sql) || /^\s*INSERT INTO \w+ \(user_id,[\s\S]*VALUES \(\$1,/.test(c.sql)
      assert.ok(scoped, `${t.name}: must filter by (or insert) $1: ${c.sql}`)
    }
  }
})

test("tool input cannot override the tenant", async () => {
  const { q, calls } = fakeQ(() => [])
  await runTool("list_automations", readCtx(), { userId: "999", user_id: "999", accountId: "999" }, q)
  assert.ok(calls.every((c) => !c.v.includes("999")))
})

test("write tools refuse read-only tokens before touching the database", async () => {
  for (const t of MCP_TOOLS.filter((x) => x.scope === "write")) {
    const { q, calls } = fakeQ()
    const r = await runTool(t.name, readCtx(), SAMPLE[t.name], q)
    assert.equal(r.ok, false, t.name)
    assert.equal(calls.length, 0, t.name)
  }
  const none = fakeQ()
  assert.equal((await runTool("list_automations", readCtx({ scopes: [] }), {}, none.q)).ok, false)
})

test("input validation", async () => {
  const bad: [string, any][] = [
    ["get_automation_stats", { automation_id: "1; DROP TABLE automations" }],
    ["get_automation_stats", { automation_id: U1, days: 0 }],
    ["list_automations", { limit: 1000 }],
    ["list_contacts", { page_size: 101 }],
    ["list_contacts", { lead_status: "rich" }],
    ["toggle_automation", { automation_id: U1 }],
    ["toggle_automation", { automation_id: U1, active: "yes" }],
    ["create_comment_automation", { keywords: "x", reply_text: "", all_posts: true }],
    ["create_comment_automation", { keywords: "x", reply_text: "hi", media_id: "abc" }],
    ["create_comment_automation", { keywords: "x", reply_text: "hi" }],
    ["create_comment_automation", { keywords: "x", reply_text: "hi", media_id: "1234567", all_posts: true }],
    ["create_comment_automation", { keywords: " , ", reply_text: "hi", all_posts: true }],
    ["tag_contact", { contact_id: U1 }],
    ["get_analytics_summary", { from: "2026-02-30", to: "2026-03-01" }],
    ["get_analytics_summary", { from: "2026-03-02", to: "2026-03-01" }],
    ["get_analytics_summary", { from: "2024-01-01", to: "2026-01-01" }],
    ["nope", {}],
  ]
  for (const [name, args] of bad) {
    const { q } = fakeQ(() => [{ id: U1, tags: [] }])
    const r = await runTool(name, writeCtx(), args, q)
    assert.equal(r.ok, false, `${name} ${JSON.stringify(args)} should fail`)
  }
})

test("create_comment_automation starts OFF by default and stores a sanitised comment rule", async () => {
  const { q, calls } = fakeQ(() => [{ id: U1 }])
  const audits: string[] = []
  const r = await runTool("create_comment_automation", writeCtx({ audit: async (a) => void audits.push(a) }), { keywords: "Price, LINK, price", reply_text: "Link here", media_id: "17890000000000001" }, q)
  assert.ok(r.ok)
  const v = calls[0].v
  assert.equal(v[2], "price, link")
  assert.deepEqual(JSON.parse(v[3]), { check_follow: false, comment_scope: "specific", message: "Link here" })
  assert.equal(v[4], false)
  assert.equal(v[5], "17890000000000001")
  assert.deepEqual(audits, ["automation.create"])
})

test("toggle reports not found for another account's automation and audits success", async () => {
  const miss = fakeQ(() => [])
  assert.equal((await runTool("toggle_automation", writeCtx(), { automation_id: U1, active: true }, miss.q)).ok, false)
  const audits: any[] = []
  const hit = fakeQ(() => [{ id: U1, name: "n", is_active: true }])
  const r = await runTool("toggle_automation", writeCtx({ audit: async (...a) => void audits.push(a) }), { automation_id: U1, active: true }, hit.q)
  assert.ok(r.ok)
  assert.equal(audits[0][0], "automation.toggle")
})

test("get_contact never selects the unconsented phone; conversations are clipped", async () => {
  const c = fakeQ(() => [{ id: U1 }])
  await runTool("get_contact", readCtx(), { contact_id: U1 }, c.q)
  assert.ok(!/unverified_phone/.test(c.calls[0].sql))
  assert.ok(!/access_token|secret/i.test(MCP_TOOLS.map((t) => t.run.toString()).join("\n")), "no tool reads tokens or secrets")
  const conv = fakeQ(() => [{ id: "c", last_message: "x".repeat(1000) }])
  const r: any = await runTool("list_recent_conversations", readCtx(), {}, conv.q)
  assert.ok(r.ok && r.data.conversations[0].last_message.length <= 281)
})

test("missing tables are tolerated, other DB errors become a generic message", async () => {
  const missing = fakeQ(() => {
    throw new Error('relation "automation_runs" does not exist')
  })
  const r: any = await runTool("get_analytics_summary", readCtx(), SAMPLE.get_analytics_summary, missing.q)
  assert.ok(r.ok)
  assert.equal(r.data.dmsSent, 0)
  const boom = fakeQ(() => {
    throw new Error("connection refused at 10.0.0.1 password=hunter2")
  })
  const e: any = await runTool("list_automations", readCtx(), {}, boom.q)
  assert.equal(e.ok, false)
  assert.ok(!/hunter2|10\.0\.0\.1/.test(e.error))
})

test("parseDateRange / parseKeywords", () => {
  assert.deepEqual(parseDateRange("2026-01-01", "2026-12-31"), { from: "2026-01-01", to: "2026-12-31" })
  assert.ok("error" in parseDateRange("2026-1-1", "2026-01-02"))
  assert.deepEqual(parseKeywords("A, b ,a"), ["a", "b"])
  assert.deepEqual(parseKeywords(["x"]), ["x"])
  assert.equal(parseKeywords(Array.from({ length: 11 }, (_, i) => `k${i}`)), null)
  assert.equal(parseKeywords("y".repeat(41)), null)
})
