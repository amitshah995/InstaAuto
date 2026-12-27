import { type NextRequest, NextResponse } from "next/server"
import { isServiceAuthorized } from "@/lib/security/service-auth"
import { processOutbound } from "@/lib/outbound/worker"
import { advanceRewindRuns } from "@/lib/rewind/runner"

export const maxDuration = 60

/**
 * Outbound queue worker endpoint (Growth A, feature 2).
 *   GET /api/cron/outbound   with   Authorization: Bearer <CRON_SECRET>
 * Who calls it: an every-minute pinger (Vercel Hobby only allows daily crons, see docs/SCHEDULER.md) or Vercel Cron on Pro.
 * Each call sends a bounded batch of due jobs from outbound_queue within each account's pacing budget, then advances
 * running Rewind scans (lib/rewind/runner.ts). The secret is compared in constant time (lib/security/service-auth.ts) and
 * the route refuses everyone when CRON_SECRET is not set.
 */
export async function GET(request: NextRequest) {
  if (!isServiceAuthorized(request.headers)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  try {
    // Scan first (it only queues), then send: a fresh Rewind page goes out in the same call when there is budget.
    const rewind = await advanceRewindRuns().catch((e) => ({ error: String(e?.message || e) }))
    const outbound = await processOutbound({ budgetMs: 30_000 })
    return NextResponse.json({ outbound, rewind })
  } catch (e: any) {
    console.error("[outbound] run failed:", e?.message)
    return NextResponse.json({ error: "Outbound worker failed" }, { status: 500 })
  }
}
