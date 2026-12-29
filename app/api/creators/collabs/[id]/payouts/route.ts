/**
 * /api/creators/collabs/[id]/payouts (brand side). Money is sent outside Celra (UPI or bank); Celra keeps the record.
 *  GET  -> { upi, payoutName, payouts }: the creator's UPI id, decrypted, only for this brand's approved/posted/completed collaboration.
 *  POST -> { amountInr, method, reference, note?, paidOn? } records a payment the brand has made.
 * Both need settings.manage (owner and admins), because they deal with money and the creator's payment details.
 */
import { type NextRequest, NextResponse } from "next/server"
import { requireRole } from "@/lib/roles/require-role"
import { cleanText, inrToPaise } from "@/lib/creators/model"
import { creatorsFailure, creatorsStore, decryptUpi, sessionUser } from "@/lib/creators/service"

const METHODS = ["upi", "bank", "cash", "other"]

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const role = await requireRole(request, "settings.manage")
  if (!role.ok) return role.res
  const u = sessionUser(request)
  if (!u.ok) return u.res
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Unknown collaboration" }, { status: 404 })
  try {
    const store = creatorsStore()
    const d = await store.payoutDetailsForBrand(u.userId, id)
    if (!d) return NextResponse.json({ error: "Payment details show once the draft is approved." }, { status: 404 })
    const c = await store.getCollab(id)
    const payouts = c ? (await store.payoutsForCampaign(u.userId, c.campaignId)).filter((p) => p.collabId === id) : []
    return NextResponse.json({ upi: decryptUpi(d.upiEnc), payoutName: d.payoutName, payouts }, { headers: { "Cache-Control": "no-store" } })
  } catch (e) {
    return creatorsFailure("payout details", e)
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const role = await requireRole(request, "settings.manage")
  if (!role.ok) return role.res
  const u = sessionUser(request)
  if (!u.ok) return u.res
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Unknown collaboration" }, { status: 404 })
  const body = await request.json().catch(() => ({}))
  const amt = inrToPaise(body?.amountInr)
  if (!amt.ok) return NextResponse.json({ error: amt.error }, { status: 400 })
  if (!amt.paise || amt.paise < 100) return NextResponse.json({ error: "Enter the amount you paid (at least ₹1)." }, { status: 400 })
  const method = METHODS.includes(body?.method) ? body.method : "upi"
  const reference = cleanText(body?.reference, 80)
  if ((method === "upi" || method === "bank") && !reference) return NextResponse.json({ error: "Add the UTR or transaction id so the creator can match the payment." }, { status: 400 })
  const paidOn = /^\d{4}-\d{2}-\d{2}$/.test(String(body?.paidOn ?? "")) ? String(body.paidOn) : null
  try {
    const r = await creatorsStore().recordPayout(u.userId, id, { amountPaise: amt.paise, method, reference, note: cleanText(body?.note, 300), paidOn })
    return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.error }, { status: 409 })
  } catch (e) {
    return creatorsFailure("payout record", e)
  }
}
