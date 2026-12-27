/**
 * GET /api/agency/clients -> every account the signed-in person can work in (their own + client workspaces), with key
 * stats for the last 30 days: DMs sent, comments matched, new contacts, new leads, active automations, followers,
 * attributed revenue.
 *
 * Who calls this: app/dashboard/clients/page.tsx (agency client list).
 * Access: the list comes from team_members WHERE member_id = the real person (session `mb` or uid), so it can only
 * contain accounts they belong to. Stats are skipped for workspaces where their role is "agent" (inbox only).
 */
import { type NextRequest, NextResponse } from "next/server"
import { rawQuery } from "@/lib/supabase-server"
import { getTeamCtx } from "@/lib/team"
import { rangeCounts, tolerant } from "@/lib/analytics/range-counts"
import { revenueInRange } from "@/lib/revenue/queries"
import { can } from "@/lib/roles/matrix"

const MAX_ACCOUNTS = 50

function lastNDays(n: number) {
  const to = new Date()
  const from = new Date(to.getTime() - (n - 1) * 86_400_000)
  return { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) }
}

async function statsFor(accountId: string) {
  const { from, to } = lastNDays(30)
  const [counts, revenue, active, followers] = await Promise.all([
    rangeCounts(rawQuery, accountId, from, to),
    revenueInRange(rawQuery, accountId, from, to),
    tolerant(() => rawQuery(`SELECT COUNT(*)::int AS n FROM automations WHERE user_id=$1 AND is_active`, [accountId]), [{ n: 0 }]),
    tolerant(() => rawQuery(`SELECT followers FROM follower_snapshots WHERE user_id=$1 ORDER BY day DESC LIMIT 1`, [accountId]), [] as any[]),
  ])
  return { ...counts, revenuePaise: revenue.amountPaise, payments: revenue.payments, activeAutomations: Number(active[0]?.n || 0), followers: followers[0]?.followers ?? null }
}

export async function GET(request: NextRequest) {
  const ctx = getTeamCtx(request)
  if (!ctx) return NextResponse.json({ error: "Not authenticated" }, { status: 401 })
  try {
    const [self] = await rawQuery<{ id: string; username: string }>(`SELECT id::text AS id, username FROM users WHERE id=$1`, [ctx.selfId])
    let spaces: { id: string; username: string; role: string }[]
    try {
      spaces = await rawQuery(`SELECT u.id::text AS id, u.username, t.role FROM team_members t JOIN users u ON u.id=t.owner_id WHERE t.member_id=$1 ORDER BY u.username LIMIT $2`, [ctx.selfId, MAX_ACCOUNTS])
    } catch (e) {
      if (!/column .*role/i.test((e as Error)?.message || "")) throw e
      spaces = (await rawQuery(`SELECT u.id::text AS id, u.username FROM team_members t JOIN users u ON u.id=t.owner_id WHERE t.member_id=$1 ORDER BY u.username LIMIT $2`, [ctx.selfId, MAX_ACCOUNTS])).map((r: any) => ({ ...r, role: "admin" }))
    }
    const all = [...(self ? [{ ...self, role: "owner" }] : []), ...spaces]
    const accounts = []
    // Small batches: serverless pools are tiny (3 connections on Supabase).
    for (let i = 0; i < all.length; i += 3) {
      const batch = await Promise.all(
        all.slice(i, i + 3).map(async (a) => ({ ...a, current: a.id === ctx.accountId, stats: can(a.role, "dashboard.read") ? await statsFor(a.id) : null })),
      )
      accounts.push(...batch)
    }
    return NextResponse.json({ accounts, selfId: ctx.selfId })
  } catch (e) {
    console.error("[agency/clients]", ((e as Error)?.message || "").slice(0, 200))
    return NextResponse.json({ error: "Could not load your accounts." }, { status: 500 })
  }
}
