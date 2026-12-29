/**
 * /api/creators/me/payouts: payments brands have recorded for this creator.
 *  GET  -> { payouts, totals: { receivedPaise, pendingPaise } }  (pending = agreed fees on approved/posted/completed work not yet recorded)
 *  POST -> { payoutId } the creator confirms the money arrived.
 */
import { type NextRequest, NextResponse } from "next/server"
import { requireRole } from "@/lib/roles/require-role"
import { PAYABLE } from "@/lib/creators/model"
import { creatorsFailure, creatorsStore, sessionUser } from "@/lib/creators/service"

export async function GET(request: NextRequest) {
  const u = sessionUser(request)
  if (!u.ok) return u.res
  try {
    const store = creatorsStore()
    const [payouts, collabs] = await Promise.all([store.payoutsForCreator(u.userId), store.listCollabsForCreator(u.userId)])
    const paidByCollab = new Map<string, number>()
    for (const p of payouts) paidByCollab.set(p.collabId, (paidByCollab.get(p.collabId) ?? 0) + p.amountPaise)
    const receivedPaise = payouts.reduce((s, p) => s + p.amountPaise, 0)
    const pendingPaise = collabs
      .filter((c) => PAYABLE.has(c.status))
      .reduce((s, c) => s + Math.max(0, (c.agreedPaise ?? c.campaign.payPaise) - (paidByCollab.get(c.id) ?? 0)), 0)
    return NextResponse.json({ payouts, totals: { receivedPaise, pendingPaise } })
  } catch (e) {
    return creatorsFailure("me/payouts GET", e)
  }
}

export async function POST(request: NextRequest) {
  const role = await requireRole(request, "content.write")
  if (!role.ok) return role.res
  const u = sessionUser(request)
  if (!u.ok) return u.res
  const body = await request.json().catch(() => ({}))
  if (typeof body?.payoutId !== "string" || !/^[0-9a-f-]{36}$/i.test(body.payoutId)) return NextResponse.json({ error: "Unknown payment" }, { status: 400 })
  try {
    const ok = await creatorsStore().confirmPayout(u.userId, body.payoutId)
    return ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Unknown payment" }, { status: 404 })
  } catch (e) {
    return creatorsFailure("me/payouts POST", e)
  }
}
