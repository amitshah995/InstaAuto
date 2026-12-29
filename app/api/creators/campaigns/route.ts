/**
 * GET /api/creators/campaigns: open campaigns for a creator, with a match score against their profile.
 * Who calls it: components/creators/CreatorPortal.tsx (Campaigns tab).
 */
import { type NextRequest, NextResponse } from "next/server"
import { matchScore } from "@/lib/creators/scoring"
import { creatorsFailure, creatorsStore, sessionUser } from "@/lib/creators/service"

export async function GET(request: NextRequest) {
  const u = sessionUser(request)
  if (!u.ok) return u.res
  try {
    const store = creatorsStore()
    const [profile, campaigns] = await Promise.all([store.getProfile(u.userId), store.listOpenCampaigns(u.userId)])
    const out = campaigns.map((k) => {
      const m = profile
        ? matchScore({ niches: profile.niches, city: profile.city, languages: profile.languages, contentTypes: profile.contentTypes, followers: profile.followers, engagementPct: profile.engagementPct, bio: profile.bio, ratesSet: profile.rateReelPaise !== null || profile.ratePostPaise !== null }, k)
        : null
      return { ...k, match: m }
    })
    out.sort((a, b) => (b.match?.score ?? 0) - (a.match?.score ?? 0))
    return NextResponse.json({ campaigns: out, hasProfile: !!profile, termsAccepted: !!profile?.termsAcceptedAt })
  } catch (e) {
    return creatorsFailure("campaigns GET", e)
  }
}
