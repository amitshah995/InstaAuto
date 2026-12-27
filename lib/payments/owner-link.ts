/**
 * Pure pieces of the owner-keys payment link flow: the on/off gate, the reference id, the Razorpay request body, the DM card,
 * and the parsing of the `payment_link.paid` webhook. No network, no database.
 *
 * Who calls this: lib/payments/service.ts (send time and webhook), app/api/payments/* routes, tests/payments-owner.test.ts.
 * Why separate: everything that decides money (which amount, which reference, whether an event counts as paid) is in code
 * that runs without Razorpay, so it is tested.
 *
 * Razorpay docs checked 2026-12-27:
 *  - Create link: https://razorpay.com/docs/api/payments/payment-links/create-standard/ (POST /v1/payment_links, basic auth
 *    key_id:key_secret, amount in paise (INR min 100), reference_id max 40 chars and unique per link, description max 2048,
 *    expire_by at least 15 minutes ahead, notes up to 15 pairs of max 256 chars, response has id + short_url + status).
 *  - Webhook: https://razorpay.com/docs/webhooks/payment-links/ (event "payment_link.paid"; payload.payment_link.entity has
 *    id, reference_id, status "paid", amount_paid, notes; payload.payment.entity has the payment id). Signature: HMAC-SHA256
 *    of the RAW body with the webhook secret, header X-Razorpay-Signature (https://razorpay.com/docs/webhooks/validate-test/).
 * Celra never sees card or UPI details: the person pays on Razorpay's own page.
 */
import crypto from "node:crypto"
import { CARD_BUTTON_TITLE_MAX, CARD_SUBTITLE_MAX, CARD_TITLE_MAX, toGenericTemplateMessage } from "../messaging/cards.ts"
import { formatInr, type Product } from "./products.ts"

/** Owner-keys links are off unless the server sets PAYMENT_LINKS_ENABLED=1 (same switch as the older "Pay" button). */
export function ownerPaymentLinksEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.PAYMENT_LINKS_ENABLED === "1"
}

/** Unique per link, <= 40 chars, only [a-z0-9_]. The payment_links row (contact + automation) is found by it. */
export function newReferenceId(random: () => string = () => crypto.randomBytes(12).toString("hex")): string {
  return `cel_${random().replace(/[^a-z0-9]/gi, "").toLowerCase()}`.slice(0, 40)
}

export const LINK_TTL_SECONDS = 7 * 24 * 3600

export interface OwnerLinkRequest {
  amount: number
  currency: "INR"
  accept_partial: false
  description: string
  reference_id: string
  expire_by: number
  notify: { sms: false; email: false }
  reminder_enable: false
  notes: Record<string, string>
}

/** The body for POST /v1/payment_links. The amount always comes from the stored product, never from a message. */
export function buildOwnerLinkRequest(p: {
  product: Pick<Product, "key" | "name" | "amountPaise" | "description">
  referenceId: string
  userId: string | number
  igsid: string
  source: "rule" | "flow" | "agent"
  nowMs?: number
}): OwnerLinkRequest | null {
  if (!Number.isInteger(p.product.amountPaise) || p.product.amountPaise < 100) return null
  if (!/^[a-z0-9_]{1,40}$/.test(p.referenceId)) return null
  const now = p.nowMs ?? Date.now()
  const desc = [p.product.name, p.product.description].filter(Boolean).join(" - ").replace(/\s+/g, " ").trim().slice(0, 200) || "Payment"
  const cap = (v: string) => v.slice(0, 256)
  return {
    amount: p.product.amountPaise,
    currency: "INR",
    accept_partial: false,
    description: desc,
    reference_id: p.referenceId,
    expire_by: Math.floor(now / 1000) + LINK_TTL_SECONDS,
    notify: { sms: false, email: false },
    reminder_enable: false,
    notes: { celra_user_id: cap(String(p.userId)), igsid: cap(p.igsid), product_key: cap(p.product.key), source: p.source },
  }
}

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s)

/** The DM: one generic-template card with a "Pay ₹499" button that opens Razorpay's hosted page. */
export function buildPaymentCardMessage(product: Pick<Product, "name" | "amountPaise" | "description">, url: string) {
  const price = formatInr(product.amountPaise)
  const subtitle = product.description ? `${price} · ${product.description}` : `${price} · Secure payment by Razorpay`
  const button = cut(`Pay ${price}`, CARD_BUTTON_TITLE_MAX)
  return toGenericTemplateMessage([{ title: cut(product.name, CARD_TITLE_MAX), subtitle: cut(subtitle, CARD_SUBTITLE_MAX), buttons: [{ type: "web_url", url, title: button }] }])
}

export interface PaidEvent {
  linkId: string
  referenceId: string | null
  paymentId: string | null
  amountPaid: number | null
  notes: Record<string, string>
}

/**
 * Reads a VERIFIED webhook body. Returns the paid link, "ignore" for any other event, or null when the body is not a
 * usable payment_link.paid (missing link id, status not paid).
 */
export function parsePaymentLinkPaid(rawBody: string): PaidEvent | "ignore" | null {
  let evt: any
  try {
    evt = JSON.parse(rawBody)
  } catch {
    return null
  }
  if (evt?.event !== "payment_link.paid") return "ignore"
  const link = evt?.payload?.payment_link?.entity
  const pay = evt?.payload?.payment?.entity
  if (!link || typeof link.id !== "string" || !/^plink_[A-Za-z0-9]{1,40}$/.test(link.id)) return null
  if (link.status !== undefined && link.status !== "paid") return null
  const notesRaw = link.notes && typeof link.notes === "object" && !Array.isArray(link.notes) ? link.notes : {}
  const notes: Record<string, string> = {}
  for (const [k, v] of Object.entries(notesRaw)) if (typeof v === "string" || typeof v === "number") notes[k] = String(v).slice(0, 256)
  return {
    linkId: link.id,
    referenceId: typeof link.reference_id === "string" && link.reference_id ? link.reference_id.slice(0, 40) : null,
    paymentId: typeof pay?.id === "string" ? pay.id.slice(0, 64) : null,
    amountPaid: Number.isFinite(Number(link.amount_paid)) ? Number(link.amount_paid) : Number.isFinite(Number(pay?.amount)) ? Number(pay.amount) : null,
    notes,
  }
}

/**
 * What a verified, first-time `payment_link.paid` records as attributed revenue (lib/revenue). Pure, so it is tested.
 *  - amount: what Razorpay says was paid when it is a positive whole number of paise, else the link's stored amount.
 *  - source: NOT the link's send path (rule / flow / agent). Revenue `source` is the contact's first touch (ad:..., ref:...),
 *    which lib/revenue reads from the contact when this is null. Passing "rule" here would hide the ad / ref link.
 *  - payment id: Razorpay's payment id (globally unique, the idempotency key), else the link id.
 */
export function paidRevenueInput(
  userId: string,
  row: { igsid: string; amount_paise: unknown; automation_id?: string | null; media_id?: string | null },
  evt: Pick<PaidEvent, "linkId" | "paymentId" | "amountPaid">,
) {
  const paid = evt.amountPaid
  const amountPaise = typeof paid === "number" && Number.isSafeInteger(paid) && paid > 0 ? paid : Number(row.amount_paise) || 0
  return {
    userId,
    igsid: row.igsid,
    amountPaise,
    currency: "INR",
    paymentId: evt.paymentId || evt.linkId,
    automationId: row.automation_id ?? null,
    mediaId: row.media_id ?? null,
    source: null,
  }
}

/** A webhook for owner A must never settle a link of owner B: the note we attached must match the URL's account. */
export function paidEventBelongsTo(evt: PaidEvent, userId: string): boolean {
  const owner = evt.notes.celra_user_id
  return owner === undefined || owner === String(userId)
}

/** Masks a key id for the dashboard: rzp_live_AbCd... -> rzp_live_…WxYz. The secret is never shown at all. */
export function maskKeyId(keyId: string | null | undefined): string | null {
  if (!keyId) return null
  const m = /^(rzp_(?:live|test)_)(.*)$/.exec(keyId)
  const tail = keyId.slice(-4)
  return m ? `${m[1]}…${tail}` : `…${tail}`
}

/** Shape check for the owner's key id (Razorpay ids look like rzp_live_XXXXXXXXXXXXXX / rzp_test_...). */
export const isRazorpayKeyId = (v: unknown): v is string => typeof v === "string" && /^rzp_(live|test)_[A-Za-z0-9]{8,32}$/.test(v.trim())
export const isPlausibleSecret = (v: unknown): v is string => typeof v === "string" && v.trim().length >= 8 && v.trim().length <= 128 && !/\s/.test(v.trim())
