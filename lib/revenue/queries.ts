/**
 * Read side of revenue attribution (table revenue_events, migration 62).
 *
 * Who calls this: lib/client-report-data.ts (monthly client report), app/api/agency/clients/route.ts (client list),
 * lib/mcp/tools.ts (analytics + automation stats), app/api/revenue/route.ts (revenue analytics + Insights card).
 * Every query takes the account id as $1 and returns zeros/empty when the table does not exist yet.
 * Money is integer paise; Postgres SUM(bigint) comes back as a string from pg and is parsed with Number() only after
 * checking it is a safe integer.
 */
import { inRange, tolerant, type QueryFn } from "../analytics/range-counts.ts"

/** pg returns bigint sums as strings: convert, refusing anything that is not a safe integer. */
export function toPaiseInt(v: unknown): number {
  const n = typeof v === "number" ? v : Number(String(v ?? "0"))
  return Number.isSafeInteger(n) ? n : 0
}

export async function revenueInRange(q: QueryFn, accountId: string | number, from: string, to: string): Promise<{ payments: number; amountPaise: number; currency: "INR" }> {
  const rows = await tolerant(
    () => q(`SELECT COUNT(*)::int AS n, COALESCE(SUM(amount_paise),0)::bigint AS paise FROM revenue_events WHERE user_id=$1 AND currency='INR' AND ${inRange("paid_at")}`, [accountId, from, to]),
    [{ n: 0, paise: 0 }],
  )
  return { payments: Number(rows[0]?.n || 0), amountPaise: toPaiseInt(rows[0]?.paise), currency: "INR" }
}

export async function revenueByAutomationInRange(q: QueryFn, accountId: string | number, from: string, to: string): Promise<{ automationId: string; payments: number; amountPaise: number }[]> {
  const rows = await tolerant(
    () =>
      q(
        `SELECT automation_id::text AS id, COUNT(*)::int AS n, COALESCE(SUM(amount_paise),0)::bigint AS paise
           FROM revenue_events WHERE user_id=$1 AND currency='INR' AND automation_id IS NOT NULL AND ${inRange("paid_at")}
          GROUP BY automation_id`,
        [accountId, from, to],
      ),
    [] as any[],
  )
  return rows.map((r: any) => ({ automationId: r.id, payments: Number(r.n || 0), amountPaise: toPaiseInt(r.paise) }))
}
