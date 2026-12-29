/**
 * GET /api/creators/me/collabs: the creator's collaborations, each with its campaign brief, the latest draft,
 * and the tracked link (/c/<code>) once the brand has accepted. Who calls it: components/creators/CreatorPortal.tsx.
 */
import { type NextRequest, NextResponse } from "next/server"
import { ACTIVE } from "@/lib/creators/model"
import { CREATOR_BUCKET, publicUrl } from "@/lib/storage/bucket"
import { creatorsFailure, creatorsStore, sessionUser } from "@/lib/creators/service"

export async function GET(request: NextRequest) {
  const u = sessionUser(request)
  if (!u.ok) return u.res
  try {
    const store = creatorsStore()
    const collabs = await store.listCollabsForCreator(u.userId)
    const latest = await store.latestSubmissions(collabs.map((c) => c.id))
    const origin = request.nextUrl.origin
    return NextResponse.json({
      collabs: collabs.map((c) => {
        const sub = latest[c.id]
        return {
          ...c,
          trackingUrl: c.trackingCode && ACTIVE.has(c.status) && c.campaign.landingUrl ? `${origin}/c/${c.trackingCode}` : null,
          latestDraft: sub ? { ...sub, mediaUrl: publicUrl(CREATOR_BUCKET, sub.mediaPath) } : null,
        }
      }),
    })
  } catch (e) {
    return creatorsFailure("me/collabs GET", e)
  }
}
