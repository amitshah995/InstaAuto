/**
 * The goals store bound to the real database, plus the cron's due-list and the payment hook.
 * Who calls this: lib/agent/runtime.ts, lib/payments/service.ts, app/api/cron/agent-followups.
 * Kept apart from lib/agent/goals-store.ts so that file stays importable by unit tests (no "@/" imports).
 */
import { rawQuery } from "@/lib/supabase-server"
import { createGoalsStore } from "./goals-store.ts"

export const goalsStore = () => createGoalsStore(rawQuery)

/** Cross-account due list for the cron (bounded). Returns ids only. */
export async function listDueFollowups(limit: number): Promise<{ user_id: string; igsid: string }[]> {
  return rawQuery(
    `SELECT user_id::text AS user_id, igsid FROM agent_conversations
      WHERE followup_due_at IS NOT NULL AND followup_due_at <= now() AND followup_sent_at IS NULL
      ORDER BY followup_due_at ASC LIMIT $1`,
    [Math.max(1, Math.min(limit, 100))],
  )
}

/** Used by lib/payments/service.ts. Never throws (migration 52 may not be run yet). */
export async function markGoalPaid(userId: string | number, igsid: string): Promise<void> {
  await goalsStore().markGoalPaid(userId, igsid).catch(() => {})
}
