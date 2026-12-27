// Revenue attribution: validation, money parsing, attribution rules, aggregation/insights, and the recorder's SQL
// (idempotency + tenant scoping) with a fake query function.
import test from "node:test"
import assert from "node:assert/strict"
import {
  buildInsights, classifySource, conversionRate, groupRevenue, resolveAttribution, rupeesToPaise, summarizeRevenue, validateRevenueInput, MAX_AMOUNT_PAISE,
} from "../lib/revenue/attribution.ts"
import { createRevenueRecorder } from "../lib/revenue/record.ts"
import { toPaiseInt } from "../lib/revenue/queries.ts"

const A1 = "11111111-1111-4111-8111-111111111111"
const C1 = "22222222-2222-4222-8222-222222222222"
const base = { userId: "42", amountPaise: 49_900, paymentId: "pay_ABC123" }

test("validateRevenueInput: money is a positive safe integer of paise", () => {
  assert.ok(validateRevenueInput(base).ok)
  for (const amountPaise of [0, -1, 499.5, NaN, Infinity, MAX_AMOUNT_PAISE + 1, Number.MAX_SAFE_INTEGER + 2]) {
    assert.equal(validateRevenueInput({ ...base, amountPaise }).ok, false, String(amountPaise))
  }
  assert.equal(validateRevenueInput({ ...base, paymentId: "" }).ok, false)
  assert.equal(validateRevenueInput({ ...base, paymentId: "x'; DROP TABLE x;--" }).ok, false)
  assert.equal(validateRevenueInput({ ...base, userId: "abc" }).ok, false)
  assert.equal(validateRevenueInput({ ...base, currency: "rupees" }).ok, false)
  const v = validateRevenueInput({ ...base, currency: "inr", contactId: "nope", automationId: A1, mediaId: "abc", source: "  ref:x  " })
  assert.ok(v.ok)
  if (v.ok) {
    assert.equal(v.value.currency, "INR")
    assert.equal(v.value.contactId, null, "bad uuid dropped")
    assert.equal(v.value.automationId, A1)
    assert.equal(v.value.mediaId, null)
    assert.equal(v.value.source, "ref:x")
  }
})

test("rupeesToPaise uses string math", () => {
  assert.equal(rupeesToPaise("499"), 49_900)
  assert.equal(rupeesToPaise("499.5"), 49_950)
  assert.equal(rupeesToPaise("0.29"), 29)
  assert.equal(rupeesToPaise("1,00,000"), 10_000_000)
  assert.equal(rupeesToPaise(19.99), 1999)
  for (const bad of ["0", "-5", "1.234", "abc", "", "1e5"]) assert.equal(rupeesToPaise(bad), null, bad)
  assert.equal(toPaiseInt("123456789012"), 123456789012)
  assert.equal(toPaiseInt("9".repeat(20)), 0)
})

test("classifySource", () => {
  assert.equal(classifySource("ref:diwali"), "ref")
  assert.equal(classifySource("ref:ad-diwali"), "ad")
  assert.equal(classifySource("ref:ads_summer"), "ad")
  assert.equal(classifySource("ad:123"), "ad")
  assert.equal(classifySource("ref:adarsh"), "ref", "a code that merely starts with 'ad' letters is not an ad")
  assert.equal(classifySource("ai_agent"), "ai_agent")
  assert.equal(classifySource(null), null)
  assert.equal(classifySource("newsletter"), null)
})

test("resolveAttribution: first-touch source, named automation, AI agent, fallbacks", () => {
  const none = { automationId: null, mediaId: null, source: null }
  const comment = { id: A1, triggerSource: "comment", mediaId: "17900000000000001" }
  // Named comment automation wins the kind and gives the Reel.
  assert.deepEqual(resolveAttribution(none, { givenAutomation: comment, agentMediaId: "999999" }), { automationId: A1, mediaId: "17900000000000001", source: null, sourceKind: "comment" })
  // First-touch ref/ad source wins the kind but keeps the automation credit.
  assert.equal(resolveAttribution(none, { givenAutomation: comment, contactSource: "ref:ad-x" }).sourceKind, "ad")
  assert.equal(resolveAttribution({ ...none, source: "ref:bio" }, { contactSource: "ref:ad-x" }).source, "ref:bio", "explicit source beats stored")
  // AI agent talked to them, no automation named.
  assert.deepEqual(resolveAttribution(none, { agentMediaId: "17900000000000002" }), { automationId: null, mediaId: "17900000000000002", source: null, sourceKind: "ai_agent" })
  assert.equal(resolveAttribution(none, { agentMediaId: "" }).sourceKind, "ai_agent", "agent conversation without a Reel still counts")
  // Last automation (DM rule) when nothing else.
  assert.equal(resolveAttribution(none, { lastAutomation: { id: A1, triggerSource: "dm", mediaId: null } }).sourceKind, "dm")
  // Only a lead Reel known -> comment.
  assert.deepEqual(resolveAttribution(none, { leadMediaId: "17900000000000003" }).sourceKind, "comment")
  assert.equal(resolveAttribution(none, {}).sourceKind, "direct")
  // Caller media id beats the automation's.
  assert.equal(resolveAttribution({ ...none, mediaId: "17900000000000009" }, { givenAutomation: comment }).mediaId, "17900000000000009")
})

test("aggregation: integer sums, INR only, conversion", () => {
  const rows = [
    { amount_paise: "49900", automation_id: A1, media_id: "m1", source_kind: "comment", currency: "INR" },
    { amount_paise: 100, automation_id: A1, media_id: "m1", source_kind: "comment", currency: "INR" },
    { amount_paise: 70_000, automation_id: null, media_id: null, source_kind: "ai_agent", currency: "INR" },
    { amount_paise: 999_999, automation_id: A1, media_id: "m1", source_kind: "comment", currency: "USD" },
  ]
  assert.deepEqual(groupRevenue(rows, "automation_id"), [
    { key: "none", payments: 1, amountPaise: 70_000 },
    { key: A1, payments: 2, amountPaise: 50_000 },
  ])
  assert.equal(conversionRate(2, 40), 5)
  assert.equal(conversionRate(1, 3), 33.3)
  assert.equal(conversionRate(1, 0), null)
  const s = summarizeRevenue({ rows, sentByAutomation: [{ id: A1, n: 40 }], automations: [{ id: A1, name: "Price" }], dmsSent: 100 })
  assert.deepEqual(s.totals, { amountPaise: 120_000, payments: 3, dmsSent: 100, conversionRate: 3 })
  assert.deepEqual(s.byAutomation, [{ id: A1, name: "Price", payments: 2, amountPaise: 50_000, dmsSent: 40, conversionRate: 5 }])
  assert.equal(s.byMedia[0].mediaId, "m1")
  assert.equal(s.bySource[0].kind, "ai_agent")
  const ins = buildInsights(s, 30)
  assert.equal(ins[0], "₹1,200 from 3 payments in the last 30 days.")
  assert.match(ins[1], /Price.*₹500.*5% of its DMs paid/)
  assert.equal(ins[2], "58% of revenue came from the AI Sales Agent.")
  assert.match(buildInsights(summarizeRevenue({ rows: [], sentByAutomation: [], automations: [], dmsSent: 0 }), 30)[0], /No attributed payments/)
})

function fakeQ(handler: (sql: string, v: any[]) => any[]) {
  const calls: { sql: string; v: any[] }[] = []
  const q = (async (sql: string, v: any[] = []) => {
    calls.push({ sql, v })
    return handler(sql, v)
  }) as any
  return { q, calls }
}

test("recorder: tenant-scoped lookups, attribution stored, idempotent on payment id", async () => {
  const seen = new Set<string>()
  const { q, calls } = fakeQ((sql, v) => {
    if (/FROM contacts c/.test(sql)) return v[0] === "42" ? [{ id: C1, igsid: "555", custom_fields: { source: "ref:ad-diwali" }, lead_media_id: null, agent_media_id: null }] : []
    if (/FROM automations/.test(sql)) return v[0] === "42" ? [{ id: A1, trigger_source: "comment", specific_media_id: "17900000000000001" }] : []
    if (/INSERT INTO revenue_events/.test(sql)) {
      if (seen.has(v[3])) return []
      seen.add(v[3])
      return [{ id: "1" }]
    }
    return []
  })
  const rec = createRevenueRecorder(q)
  const input = { userId: "42", contactId: C1, amountPaise: 49_900, currency: "INR", paymentId: "pay_1", automationId: A1 }
  const r1 = await rec(input)
  assert.deepEqual(r1, { ok: true, duplicate: false, id: "1", sourceKind: "ad" })
  const ins = calls.find((c) => /INSERT/.test(c.sql))!
  assert.match(ins.sql, /ON CONFLICT \(payment_id\) DO NOTHING/)
  assert.deepEqual(ins.v.slice(0, 11), ["42", C1, "555", "pay_1", 49_900, "INR", A1, "17900000000000001", "ref:ad-diwali", "ad", "razorpay"])
  for (const c of calls.filter((c) => !/INSERT/.test(c.sql))) {
    assert.equal(c.v[0], "42")
    assert.match(c.sql, /user_id=\$1/)
  }
  assert.deepEqual(await rec(input), { ok: true, duplicate: true, id: null }, "same payment id twice -> counted once")
})

test("recorder: another tenant's contact/automation are not linked", async () => {
  const { q, calls } = fakeQ((sql) => (/INSERT/.test(sql) ? [{ id: "9" }] : []))
  const r = await createRevenueRecorder(q)({ userId: "7", contactId: C1, amountPaise: 100, paymentId: "pay_x", automationId: A1 })
  assert.ok(r.ok)
  const ins = calls.find((c) => /INSERT/.test(c.sql))!
  assert.equal(ins.v[1], null, "contact not linked")
  assert.equal(ins.v[6], null, "automation not linked")
  assert.equal(ins.v[9], "direct")
})

test("recorder: bad input never reaches SQL; DB errors are reported, not thrown", async () => {
  const { q, calls } = fakeQ(() => [])
  assert.equal((await createRevenueRecorder(q)({ ...base, amountPaise: 10.5 })).ok, false)
  assert.equal(calls.length, 0)
  const boom = fakeQ(() => {
    throw new Error('relation "revenue_events" does not exist')
  })
  const r = await createRevenueRecorder(boom.q)({ ...base })
  assert.deepEqual(r, { ok: false, error: "Revenue tracking is not set up yet (run migration 62)." })
})

test("recorder: igsid-only payments find the contact by igsid in the same tenant", async () => {
  const { q, calls } = fakeQ((sql) => (/FROM contacts c/.test(sql) ? [{ id: C1, igsid: "555", custom_fields: {}, lead_media_id: null, agent_media_id: "17900000000000002" }] : /INSERT/.test(sql) ? [{ id: "3" }] : []))
  const r = await createRevenueRecorder(q)({ ...base, igsid: "555" })
  assert.equal(r.ok && r.sourceKind, "ai_agent")
  const look = calls.find((c) => /FROM contacts c/.test(c.sql))!
  assert.match(look.sql, /c\.igsid=\$2/)
  assert.deepEqual(look.v, ["42", "555"])
})
