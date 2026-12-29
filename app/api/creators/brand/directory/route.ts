/**
 * GET /api/creators/brand/directory?campaignId=&niche=&city=&minFollowers=&maxFollowers=&q=&offset=
 * Creators who chose to be listed, with stats from their own Instagram accounts. With campaignId (one of this brand's
 * campaigns) each creator gets a match score and the list is sorted by it. Never returns payment details.
 */
import { type NextRequest, NextResponse } from "next/server"
import { matchScore } from "@/lib/creators/scoring"
import { creatorsFailure, creatorsStore, sessionUser } from "@/lib/creators/service"

const intOrUndef = (v: string | null) => (v && /^\d{1,10}$/.test(v) ? Number(v) : undefined)

export async function GET(request: NextRequest) {
  const u = sessionUser(request)
  if (!u.ok) return u.res
  const sp = request.nextUrl.searchParams
  try {
    const store = creatorsStore()
    const campaignId = sp.get("campaignId")
    const campaign = campaignId && /^[0-9a-f-]{36}$/i.test(campaignId) ? await store.getCampaignForBrand(u.userId, campaignId) : null
    const creators = (await store.listCreators({
      niche: sp.get("niche")?.slice(0, 30) || undefined, city: sp.get("city")?.slice(0, 60) || undefined,
      minFollowers: intOrUndef(sp.get("minFollowers")), maxFollowers: intOrUndef(sp.get("maxFollowers")),
      q: sp.get("q")?.slice(0, 40) || undefined, offset: intOrUndef(sp.get("offset")), limit: 60,
    })).filter((c) => c.userId !== u.userId)
    const out = creators.map((c) => ({
      ...c,
      match: campaign ? matchScore({ niches: c.niches, city: c.city, languages: c.languages, contentTypes: c.contentTypes, followers: c.followers, engagementPct: c.engagementPct, bio: c.bio, ratesSet: c.rateReelPaise !== null }, campaign) : null,
    }))
    if (campaign) out.sort((a, b) => (b.match?.score ?? 0) - (a.match?.score ?? 0))
    return NextResponse.json({ creators: out })
  } catch (e) {
    return creatorsFailure("directory", e)
  }
}
