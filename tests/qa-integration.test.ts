// QA (integration of growth branches): cross-feature regressions found while testing feat/growth-all.
import test from "node:test"
import assert from "node:assert/strict"
import { paidRevenueInput } from "../lib/payments/owner-link.ts"
import { createRevenueRecorder } from "../lib/revenue/record.ts"

const C1 = "22222222-2222-4222-8222-222222222222"

test("payments -> revenue: a paid link keeps the contact's first-touch source (ad click), not the send path", async () => {
  const row = { igsid: "555", amount_paise: 49_900, automation_id: null, media_id: null, source: "rule" }
  const input = paidRevenueInput("42", row, { linkId: "plink_X1", paymentId: "pay_P1", amountPaid: 49_900 })
  assert.equal(input.source, null, "payment_links.source (rule/flow/agent) is not a first-touch source")
  const inserts: any[][] = []
  const q = (async (sql: string, v: any[] = []) => {
    if (/FROM contacts c/.test(sql)) return [{ id: C1, igsid: "555", custom_fields: { source: "ad:120200000000001" }, lead_media_id: null, agent_media_id: null }]
    if (/INSERT INTO revenue_events/.test(sql)) { inserts.push(v); return [{ id: "1" }] }
    return []
  }) as any
  const r = await createRevenueRecorder(q)(input)
  assert.equal(r.ok && r.sourceKind, "ad")
  assert.equal(inserts[0][8], "ad:120200000000001", "revenue by source shows the ad")
  assert.equal(inserts[0][3], "pay_P1")
})

test("payments -> revenue: amount is integer paise; a missing/zero/fractional amount_paid falls back to the link amount", () => {
  const row = { igsid: "555", amount_paise: "49900" }
  assert.equal(paidRevenueInput("42", row, { linkId: "plink_X1", paymentId: null, amountPaid: null }).amountPaise, 49_900)
  assert.equal(paidRevenueInput("42", row, { linkId: "plink_X1", paymentId: null, amountPaid: 0 }).amountPaise, 49_900)
  assert.equal(paidRevenueInput("42", row, { linkId: "plink_X1", paymentId: null, amountPaid: 499.5 }).amountPaise, 49_900)
  assert.equal(paidRevenueInput("42", row, { linkId: "plink_X1", paymentId: "pay_1", amountPaid: 50_000 }).amountPaise, 50_000)
  assert.equal(paidRevenueInput("42", row, { linkId: "plink_X1", paymentId: null, amountPaid: null }).paymentId, "plink_X1")
})
