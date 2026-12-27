/**
 * Server entry points for revenue attribution (bound to the real database).
 *
 * Who calls this:
 *  - The payment-links branch on `payment.paid`: `await recordAttributedRevenue({...})` or `await onPaymentPaid(data)`.
 *  - app/api/revenue/route.ts ("Mark as paid").
 * Both never throw; they return { ok, duplicate } / { ok: false, error }.
 */
import { rawQuery } from "@/lib/supabase-server"
import { createRevenueRecorder } from "./record.ts"
import type { RevenueInput } from "./attribution.ts"

export type { RevenueInput } from "./attribution.ts"

const recorder = createRevenueRecorder(rawQuery)

/** Contract for other branches: see lib/revenue/record.ts. Idempotent on paymentId. */
export function recordAttributedRevenue(input: RevenueInput, opts?: Parameters<typeof recorder>[1]) {
  return recorder(input, opts)
}

/**
 * Adapter for the internal `payment.paid` event data. Accepts either our own field names or a Razorpay-shaped
 * payload: { user_id | userId, payment_id | paymentId | id, amount (paise) | amount_paise | amountPaise, currency,
 * contact_id?, igsid? | notes.igsid, automation_id?, media_id?, source?, paid_at? }. Unknown shapes return an error.
 */
export async function onPaymentPaid(data: Record<string, any>) {
  const notes = data?.notes && typeof data.notes === "object" ? data.notes : {}
  const amount = data.amountPaise ?? data.amount_paise ?? data.amount
  return recorder(
    {
      userId: data.userId ?? data.user_id ?? notes.user_id,
      contactId: data.contactId ?? data.contact_id ?? null,
      igsid: data.igsid ?? notes.igsid ?? null,
      amountPaise: typeof amount === "string" && /^\d+$/.test(amount) ? Number(amount) : amount,
      currency: data.currency ?? "INR",
      paymentId: data.paymentId ?? data.payment_id ?? data.id,
      automationId: data.automationId ?? data.automation_id ?? notes.automation_id ?? null,
      mediaId: data.mediaId ?? data.media_id ?? notes.media_id ?? null,
      source: data.source ?? null,
    },
    { method: "razorpay", paidAt: data.paid_at ?? data.paidAt ?? null },
  )
}
