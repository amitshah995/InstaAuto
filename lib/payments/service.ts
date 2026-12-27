/**
 * Payment links with the OWNER's own Razorpay account (side effects live here; decisions are in owner-link.ts / products.ts).
 *
 * Who calls this:
 *  - lib/messaging/blocks.ts: a "Payment link" block in a rule, sequence, flow node, or the AI agent's send_payment_link tool
 *    -> createOwnerPaymentLink()
 *  - app/api/payments/webhook/[userId]: Razorpay -> Celra -> handlePaidWebhook()
 *  - app/api/payments/settings: paymentSetupState() for the setup prompt
 * Why the owner's keys: money settles straight into the seller's own Razorpay account (Celra is not in the money flow and
 * never holds funds). Keys are stored encrypted with lib/token-crypto and only decrypted here, for one request.
 * Never logs keys, secrets, amounts typed by people, or message text.
 */
import { rawQuery } from "@/lib/supabase-server"
import { decryptToken } from "@/lib/token-crypto"
import { addTagToContact } from "@/lib/contacts/tag-actions"
import { emitEvent } from "@/lib/webhooks/events"
import { verifyWebhookSignature } from "@/lib/billing/razorpay-verify"
import { markGoalPaid } from "@/lib/agent/goals-db"
import { createPaymentsStore } from "./store.ts"
import { buildOwnerLinkRequest, buildPaymentCardMessage, newReferenceId, ownerPaymentLinksEnabled, paidEventBelongsTo, parsePaymentLinkPaid } from "./owner-link.ts"
import { isProductKey, type Product } from "./products.ts"
import { recordAttributedRevenue } from "@/lib/revenue"

export const paymentsStore = () => createPaymentsStore(rawQuery)
export const PAID_TAG = "paid"

/** Decrypts the owner's API keys for one call. Null when not set or not decryptable (never throws). */
async function ownerKeys(userId: string | number): Promise<{ keyId: string; keySecret: string } | null> {
  try {
    const s = await paymentsStore().getSecrets(userId)
    if (!s.keyId || !s.keySecretEnc) return null
    return { keyId: s.keyId, keySecret: decryptToken(s.keySecretEnc) }
  } catch {
    return null
  }
}

/** Minimal Razorpay call with the owner's keys. Errors carry Razorpay's description only (no headers, no keys). */
export async function ownerRazorpay<T>(keys: { keyId: string; keySecret: string }, method: "GET" | "POST", path: string, body?: unknown): Promise<{ ok: true; data: T } | { ok: false; status: number; error: string }> {
  try {
    const res = await fetch(`https://api.razorpay.com/v1${path}`, {
      method,
      headers: { Authorization: `Basic ${Buffer.from(`${keys.keyId}:${keys.keySecret}`).toString("base64")}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    })
    const json: any = await res.json().catch(() => ({}))
    if (!res.ok) return { ok: false, status: res.status, error: String(json?.error?.description || `Razorpay error ${res.status}`).slice(0, 200) }
    return { ok: true, data: json as T }
  } catch {
    return { ok: false, status: 0, error: "Could not reach Razorpay" }
  }
}

/** What the "Payment link" block needs to know to show a setup prompt instead of a dead option. */
export async function paymentSetupState(userId: string | number) {
  const store = paymentsStore()
  const [pub, products] = await Promise.all([store.getPublicSettings(userId).catch(() => null), store.listProducts(userId, true).catch(() => [] as Product[])])
  return {
    enabled: ownerPaymentLinksEnabled(),
    keysSet: !!pub?.keysSet,
    webhookSecretSet: !!pub?.webhookSecretSet,
    keyIdMasked: pub?.keyIdMasked ?? null,
    products,
    ready: ownerPaymentLinksEnabled() && !!pub?.keysSet && products.length > 0,
  }
}

export type CreateLinkResult =
  | { ok: true; url: string; product: Product; message: ReturnType<typeof buildPaymentCardMessage>; linkRowId: number }
  | { ok: false; reason: "disabled" | "no_keys" | "no_product" | "razorpay_error" | "db_error"; error: string }

/**
 * Creates one Razorpay Payment Link for one person and one owner product, records it in payment_links, and returns the DM.
 * The product must exist and be active for THIS account; the amount comes from it. Never throws.
 */
export async function createOwnerPaymentLink(input: {
  userId: number | string
  igsid: string
  productKey: unknown
  source: "rule" | "flow" | "agent"
  automationId?: string | null
  mediaId?: string | null
  blockId?: string | null
}): Promise<CreateLinkResult> {
  if (!ownerPaymentLinksEnabled()) return { ok: false, reason: "disabled", error: "Payment links are switched off on this server" }
  if (!isProductKey(input.productKey)) return { ok: false, reason: "no_product", error: "Unknown product" }
  const store = paymentsStore()
  let product: Product | null
  try {
    product = await store.getProduct(input.userId, input.productKey)
  } catch {
    return { ok: false, reason: "db_error", error: "Products are not set up yet (run migration 50)" }
  }
  if (!product || !product.active) return { ok: false, reason: "no_product", error: "That product no longer exists or is switched off" }
  const keys = await ownerKeys(input.userId)
  if (!keys) return { ok: false, reason: "no_keys", error: "Add your Razorpay keys in Settings > Products & payments" }

  const blockId = typeof input.blockId === "string" && /^[A-Za-z0-9_-]{6,64}$/.test(input.blockId) ? input.blockId : null
  let automationId = input.automationId ?? null
  if (!automationId && blockId && input.source === "rule") automationId = await store.findAutomationForBlock(input.userId, blockId).catch(() => null)

  const referenceId = newReferenceId()
  let rowId: number
  try {
    rowId = await store.insertLink(input.userId, { igsid: input.igsid, product, source: input.source, automationId, mediaId: input.mediaId ?? null, blockId, referenceId })
  } catch {
    return { ok: false, reason: "db_error", error: "Payment links are not set up yet (run migration 50)" }
  }
  const body = buildOwnerLinkRequest({ product, referenceId, userId: input.userId, igsid: input.igsid, source: input.source })
  if (!body) {
    await store.setLinkFailed(input.userId, rowId, "invalid product amount").catch(() => {})
    return { ok: false, reason: "no_product", error: "The product price is not valid" }
  }
  const r = await ownerRazorpay<{ id?: string; short_url?: string }>(keys, "POST", "/payment_links", body)
  if (!r.ok || !r.data.id || !r.data.short_url || !/^https:\/\//.test(r.data.short_url)) {
    const error = r.ok ? "Razorpay returned no link" : r.error
    await store.setLinkFailed(input.userId, rowId, error).catch(() => {})
    console.error("[payments] owner link failed:", r.ok ? "no link" : r.status)
    return { ok: false, reason: "razorpay_error", error }
  }
  await store.setLinkCreated(input.userId, rowId, r.data.id, r.data.short_url).catch(() => {})
  return { ok: true, url: r.data.short_url, product, message: buildPaymentCardMessage(product, r.data.short_url), linkRowId: rowId }
}

/**
 * Razorpay webhook for one owner. Order: owner exists with a webhook secret -> HMAC over the raw body (constant time) ->
 * event is payment_link.paid -> the link belongs to this owner -> mark paid ONCE -> tag, lead status, agent goal, event.
 * Returns an HTTP status and a small JSON body (no secrets, no payment details).
 */
export async function handlePaidWebhook(userId: string, rawBody: string, signature: string | null): Promise<{ status: number; body: Record<string, unknown> }> {
  if (!/^\d{1,20}$/.test(userId)) return { status: 404, body: { error: "Unknown account" } }
  const store = paymentsStore()
  let secret: string | null = null
  try {
    const s = await store.getSecrets(userId)
    secret = s.webhookSecretEnc ? decryptToken(s.webhookSecretEnc) : null
  } catch {
    secret = null
  }
  if (!secret) return { status: 404, body: { error: "Payments webhook is not set up for this account" } }
  if (!verifyWebhookSignature(rawBody, signature, secret)) return { status: 400, body: { error: "Invalid signature" } }

  const evt = parsePaymentLinkPaid(rawBody)
  if (evt === "ignore") return { status: 200, body: { ok: true, ignored: true } }
  if (!evt) return { status: 400, body: { error: "Malformed event" } }
  if (!paidEventBelongsTo(evt, userId)) return { status: 200, body: { ok: true, ignored: true } }

  const row = await store.markPaid(userId, evt)
  if (!row) {
    const known = await store.linkExists(userId, evt.linkId, evt.referenceId).catch(() => false)
    return { status: 200, body: { ok: true, ...(known ? { duplicate: true } : { ignored: true }) } }
  }
  // The row is now "paid" (source of truth). Follow-ups are best effort: a failure is logged, never un-pays the link.
  const uid = Number(userId)
  await addTagToContact(uid, row.igsid, PAID_TAG).catch(() => false)
  await store.markContactCustomer(userId, row.igsid).catch((e) => console.error("[payments] lead status failed:", (e as Error)?.message?.slice(0, 120)))
  await markGoalPaid(userId, row.igsid)
  await emitEvent(userId, "payment.paid", {
    igsid: row.igsid,
    product_key: row.product_key,
    product_name: row.product_name,
    amount_inr: (Number(row.amount_paise) || 0) / 100,
    amount_paid_inr: evt.amountPaid !== null ? evt.amountPaid / 100 : null,
    currency: "INR",
    source: row.source,
    automation_id: row.automation_id ?? null,
    media_id: row.media_id ?? null,
    razorpay_payment_link_id: evt.linkId,
    razorpay_payment_id: evt.paymentId,
  }, { eventId: `payment.paid:${userId}:${evt.linkId}` })
  // Revenue attribution (lib/revenue): credits the Reel / automation / source that produced this payment, so Analytics can
  // show revenue by automation. Idempotent on paymentId and never throws, so a replayed webhook counts the money once.
  await recordAttributedRevenue({
    userId,
    igsid: row.igsid,
    amountPaise: evt.amountPaid ?? (Number(row.amount_paise) || 0),
    currency: "INR",
    paymentId: evt.paymentId || evt.linkId,
    automationId: row.automation_id ?? null,
    mediaId: row.media_id ?? null,
    source: row.source ?? null,
  })
  return { status: 200, body: { ok: true } }
}
