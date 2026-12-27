/**
 * recordAttributedRevenue: the ONE write path for attributed revenue (table revenue_events, migration 62).
 *
 * Who calls this:
 *  - The payment-links branch, when a Razorpay payment is captured (`payment.paid`): via lib/revenue/index.ts
 *    recordAttributedRevenue() or onPaymentPaid(). Contract (stable interface for that branch):
 *      recordAttributedRevenue({ userId, contactId, amountPaise, currency, paymentId, automationId?, mediaId?, source? })
 *    plus optional `igsid` when only Razorpay notes.igsid is known. Returns { ok, duplicate } and never throws.
 *  - app/api/revenue/route.ts POST ("Mark as paid" on a contact, method "manual").
 *  - tests/revenue-attribution.test.ts with a fake query function.
 * Guarantees:
 *  - Idempotent: payment_id is UNIQUE; a repeat call returns { ok: true, duplicate: true } and changes nothing.
 *  - Tenant isolation: the contact and automation are looked up WITH user_id = $1; ids from another account are
 *    ignored (stored as null), never linked.
 *  - Money stays integer paise.
 */
import { resolveAttribution, validateRevenueInput, type AttributionFacts, type RevenueInput } from "./attribution.ts"

export type QueryFn = <T = any>(text: string, values?: any[]) => Promise<T[]>

export type RecordResult = { ok: true; duplicate: boolean; id: string | null; sourceKind?: string } | { ok: false; error: string }

const missing = (e: unknown) => /does not exist|column/i.test((e as Error)?.message || "")

async function loadContact(q: QueryFn, userId: string, contactId: string | null, igsid: string | null) {
  if (!contactId && !igsid) return null
  const where = contactId ? `c.id::text=$2` : `c.igsid=$2`
  const key = contactId ?? igsid
  try {
    const rows = await q(
      `SELECT c.id::text AS id, c.igsid, c.custom_fields, c.lead_media_id,
              (SELECT a.media_id FROM agent_conversations a WHERE a.user_id=$1 AND a.igsid=c.igsid LIMIT 1) AS agent_media_id
         FROM contacts c WHERE c.user_id=$1 AND ${where} LIMIT 1`,
      [userId, key],
    )
    return rows[0] ?? null
  } catch (e) {
    if (!missing(e)) throw e
    // Before migration 31 there is no agent table / lead_media_id column.
    const rows = await q(`SELECT c.id::text AS id, c.igsid, c.custom_fields, NULL::text AS lead_media_id, NULL::text AS agent_media_id FROM contacts c WHERE c.user_id=$1 AND ${where} LIMIT 1`, [userId, key])
    return rows[0] ?? null
  }
}

async function loadAutomation(q: QueryFn, userId: string, id: string | null) {
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return null
  const rows = await q(`SELECT id::text AS id, trigger_source, specific_media_id FROM automations WHERE user_id=$1 AND id::text=$2`, [userId, id])
  return rows[0] ? { id: rows[0].id, triggerSource: rows[0].trigger_source ?? null, mediaId: rows[0].specific_media_id ?? null } : null
}

export function createRevenueRecorder(q: QueryFn) {
  return async function recordAttributedRevenue(
    input: RevenueInput,
    opts: { method?: "razorpay" | "manual" | "other"; note?: string | null; createdBy?: string | null; paidAt?: string | null } = {},
  ): Promise<RecordResult> {
    const v = validateRevenueInput(input)
    if (!v.ok) return v
    const x = v.value
    try {
      const contact = await loadContact(q, x.userId, x.contactId, x.igsid)
      const cf = contact?.custom_fields && typeof contact.custom_fields === "object" ? contact.custom_fields : {}
      const facts: AttributionFacts = {
        contactSource: typeof cf.source === "string" ? cf.source : null,
        givenAutomation: await loadAutomation(q, x.userId, x.automationId),
        lastAutomation: x.automationId ? null : await loadAutomation(q, x.userId, typeof cf.last_automation_id === "string" ? cf.last_automation_id : null),
        agentMediaId: contact ? contact.agent_media_id ?? null : null,
        leadMediaId: contact?.lead_media_id ?? null,
      }
      const a = resolveAttribution(x, facts)
      const paidAt = opts.paidAt && !Number.isNaN(Date.parse(opts.paidAt)) ? new Date(opts.paidAt).toISOString() : null
      const rows = await q(
        `INSERT INTO revenue_events (user_id, contact_id, igsid, payment_id, amount_paise, currency, automation_id, media_id, source, source_kind, method, note, created_by, paid_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13, COALESCE($14::timestamptz, now()))
         ON CONFLICT (payment_id) DO NOTHING
         RETURNING id::text AS id`,
        [
          x.userId, contact?.id ?? null, contact?.igsid ?? x.igsid, x.paymentId, x.amountPaise, x.currency, a.automationId, a.mediaId, a.source,
          a.sourceKind, opts.method ?? "razorpay", opts.note ? String(opts.note).slice(0, 200) : null, opts.createdBy ?? null, paidAt,
        ],
      )
      if (!rows.length) return { ok: true, duplicate: true, id: null }
      return { ok: true, duplicate: false, id: rows[0].id, sourceKind: a.sourceKind }
    } catch (e) {
      const msg = (e as Error)?.message || ""
      console.error("[revenue] record failed:", msg.slice(0, 200))
      return { ok: false, error: /revenue_events/.test(msg) ? "Revenue tracking is not set up yet (run migration 62)." : "Could not record the payment." }
    }
  }
}

/**
 * Optional helper for the DM send path: remember the last automation that messaged a person, so payments without an
 * explicit automation id can still be credited. Stored in contacts.custom_fields (no migration). Never throws.
 * Not wired yet: app/api/instagram/webhook/route.ts is owned by another branch; calling this after a successful send
 * is a one-line follow-up.
 */
export async function noteAutomationTouch(q: QueryFn, userId: string | number, igsid: string, automationId: string): Promise<void> {
  try {
    await q(
      `UPDATE contacts SET custom_fields = COALESCE(custom_fields,'{}'::jsonb) || jsonb_build_object('last_automation_id', $3::text), updated_at=now()
        WHERE user_id=$1 AND igsid=$2`,
      [userId, igsid, automationId],
    )
  } catch {
    /* best effort */
  }
}
