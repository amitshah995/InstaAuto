/** POST /api/creators/brand/campaigns/[id]/invite { creatorId }: invite a listed creator to this brand's campaign. */
import { type NextRequest, NextResponse } from "next/server"
import { requireRole } from "@/lib/roles/require-role"
import { matchScore } from "@/lib/creators/scoring"
import { overLimit } from "@/lib/rate-limit"
import { creatorsFailure, creatorsStore, sessionUser } from "@/lib/creators/service"

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const role = await requireRole(request, "content.write")
  if (!role.ok) return role.res
  const u = sessionUser(request)
  if (!u.ok) return u.res
  const { id } = await params
  const body = await request.json().catch(() => ({}))
  if (!/^[0-9a-f-]{36}$/i.test(id) || !/^\d{1,20}$/.test(String(body?.creatorId ?? ""))) return NextResponse.json({ error: "Unknown campaign or creator" }, { status: 400 })
  if (overLimit(`invite:${u.userId}`, 100, 60 * 60_000)) return NextResponse.json({ error: "Too many invites in an hour. Try again later." }, { status: 429 })
  try {
    const store = creatorsStore()
    const [campaign, profile] = await Promise.all([store.getCampaignForBrand(u.userId, id), store.getProfile(body.creatorId)])
    if (!campaign || !profile) return NextResponse.json({ error: "Unknown campaign or creator" }, { status: 404 })
    if (campaign.status === "closed") return NextResponse.json({ error: "This campaign is closed." }, { status: 409 })
    const m = matchScore({ niches: profile.niches, city: profile.city, languages: profile.languages, contentTypes: profile.contentTypes, followers: profile.followers, engagementPct: profile.engagementPct, bio: profile.bio, ratesSet: profile.rateReelPaise !== null }, campaign)
    const r = await store.invite(u.userId, id, body.creatorId, m.score)
    return r.ok ? NextResponse.json({ ok: true, id: r.id }) : NextResponse.json({ error: r.error }, { status: 409 })
  } catch (e) {
    return creatorsFailure("invite", e)
  }
}
