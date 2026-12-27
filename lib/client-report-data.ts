/**
 * Gathers the numbers for the monthly client report and builds it (lib/client-report.ts does the math).
 *
 * Who calls this: app/api/reports/monthly/route.ts (after requireRole "dashboard.read") and
 * app/api/agency/clients/route.ts is NOT a caller (it uses rangeCounts directly for a 30-day view).
 * Tenant isolation: every query takes the account id as $1; the caller passes the verified session's account.
 */
import { automationCounts, rangeCounts, tolerant, type QueryFn } from "./analytics/range-counts.ts"
import { buildMonthlyReport, monthRange, type MonthCounts, type MonthlyReport } from "./client-report.ts"
import { revenueByAutomationInRange, revenueInRange } from "./revenue/queries.ts"

async function monthCounts(q: QueryFn, accountId: string, from: string, to: string): Promise<MonthCounts> {
  const [c, rev] = await Promise.all([rangeCounts(q, accountId, from, to), revenueInRange(q, accountId, from, to)])
  return { ...c, revenuePaise: rev.amountPaise, payments: rev.payments }
}

async function followersAt(q: QueryFn, accountId: string, from: string, to: string) {
  const rows = await tolerant(
    () =>
      q<{ start: number | null; end: number | null }>(
        `SELECT (SELECT followers FROM follower_snapshots WHERE user_id=$1 AND day BETWEEN $2::date AND $3::date ORDER BY day ASC LIMIT 1) AS start,
                (SELECT followers FROM follower_snapshots WHERE user_id=$1 AND day BETWEEN $2::date AND $3::date ORDER BY day DESC LIMIT 1) AS "end"`,
        [accountId, from, to],
      ),
    [{ start: null, end: null }],
  )
  return { start: rows[0]?.start ?? null, end: rows[0]?.end ?? null }
}

export async function gatherMonthlyReport(q: QueryFn, accountId: string, month: string): Promise<MonthlyReport | null> {
  const r = monthRange(month)
  if (!r) return null
  const [current, previous, followers, autos, revByAuto] = await Promise.all([
    monthCounts(q, accountId, r.from, r.to),
    monthCounts(q, accountId, r.prevFrom, r.prevTo),
    followersAt(q, accountId, r.from, r.to),
    automationCounts(q, accountId, r.from, r.to),
    revenueByAutomationInRange(q, accountId, r.from, r.to),
  ])
  const revMap = new Map(revByAuto.map((x) => [x.automationId, x.amountPaise]))
  const automations = autos.map((a) => ({ id: a.id, name: a.name, matched: Number(a.matched) || 0, sent: Number(a.sent) || 0, failed: Number(a.failed) || 0, revenuePaise: revMap.get(a.id) ?? 0 }))
  return buildMonthlyReport({ month, current, previous, followers, automations })
}
