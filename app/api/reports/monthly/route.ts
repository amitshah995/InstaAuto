/**
 * GET /api/reports/monthly?month=YYYY-MM -> monthly client report for the account being viewed.
 *
 * Who calls this: app/dashboard/reports/monthly/page.tsx (printable / CSV). Defaults to last month.
 * Roles: dashboard.read (owner, admin, editor, viewer; not inbox agents). Scoped to the signed session's account.
 * White-label-lite: returns the client's @username, the custom report title from report sharing (if set) and, when an
 * agency teammate is viewing, their own @username as "prepared by". No Celra branding is required by the page.
 */
import { type NextRequest, NextResponse } from "next/server"
import { rawQuery } from "@/lib/supabase-server"
import { requireRole } from "@/lib/roles/require-role"
import { gatherMonthlyReport } from "@/lib/client-report-data"
import { previousMonth } from "@/lib/client-report"

export async function GET(request: NextRequest) {
  const guard = await requireRole(request, "dashboard.read")
  if (!guard.ok) return guard.res
  if (!guard.userId) return NextResponse.json({ error: "Not authenticated" }, { status: 401 })
  const month = request.nextUrl.searchParams.get("month") || previousMonth()
  try {
    const report = await gatherMonthlyReport(rawQuery, guard.userId, month)
    if (!report) return NextResponse.json({ error: "Use a month like 2026-11." }, { status: 400 })
    const [account] = await rawQuery<{ username: string }>(`SELECT username FROM users WHERE id=$1`, [guard.userId])
    const title = await rawQuery<{ title: string | null }>(`SELECT title FROM report_shares WHERE user_id=$1`, [guard.userId]).then((r) => r[0]?.title ?? null).catch(() => null)
    const preparedBy = guard.acting
      ? await rawQuery<{ username: string }>(`SELECT username FROM users WHERE id=$1`, [guard.selfId]).then((r) => r[0]?.username ?? null)
      : null
    return NextResponse.json({ report, account: account?.username ?? null, title, preparedBy })
  } catch (e) {
    console.error("[reports/monthly]", ((e as Error)?.message || "").slice(0, 200))
    return NextResponse.json({ error: "Could not build the report." }, { status: 500 })
  }
}
