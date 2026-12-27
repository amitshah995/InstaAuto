/**
 * GET /api/cron/agent-followups   with   Authorization: Bearer <CRON_SECRET>
 * Sends the AI Sales Agent's ONE automatic follow-up to people who went quiet, in a bounded batch (25 per call, 40s budget).
 * Who calls it: an external pinger / Vercel Cron, like /api/cron/process-scheduled (every 5-15 minutes is enough).
 * Rules (lib/agent/goals.ts followupDecision, unit-tested): only inside Instagram's 24h window, at most once per conversation,
 * never after a handoff, a human taking over, an opt-out message, a reached goal, or when the person already replied.
 * The text is fixed (owner text or a default with the automation disclosure): no model call, no extra AI cost. The DM is
 * metered like every other DM (sendSteps reserves one and releases it on failure).
 */
import { type NextRequest, NextResponse } from "next/server"
import { isServiceAuthorized } from "@/lib/security/service-auth"
import { getSupabaseServerClient, rawQuery } from "@/lib/supabase-server"
import { sendSteps } from "@/lib/messaging/send-steps"
import { goalsStore, listDueFollowups } from "@/lib/agent/goals-db"
import { followupDecision, followupMessage, isGoal, DEFAULT_GOAL } from "@/lib/agent/goals"
import { threadBlocked } from "@/lib/handover/store"

export const maxDuration = 60
export const dynamic = "force-dynamic"
const BATCH = 25
const BUDGET_MS = 40_000

const ts = (v: unknown) => (v ? Date.parse(String(v)) : NaN)
const orNull = (n: number) => (Number.isFinite(n) ? n : null)

export async function GET(request: NextRequest) {
  if (!isServiceAuthorized(request.headers)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const started = Date.now()
  const summary = { due: 0, sent: 0, skipped: 0, failed: 0 }
  let due: { user_id: string; igsid: string }[]
  try {
    due = await listDueFollowups(BATCH)
  } catch (e) {
    console.error("[followups] list failed:", (e as Error)?.message?.slice(0, 120))
    return NextResponse.json({ error: "Follow-ups are not set up (run migration 52)" }, { status: 500 })
  }
  summary.due = due.length
  const gs = goalsStore()
  const supabase = await getSupabaseServerClient()
  for (const row of due) {
    if (Date.now() - started > BUDGET_MS) break
    try {
      const [facts, settings] = await Promise.all([gs.followupFacts(row.user_id, row.igsid), gs.getSettings(row.user_id)])
      if (!facts) { summary.skipped++; continue }
      const decision = followupDecision({
        enabled: settings.followupEnabled,
        now: Date.now(),
        dueAt: orNull(ts(facts.followup_due_at)),
        scheduledAt: orNull(ts(facts.followup_set_at)),
        sentAt: orNull(ts(facts.followup_sent_at)),
        status: String(facts.status),
        goalStatus: facts.goal_status ?? null,
        humanHandled: facts.human_handled === true,
        lastInboundAt: orNull(ts(facts.last_inbound_at)),
        lastInboundText: facts.last_inbound_text ?? null,
        // Meta handover: another app owns this chat -> no automatic follow-up (fails open without migration 40).
        ownedElsewhere: await threadBlocked(row.user_id, row.igsid),
      })
      if (!decision.send) {
        if (decision.final) await gs.clearFollowup(row.user_id, row.igsid)
        summary.skipped++
        continue
      }
      // Claim first (atomic): a parallel run or a retry can never send it twice.
      if (!(await gs.claimFollowup(row.user_id, row.igsid))) { summary.skipped++; continue }
      const { data: user } = await supabase.from("users").select("*").eq("id", row.user_id).single()
      if (!user?.access_token || user.access_token === "REVOKED") { summary.failed++; continue }
      const text = followupMessage(isGoal(facts.goal) ? facts.goal : DEFAULT_GOAL, settings.followupText)
      const windowUntil = new Date(Number(ts(facts.last_inbound_at)) + 24 * 3600 * 1000)
      const r = await sendSteps(user.access_token, { id: row.igsid }, row.igsid, { message: text }, { userId: Number(row.user_id), windowUntil })
      if (r.ok) {
        summary.sent++
        if (facts.conv_id !== null && facts.conv_id !== undefined) {
          await rawQuery(
            `INSERT INTO messages (id, conversation_id, user_id, sender_id, sender_username, content, is_from_instagram) VALUES ($1,$2,$3,$4,$5,$6,FALSE)`,
            [r.results[0]?.messageId || `mid_followup_${Date.now()}_${Math.random()}`, facts.conv_id, row.user_id, user.business_account_id, user.username, text],
          ).catch(() => {})
        }
      } else summary.failed++
    } catch (e) {
      summary.failed++
      console.error("[followups] row failed:", (e as Error)?.message?.slice(0, 120))
    }
  }
  return NextResponse.json(summary)
}
