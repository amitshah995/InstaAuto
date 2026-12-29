/**
 * /api/creators/brand/campaigns/[id] (brand side)
 *  GET    -> { campaign, collabs (with creator card, latest draft and its file URL), payouts, totals }
 *  PUT    -> update the campaign
 *  PATCH  -> { status: "draft" | "open" | "closed" }. Opening needs a brief and the ad disclosure.
 *  DELETE -> only while no creator has an active collaboration on it
 */
import { type NextRequest, NextResponse } from "next/server"
import { requireRole } from "@/lib/roles/require-role"
import { PAYABLE, sanitizeCampaign } from "@/lib/creators/model"
import { CREATOR_BUCKET, publicUrl } from "@/lib/storage/bucket"
import { creatorsFailure, creatorsStore, sessionUser } from "@/lib/creators/service"

const isUuid = (s: string) => /^[0-9a-f-]{36}$/i.test(s)
const notFound = () => NextResponse.json({ error: "Unknown campaign" }, { status: 404 })

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const u = sessionUser(request)
  if (!u.ok) return u.res
  const { id } = await params
  if (!isUuid(id)) return notFound()
  try {
    const store = creatorsStore()
    const campaign = await store.getCampaignForBrand(u.userId, id)
    if (!campaign) return notFound()
    const [collabs, payouts] = await Promise.all([store.listCollabsForCampaign(u.userId, id), store.payoutsForCampaign(u.userId, id)])
    const latest = await store.latestSubmissions(collabs.map((c) => c.id))
    const paid = new Map<string, number>()
    for (const p of payouts) paid.set(p.collabId, (paid.get(p.collabId) ?? 0) + p.amountPaise)
    const rows = collabs.map((c) => {
      const sub = latest[c.id]
      return { ...c, paidPaise: paid.get(c.id) ?? 0, latestDraft: sub ? { ...sub, mediaUrl: publicUrl(CREATOR_BUCKET, sub.mediaPath) } : null }
    })
    const totals = {
      agreedPaise: rows.filter((r) => PAYABLE.has(r.status) || r.status === "accepted" || r.status === "draft_submitted" || r.status === "changes_requested").reduce((s, r) => s + (r.agreedPaise ?? 0), 0),
      paidPaise: payouts.reduce((s, p) => s + p.amountPaise, 0),
      clicks: rows.reduce((s, r) => s + r.clicks, 0),
      posted: rows.filter((r) => r.status === "posted" || r.status === "completed").length,
    }
    return NextResponse.json({ campaign, collabs: rows, payouts, totals })
  } catch (e) {
    return creatorsFailure("brand campaign GET", e)
  }
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const role = await requireRole(request, "content.write")
  if (!role.ok) return role.res
  const u = sessionUser(request)
  if (!u.ok) return u.res
  const { id } = await params
  if (!isUuid(id)) return notFound()
  const c = sanitizeCampaign(await request.json().catch(() => ({})))
  if (!c.ok) return NextResponse.json({ error: c.error }, { status: 400 })
  try {
    return (await creatorsStore().updateCampaign(u.userId, id, c.value)) ? NextResponse.json({ ok: true }) : notFound()
  } catch (e) {
    return creatorsFailure("brand campaign PUT", e)
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const role = await requireRole(request, "content.write")
  if (!role.ok) return role.res
  const u = sessionUser(request)
  if (!u.ok) return u.res
  const { id } = await params
  if (!isUuid(id)) return notFound()
  const body = await request.json().catch(() => ({}))
  const status = body?.status
  if (!["draft", "open", "closed"].includes(status)) return NextResponse.json({ error: "Unknown status" }, { status: 400 })
  try {
    const store = creatorsStore()
    const campaign = await store.getCampaignForBrand(u.userId, id)
    if (!campaign) return notFound()
    if (status === "open") {
      if (!campaign.briefSummary.trim()) return NextResponse.json({ error: "Write the brief before opening the campaign." }, { status: 400 })
      if (!campaign.disclosure.trim()) return NextResponse.json({ error: "Set the ad disclosure (for example #ad) before opening." }, { status: 400 })
    }
    await store.setCampaignStatus(u.userId, id, status)
    return NextResponse.json({ ok: true })
  } catch (e) {
    return creatorsFailure("brand campaign PATCH", e)
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const role = await requireRole(request, "content.write")
  if (!role.ok) return role.res
  const u = sessionUser(request)
  if (!u.ok) return u.res
  const { id } = await params
  if (!isUuid(id)) return notFound()
  try {
    return (await creatorsStore().deleteCampaign(u.userId, id))
      ? NextResponse.json({ ok: true })
      : NextResponse.json({ error: "Creators are already working on this campaign. Close it instead." }, { status: 409 })
  } catch (e) {
    return creatorsFailure("brand campaign DELETE", e)
  }
}
