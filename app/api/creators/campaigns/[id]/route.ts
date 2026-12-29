/**
 * /api/creators/campaigns/[id] (creator side)
 *  GET  -> one campaign the creator may see (open, or one they are already on).
 *  POST -> apply: { pitch, quoteInr?, acceptTerms: true }. Needs a saved profile with the creator terms accepted.
 */
import { type NextRequest, NextResponse } from "next/server"
import { requireRole } from "@/lib/roles/require-role"
import { cleanText, inrToPaise } from "@/lib/creators/model"
import { matchScore } from "@/lib/creators/scoring"
import { creatorsFailure, creatorsStore, sessionUser } from "@/lib/creators/service"

const isUuid = (s: string) => /^[0-9a-f-]{36}$/i.test(s)

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const u = sessionUser(request)
  if (!u.ok) return u.res
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: "Unknown campaign" }, { status: 404 })
  try {
    const campaign = await creatorsStore().getCampaignForCreator(u.userId, id)
    return campaign ? NextResponse.json({ campaign }) : NextResponse.json({ error: "Unknown campaign" }, { status: 404 })
  } catch (e) {
    return creatorsFailure("campaign GET", e)
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const role = await requireRole(request, "content.write")
  if (!role.ok) return role.res
  const u = sessionUser(request)
  if (!u.ok) return u.res
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: "Unknown campaign" }, { status: 404 })
  const body = await request.json().catch(() => ({}))
  if (body?.acceptTerms !== true) return NextResponse.json({ error: "Please accept the campaign terms (brief, disclosure and usage rights)." }, { status: 400 })
  const quote = inrToPaise(body?.quoteInr)
  if (!quote.ok) return NextResponse.json({ error: quote.error }, { status: 400 })
  try {
    const store = creatorsStore()
    const profile = await store.getProfile(u.userId)
    if (!profile) return NextResponse.json({ error: "Create your creator profile first." }, { status: 400 })
    if (!profile.termsAcceptedAt) return NextResponse.json({ error: "Accept the creator terms in your profile first." }, { status: 400 })
    if (profile.status !== "active") return NextResponse.json({ error: "Your creator profile is paused." }, { status: 403 })
    const campaign = await store.getCampaignForCreator(u.userId, id)
    if (!campaign || campaign.status !== "open") return NextResponse.json({ error: "This campaign is not open." }, { status: 404 })
    const m = matchScore({ niches: profile.niches, city: profile.city, languages: profile.languages, contentTypes: profile.contentTypes, followers: profile.followers, engagementPct: profile.engagementPct, bio: profile.bio, ratesSet: profile.rateReelPaise !== null }, campaign)
    const r = await store.apply(u.userId, id, cleanText(body?.pitch, 1000), quote.paise, m.score)
    return r.ok ? NextResponse.json({ ok: true, id: r.id }) : NextResponse.json({ error: r.error }, { status: 409 })
  } catch (e) {
    return creatorsFailure("campaign apply", e)
  }
}
