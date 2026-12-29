/**
 * GET /api/studio: Celra AI Studio overview for the signed-in account: recent jobs (open ones are checked with the
 * provider first, up to three), saved scripts, this month's usage and limits, and whether the services are set up.
 */
import { type NextRequest, NextResponse } from "next/server"
import { sessionUser } from "@/lib/creators/service"
import { falConfigured } from "@/lib/studio/fal"
import { monthlyLimits } from "@/lib/studio/model"
import { publicJob, refreshJob, studioStore } from "@/lib/studio/service"

export const maxDuration = 60

export async function GET(request: NextRequest) {
  const u = sessionUser(request)
  if (!u.ok) return u.res
  try {
    const store = studioStore()
    for (const id of (await store.openJobs(u.userId)).slice(0, 3)) await refreshJob(u.userId, id)
    const [jobs, scripts, usedImages, usedVideos] = await Promise.all([
      store.list(u.userId, { savedOnly: request.nextUrl.searchParams.get("saved") === "1" }), store.listScripts(u.userId),
      store.countThisMonth(u.userId, "image"), store.countThisMonth(u.userId, "video"),
    ])
    return NextResponse.json({
      jobs: jobs.map(publicJob), scripts,
      usage: { image: usedImages, video: usedVideos }, limits: monthlyLimits(),
      configured: { media: falConfigured(), scripts: !!process.env.ANTHROPIC_API_KEY },
    })
  } catch (e) {
    const msg = (e as Error)?.message || ""
    console.error("[studio] GET:", msg.slice(0, 200))
    return NextResponse.json({ error: /studio_(jobs|scripts)/.test(msg) ? "AI Studio is not set up yet (run migration 71)." : "Something went wrong. Please try again." }, { status: 500 })
  }
}
