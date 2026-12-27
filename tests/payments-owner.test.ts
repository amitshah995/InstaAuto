// Unit tests for owner-keys payment links: products, the Razorpay request, webhook HMAC + parsing, idempotent "paid",
// tenant scoping of every store statement, and Payment link / Document flow nodes in the pure flow walker.
import test from "node:test"
import assert from "node:assert/strict"
import crypto from "node:crypto"
import { formatInr, isProductKey, productKeyFrom, sanitizeProductInput, uniqueProductKey } from "../lib/payments/products.ts"
import { buildOwnerLinkRequest, buildPaymentCardMessage, isRazorpayKeyId, maskKeyId, newReferenceId, ownerPaymentLinksEnabled, paidEventBelongsTo, parsePaymentLinkPaid } from "../lib/payments/owner-link.ts"
import { verifyWebhookSignature } from "../lib/billing/razorpay-verify.ts"
import { createPaymentsStore } from "../lib/payments/store.ts"
import { advance, simulate } from "../lib/flows/engine.ts"
import { applyLeadEvent } from "../lib/agent/scoring.ts"

test("products: keys, validation, formatting", () => {
  assert.equal(productKeyFrom("Hair Care Course (Hindi)"), "hair-care-course-hindi")
  assert.ok(isProductKey(productKeyFrom("₹")))
  assert.equal(uniqueProductKey("Course", ["course", "course-2"]), "course-3")
  assert.deepEqual(sanitizeProductInput({ name: "  A  course ", amountInr: "499.50", description: "x" }), { ok: true, name: "A course", amountPaise: 49950, description: "x", active: true })
  assert.equal(sanitizeProductInput({ name: "", amountInr: 10 }).ok, false)
  assert.equal(sanitizeProductInput({ name: "x", amountInr: 0.5 }).ok, false)
  assert.equal(sanitizeProductInput({ name: "x".repeat(81), amountInr: 10 }).ok, false)
  assert.equal(formatInr(49900), "₹499")
  assert.equal(formatInr(129950), "₹1,299.50")
  assert.equal(isProductKey("Bad Key"), false)
})

test("gate: owner links are off unless PAYMENT_LINKS_ENABLED=1", () => {
  assert.equal(ownerPaymentLinksEnabled({}), false)
  assert.equal(ownerPaymentLinksEnabled({ PAYMENT_LINKS_ENABLED: "true" }), false)
  assert.equal(ownerPaymentLinksEnabled({ PAYMENT_LINKS_ENABLED: "1" }), true)
})

test("Razorpay request: amount from the product, unique short reference, notes tie it to the contact", () => {
  const ref = newReferenceId()
  assert.match(ref, /^cel_[a-f0-9]{24}$/)
  assert.notEqual(ref, newReferenceId())
  const r = buildOwnerLinkRequest({ product: { key: "course", name: "Course", amountPaise: 49900, description: "Hindi" }, referenceId: ref, userId: 7, igsid: "1789", source: "agent", nowMs: 1_700_000_000_000 })!
  assert.equal(r.amount, 49900)
  assert.equal(r.reference_id, ref)
  assert.ok(r.reference_id.length <= 40)
  assert.equal(r.expire_by, 1_700_000_000 + 7 * 86400)
  assert.deepEqual(r.notes, { celra_user_id: "7", igsid: "1789", product_key: "course", source: "agent" })
  assert.equal(r.description, "Course - Hindi")
  assert.equal(buildOwnerLinkRequest({ product: { key: "c", name: "C", amountPaise: 99, description: "" }, referenceId: ref, userId: 1, igsid: "1", source: "rule" }), null)
  assert.equal(buildOwnerLinkRequest({ product: { key: "c", name: "C", amountPaise: 100, description: "" }, referenceId: "bad ref!", userId: 1, igsid: "1", source: "rule" }), null)
  const msg: any = buildPaymentCardMessage({ name: "Course", amountPaise: 49900, description: "" }, "https://rzp.io/i/abc")
  const el = msg.attachment.payload.elements[0]
  assert.equal(msg.attachment.payload.template_type, "generic")
  assert.equal(el.buttons[0].type, "web_url")
  assert.equal(el.buttons[0].url, "https://rzp.io/i/abc")
  assert.ok(el.buttons[0].title.length <= 20)
})

const paidBody = (over: any = {}) => JSON.stringify({
  event: "payment_link.paid",
  payload: {
    payment_link: { entity: { id: "plink_ABC123", reference_id: "cel_abc", status: "paid", amount_paid: 49900, notes: { celra_user_id: "7", igsid: "1789" }, ...over } },
    payment: { entity: { id: "pay_XYZ", amount: 49900, status: "captured" } },
  },
})

test("webhook HMAC: raw body + owner secret, constant-time compare, any change fails", () => {
  const raw = paidBody()
  const sig = crypto.createHmac("sha256", "whsec_owner").update(raw).digest("hex")
  assert.equal(verifyWebhookSignature(raw, sig, "whsec_owner"), true)
  assert.equal(verifyWebhookSignature(raw, sig, "other_secret"), false)
  assert.equal(verifyWebhookSignature(raw + " ", sig, "whsec_owner"), false)
  assert.equal(verifyWebhookSignature(raw, null, "whsec_owner"), false)
  assert.equal(verifyWebhookSignature(raw, sig, undefined), false)
  assert.equal(verifyWebhookSignature(raw, sig.slice(0, 10), "whsec_owner"), false)
})

test("webhook parsing: only a paid payment_link counts; other accounts' links are refused", () => {
  const e = parsePaymentLinkPaid(paidBody())
  assert.ok(e && typeof e === "object")
  if (e && typeof e === "object") {
    assert.deepEqual([e.linkId, e.referenceId, e.paymentId, e.amountPaid], ["plink_ABC123", "cel_abc", "pay_XYZ", 49900])
    assert.equal(paidEventBelongsTo(e, "7"), true)
    assert.equal(paidEventBelongsTo(e, "8"), false)
  }
  assert.equal(parsePaymentLinkPaid(JSON.stringify({ event: "payment.captured" })), "ignore")
  assert.equal(parsePaymentLinkPaid("not json"), null)
  assert.equal(parsePaymentLinkPaid(paidBody({ status: "created" })), null)
  assert.equal(parsePaymentLinkPaid(paidBody({ id: "x'; DROP TABLE" })), null)
})

test("key id shape and masking (the secret is never shown)", () => {
  assert.equal(isRazorpayKeyId("rzp_live_AbCdEf123456"), true)
  assert.equal(isRazorpayKeyId("sk_live_x"), false)
  assert.equal(maskKeyId("rzp_test_AbCdEf123456"), "rzp_test_…3456")
  assert.equal(maskKeyId(null), null)
})

/** In-memory fake that records SQL, enough to model markPaid's "first delivery wins". */
function fakeQuery() {
  const calls: { text: string; values: any[] }[] = []
  let status = "created"
  const q = async (text: string, values: any[] = []) => {
    calls.push({ text, values })
    if (/UPDATE payment_links SET status='paid'/.test(text)) {
      if (status === "paid") return []
      status = "paid"
      return [{ id: 1, igsid: "1789", product_key: "course", product_name: "Course", amount_paise: 49900, source: "rule" }]
    }
    return []
  }
  return { q: q as any, calls }
}

test("idempotency: the first webhook delivery marks paid, every retry gets nothing (no double tag / event)", async () => {
  const { q } = fakeQuery()
  const store = createPaymentsStore(q)
  const first = await store.markPaid("7", { linkId: "plink_ABC123", referenceId: "cel_abc", paymentId: "pay_XYZ", amountPaid: 49900 })
  const again = await store.markPaid("7", { linkId: "plink_ABC123", referenceId: "cel_abc", paymentId: "pay_XYZ", amountPaid: 49900 })
  assert.ok(first)
  assert.equal(again, null)
})

test("store: EVERY statement is scoped by user_id = $1 and the first parameter is the user id", async () => {
  const { q, calls } = fakeQuery()
  const s = createPaymentsStore(q)
  const P = { key: "course", name: "Course", amountPaise: 100, description: "", active: true }
  await s.listProducts(42); await s.getProduct(42, "course"); await s.countProducts(42); await s.insertProduct(42, P); await s.updateProduct(42, P); await s.deleteProduct(42, "course")
  await s.getPublicSettings(42); await s.getSecrets(42); await s.saveSecrets(42, { keyId: null, keySecretEnc: null, webhookSecretEnc: null }); await s.clearSecrets(42)
  await s.insertLink(42, { igsid: "1", product: P, source: "rule", automationId: null, mediaId: null, blockId: null, referenceId: "cel_x" }).catch(() => 0)
  await s.setLinkCreated(42, 1, "plink_x", "https://rzp.io/x"); await s.setLinkFailed(42, 1, "e"); await s.markPaid(42, { linkId: "plink_x", referenceId: null, paymentId: null, amountPaid: null })
  await s.linkExists(42, "plink_x", null); await s.listLinks(42); await s.markContactCustomer(42, "1"); await s.findAutomationForBlock(42, "b_123456")
  assert.ok(calls.length >= 18)
  for (const c of calls) {
    assert.equal(c.values[0], 42, c.text)
    assert.ok(/user_id = \$1|\(user_id,|VALUES \(\$1/.test(c.text), c.text)
  }
})

test("a paying customer is never demoted by later agent events", () => {
  for (const ev of ["engaged", "email_captured", "wa_captured", "handoff"] as const) assert.equal(applyLeadEvent({ status: "customer", score: 100 }, ev).status, "customer")
})

test("flow walker: Payment link and Document nodes become actions; empty keys are skipped; simulator shows them", () => {
  const flow = { startNodeId: "m", nodes: { m: { type: "message", text: "Hi", next: "p" }, p: { type: "payment_link", product_key: "course", next: "d" }, d: { type: "document", doc_key: "brochure", next: "x" }, x: { type: "payment_link", product_key: "", next: null } } }
  const r = advance(flow, "m", null)
  assert.deepEqual(r.actions.map((a) => a.kind), ["message", "payment_link", "document"])
  const sim = simulate(flow, [])
  assert.ok(sim.lines.some((l) => l.text.includes("Payment link: course")))
  assert.ok(sim.lines.some((l) => l.text.includes("Document: brochure")))
  assert.equal(sim.finished, true)
})
