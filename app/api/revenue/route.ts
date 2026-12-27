/**
 * Revenue attribution API.
 *
 *  GET  ?days=7|30|90 (default 30) or ?from=YYYY-MM-DD&to=YYYY-MM-DD
 *       -> totals, revenue by automation (with DMs sent and DM -> paid conversion), by Reel, by source, recent payments,
 *          and short insights. Role: dashboard.read.
 *  POST { contactId, amount: "499.50", note?, automationId?, paidAt? } -> "Mark as paid" for a contact (manual payment).
 *       Role: contacts.write. Stored through recordAttributedRevenue (same attribution as online payments).
 *
 * Who calls this: components/revenue/RevenuePanel.tsx (Analytics), components/revenue/InsightsCard.tsx (dashboard
 * home), components/revenue/MarkPaidButton.tsx (Contacts). Scoped to the signed session's account.
 */
import crypto from "crypto"
import { type NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { rawQuery } from "@/lib/supabase-server"
import { requireRole } from "@/lib/roles/require-role"
import { rangeCounts } from "@/lib/analytics/range-counts"
import { revenueAnalyticsData } from "@/lib/revenue/queries"
import { buildInsights, rupeesToPaise, summarizeRevenue } from "@/lib/revenue/attribution"
import { recordAttributedRevenue } from "@/lib/revenue"
import { parseDateRange } from "@/lib/mcp/tools"

function rangeFrom(sp: URLSearchParams): { from: string; to: string; days: number } | { error: string } {
  const f = sp.get("from")
  const t = sp.get("to")
  if (f && t) {
    const r = parseDateRange(f, t)
    if ("error" in r) return r
    return { ...r, days: Math.round((Date.parse(t) - Date.parse(f)) / 86_400_000) + 1 }
  }
  const days = [7, 30, 90, 365].includes(Number(sp.get("days"))) ? Number(sp.get("days")) : 30
  const to = new Date()
  const from = new Date(to.getTime() - (days - 1) * 86_400_000)
  return { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10), days }
}

export async function GET(request: NextRequest) {
  const guard = await requireRole(request, "dashboard.read")
  if (!guard.ok) return guard.res
  if (!guard.userId) return NextResponse.json({ error: "Not authenticated" }, { status: 401 })
  const range = rangeFrom(request.nextUrl.searchParams)
  if ("error" in range) return NextResponse.json({ error: range.error }, { status: 400 })
  try {
    const [data, counts] = await Promise.all([revenueAnalyticsData(rawQuery, guard.userId, range.from, range.to), rangeCounts(rawQuery, guard.userId, range.from, range.to)])
    const summary = summarizeRevenue({ rows: data.rows, sentByAutomation: data.sent, automations: data.autos, dmsSent: counts.dmsSent })
    return NextResponse.json({
      ...range,
      currency: "INR",
      ...summary,
      recent: data.recent.map((r: any) => ({ ...r, amount_paise: Number(r.amount_paise) })),
      insights: buildInsights(summary, range.days),
    })
  } catch (e) {
    console.error("[revenue] GET", ((e as Error)?.message || "").slice(0, 200))
    return NextResponse.json({ error: "Could not load revenue." }, { status: 500 })
  }
}

const Body = z.object({
  contactId: z.string().uuid(),
  amount: z.union([z.string().max(20), z.number()]),
  note: z.string().max(200).optional(),
  automationId: z.string().uuid().optional(),
  paidAt: z.string().max(40).optional(),
})

export async function POST(request: NextRequest) {
  const guard = await requireRole(request, "contacts.write")
  if (!guard.ok) return guard.res
  if (!guard.userId) return NextResponse.json({ error: "Not authenticated" }, { status: 401 })
  const parsed = Body.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 })
  const amountPaise = rupeesToPaise(parsed.data.amount)
  if (amountPaise === null) return NextResponse.json({ error: "Enter an amount in rupees, like 499 or 499.50." }, { status: 400 })
  const paidAt = parsed.data.paidAt && !Number.isNaN(Date.parse(parsed.data.paidAt)) && Date.parse(parsed.data.paidAt) <= Date.now() + 60_000 ? parsed.data.paidAt : null
  // The contact must belong to this account: recordAttributedRevenue looks it up with user_id first; check here too so
  // the person gets a clear error instead of an unlinked payment.
  const [c] = await rawQuery(`SELECT id FROM contacts WHERE user_id=$1 AND id::text=$2`, [guard.userId, parsed.data.contactId]).catch(() => [])
  if (!c) return NextResponse.json({ error: "Contact not found" }, { status: 404 })
  const r = await recordAttributedRevenue(
    { userId: guard.userId, contactId: parsed.data.contactId, amountPaise, currency: "INR", paymentId: `manual_${crypto.randomUUID()}`, automationId: parsed.data.automationId ?? null },
    { method: "manual", note: parsed.data.note ?? null, createdBy: guard.selfId, paidAt },
  )
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 500 })
  return NextResponse.json({ ok: true, id: r.id, amountPaise, sourceKind: r.sourceKind })
}
