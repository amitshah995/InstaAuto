/**
 * Database access for agent goals and the follow-up schedule (columns from migration 52). Every per-account statement has
 * user_id = $1 as its first parameter. The query function is injected so tests/agent-goals.test.ts checks that.
 *
 * Who calls this: lib/agent/runtime.ts (goal + follow-up after each turn), lib/payments/service.ts (markGoalPaid after a
 * verified payment), app/api/ai-agent/goals (settings), app/api/ai-agent/overview (conversion), app/api/cron/agent-followups.
 * Exception, documented: listDueFollowups() reads due rows across accounts (that is what a cron does); it returns only ids
 * and every following statement for a row is scoped by that row's user_id.
 */
import { DEFAULT_GOAL, FOLLOWUP_DEFAULT_MIN, clampFollowupDelay, cleanBookingUrl, isGoal, type Goal, type GoalConfig, type GoalConversionRow, type GoalStatus } from "./goals.ts"

export type QueryFn = <T = any>(text: string, values?: any[]) => Promise<T[]>

export interface GoalSettings { goal: Goal; bookingUrl: string | null; followupEnabled: boolean; followupDelayMin: number; followupText: string }
export const DEFAULT_GOAL_SETTINGS: GoalSettings = { goal: DEFAULT_GOAL, bookingUrl: null, followupEnabled: true, followupDelayMin: FOLLOWUP_DEFAULT_MIN, followupText: "" }

export function createGoalsStore(q: QueryFn) {
  return {
    async getSettings(userId: string | number): Promise<GoalSettings> {
      const rows = await q(`SELECT goal, booking_url, followup_enabled, followup_delay_min, followup_text FROM agent_settings WHERE user_id = $1`, [userId])
      const r = rows[0]
      if (!r) return { ...DEFAULT_GOAL_SETTINGS }
      return { goal: isGoal(r.goal) ? r.goal : DEFAULT_GOAL, bookingUrl: cleanBookingUrl(r.booking_url), followupEnabled: r.followup_enabled !== false, followupDelayMin: clampFollowupDelay(r.followup_delay_min ?? FOLLOWUP_DEFAULT_MIN), followupText: String(r.followup_text ?? "") }
    },
    async saveSettings(userId: string | number, s: GoalSettings) {
      await q(
        `INSERT INTO agent_settings (user_id, goal, booking_url, followup_enabled, followup_delay_min, followup_text) VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (user_id) DO UPDATE SET goal=$2, booking_url=$3, followup_enabled=$4, followup_delay_min=$5, followup_text=$6, updated_at=now()`,
        [userId, s.goal, s.bookingUrl, s.followupEnabled, s.followupDelayMin, s.followupText],
      )
    },
    async listReelGoals(userId: string | number): Promise<{ mediaId: string; title: string; goal: Goal | null; productKey: string | null }[]> {
      const rows = await q(`SELECT media_id, title, goal, goal_product_key FROM media_knowledge WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 100`, [userId])
      return rows.map((r: any) => ({ mediaId: r.media_id, title: r.title ?? "", goal: isGoal(r.goal) ? r.goal : null, productKey: r.goal_product_key ?? null }))
    },
    async setReelGoal(userId: string | number, mediaId: string, goal: Goal | null, productKey: string | null): Promise<boolean> {
      const rows = await q(`UPDATE media_knowledge SET goal=$3, goal_product_key=$4 WHERE user_id = $1 AND media_id = $2 RETURNING id`, [userId, mediaId, goal, productKey])
      return rows.length > 0
    },
    /** The goal for one Reel: its override, else the account default. */
    async goalFor(userId: string | number, mediaId: string | null): Promise<GoalConfig> {
      const s = await this.getSettings(userId)
      let goal = s.goal
      let productKey: string | null = null
      if (mediaId) {
        const rows = await q(`SELECT goal, goal_product_key FROM media_knowledge WHERE user_id = $1 AND media_id = $2`, [userId, mediaId])
        if (isGoal(rows[0]?.goal)) goal = rows[0].goal
        productKey = typeof rows[0]?.goal_product_key === "string" && rows[0].goal_product_key ? rows[0].goal_product_key : null
      }
      return { goal, bookingUrl: s.bookingUrl, productKey }
    },
    /** New conversation: remember its goal and reset the follow-up. */
    async startGoal(userId: string | number, igsid: string, goal: Goal) {
      await q(`UPDATE agent_conversations SET goal=$3, goal_status='started', goal_reached_at=NULL, followup_due_at=NULL, followup_set_at=NULL, followup_sent_at=NULL WHERE user_id = $1 AND igsid = $2`, [userId, igsid, goal])
    },
    /** Moves the status forward only (never back), stamping goal_reached_at the first time it is reached. */
    async updateGoalStatus(userId: string | number, igsid: string, status: GoalStatus) {
      await q(
        `UPDATE agent_conversations SET goal_status = $3::text, goal_reached_at = CASE WHEN $3::text = 'reached' THEN COALESCE(goal_reached_at, now()) ELSE goal_reached_at END
          WHERE user_id = $1 AND igsid = $2 AND goal_status <> 'reached' AND NOT (goal_status = 'link_sent' AND $3::text = 'started')`,
        [userId, igsid, status],
      )
    },
    async getGoalStatus(userId: string | number, igsid: string): Promise<string | null> {
      const rows = await q(`SELECT goal_status FROM agent_conversations WHERE user_id = $1 AND igsid = $2`, [userId, igsid])
      return rows[0]?.goal_status ?? null
    },
    /** Schedules THE follow-up unless it was already sent for this conversation. */
    async scheduleFollowup(userId: string | number, igsid: string, dueAt: Date) {
      await q(`UPDATE agent_conversations SET followup_due_at=$3, followup_set_at=now() WHERE user_id = $1 AND igsid = $2 AND followup_sent_at IS NULL AND status = 'active'`, [userId, igsid, dueAt.toISOString()])
    },
    async clearFollowup(userId: string | number, igsid: string) {
      await q(`UPDATE agent_conversations SET followup_due_at=NULL WHERE user_id = $1 AND igsid = $2`, [userId, igsid])
    },
    /** Atomic claim: only one cron run can win a row, and a claimed row is never sent again (followup_sent_at is set). */
    async claimFollowup(userId: string | number, igsid: string): Promise<boolean> {
      const rows = await q(`UPDATE agent_conversations SET followup_sent_at=now(), followup_due_at=NULL WHERE user_id = $1 AND igsid = $2 AND followup_sent_at IS NULL AND followup_due_at IS NOT NULL RETURNING id`, [userId, igsid])
      return rows.length > 0
    },
    async followupFacts(userId: string | number, igsid: string) {
      const rows = await q(
        `SELECT a.status, a.goal, a.goal_status, a.media_id, a.followup_due_at, a.followup_set_at, a.followup_sent_at,
                c.id AS conv_id, c.human_handled, c.last_inbound_at
           FROM agent_conversations a LEFT JOIN conversations c ON c.user_id = a.user_id AND c.recipient_id = a.igsid
          WHERE a.user_id = $1 AND a.igsid = $2`,
        [userId, igsid],
      )
      const last = await q(
        `SELECT m.content FROM messages m JOIN conversations c ON c.id = m.conversation_id
          WHERE m.user_id = $1 AND c.user_id = $1 AND c.recipient_id = $2 AND m.is_from_instagram = TRUE ORDER BY m.created_at DESC LIMIT 1`,
        [userId, igsid],
      )
      return rows[0] ? { ...rows[0], last_inbound_text: last[0]?.content ?? null } : null
    },
    async goalConversion(userId: string | number): Promise<GoalConversionRow[]> {
      const rows = await q(
        `SELECT goal, count(*)::int AS started, count(*) FILTER (WHERE goal_status = 'link_sent')::int AS link_sent, count(*) FILTER (WHERE goal_status = 'reached')::int AS reached
           FROM agent_conversations WHERE user_id = $1 AND goal IS NOT NULL GROUP BY goal`,
        [userId],
      )
      return rows.map((r: any) => ({ goal: String(r.goal), started: Number(r.started) || 0, linkSent: Number(r.link_sent) || 0, reached: Number(r.reached) || 0 }))
    },
    /** Payment confirmed by Razorpay's verified webhook: a sell_product conversation reached its goal. */
    async markGoalPaid(userId: string | number, igsid: string) {
      await q(`UPDATE agent_conversations SET goal_status='reached', goal_reached_at=COALESCE(goal_reached_at, now()), followup_due_at=NULL WHERE user_id = $1 AND igsid = $2 AND goal = 'sell_product'`, [userId, igsid])
    },
  }
}

