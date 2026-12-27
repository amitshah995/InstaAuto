/**
 * Totals for one account over a date range (UTC days, inclusive). Shared so every surface counts the same way.
 *
 * Who calls this:
 *  - lib/mcp/tools.ts (get_analytics_summary)
 *  - lib/client-report-data.ts (monthly client report: this month and the month before)
 *  - app/api/agency/clients/route.ts (client list, last 30 days)
 * Why the query function is a parameter: tests pass a fake one. Every statement has the account id as $1 and every
 * query tolerates a missing table (returns 0), because older databases may not have run every migration.
 */
export type QueryFn = <T = any>(text: string, values?: any[]) => Promise<T[]>

export interface RangeCounts {
  commentsMatched: number
  dmsSent: number
  dmsFailed: number
  newContacts: number
  newLeads: number
  linkClicks: number
}

export const EMPTY_COUNTS: RangeCounts = { commentsMatched: 0, dmsSent: 0, dmsFailed: 0, newContacts: 0, newLeads: 0, linkClicks: 0 }

/** Runs a read that may hit a missing table/column; returns `fallback` for those, rethrows anything else. */
export async function tolerant<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn()
  } catch (e) {
    const msg = (e as Error)?.message || ""
    if (/does not exist|relation|column/i.test(msg)) return fallback
    throw e
  }
}

/** SQL fragment: `col` within [$2 day, $3 day] inclusive. */
export const inRange = (col: string) => `${col} >= $2::date AND ${col} < $3::date + 1`

export async function rangeCounts(q: QueryFn, accountId: string | number, from: string, to: string): Promise<RangeCounts> {
  const p = [accountId, from, to]
  const one = async (sql: string) => Number((await tolerant(() => q(sql, p), [{ n: 0 }]))[0]?.n || 0)
  const [commentsMatched, dmsSent, dmsFailed, newContacts, newLeads, linkClicks] = await Promise.all([
    one(`SELECT COUNT(*)::int AS n FROM automation_runs WHERE user_id=$1 AND event_type='comment' AND matched AND ${inRange("created_at")}`),
    one(`SELECT COUNT(*)::int AS n FROM automation_runs WHERE user_id=$1 AND action_status='sent' AND ${inRange("created_at")}`),
    one(`SELECT COUNT(*)::int AS n FROM automation_runs WHERE user_id=$1 AND action_status='failed' AND ${inRange("created_at")}`),
    one(`SELECT COUNT(*)::int AS n FROM contacts WHERE user_id=$1 AND ${inRange("created_at")}`),
    one(`SELECT COUNT(*)::int AS n FROM contacts WHERE user_id=$1 AND lead_status IS NOT NULL AND ${inRange("lead_updated_at")}`),
    one(`SELECT COUNT(c.id)::int AS n FROM link_clicks c JOIN links l ON l.id=c.link_id WHERE l.user_id=$1 AND c.is_bot=FALSE AND ${inRange("c.clicked_at")}`),
  ])
  return { commentsMatched, dmsSent, dmsFailed, newContacts, newLeads, linkClicks }
}

/** Per-automation matches/sends in the range, joined to names. Used by the monthly report's "top automations". */
export async function automationCounts(q: QueryFn, accountId: string | number, from: string, to: string) {
  return tolerant(
    () =>
      q<{ id: string; name: string; media_id: string | null; matched: number; sent: number; failed: number }>(
        `SELECT a.id::text AS id, a.name, a.specific_media_id AS media_id,
                COUNT(r.*) FILTER (WHERE r.matched)::int AS matched,
                COUNT(r.*) FILTER (WHERE r.action_status='sent')::int AS sent,
                COUNT(r.*) FILTER (WHERE r.action_status='failed')::int AS failed
           FROM automations a JOIN automation_runs r ON r.automation_id = a.id AND r.user_id = $1
          WHERE a.user_id=$1 AND ${inRange("r.created_at")}
          GROUP BY a.id, a.name, a.specific_media_id
          ORDER BY sent DESC, matched DESC LIMIT 20`,
        [accountId, from, to],
      ),
    [],
  )
}
