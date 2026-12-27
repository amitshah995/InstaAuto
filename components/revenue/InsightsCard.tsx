"use client"

/**
 * "Insights" card on the dashboard home: attributed revenue for the last 30 days plus up to three plain-English
 * insights (top earning automation, main source).
 *
 * Who uses it: app/dashboard/page.tsx. Data: GET /api/revenue?days=30. Hidden for roles without dashboard.read
 * (inbox agents) and when the request fails (e.g. migration 62 not run), so the home page never breaks.
 */
import { useEffect, useState } from "react"
import Link from "next/link"
import { TrendingUp } from "lucide-react"
import { useWorkspaceRole } from "@/hooks/use-workspace-role"
import { formatPaise } from "@/lib/client-report"

export function InsightsCard() {
  const { can } = useWorkspaceRole()
  const allowed = can("dashboard.read")
  const [data, setData] = useState<{ totals: { amountPaise: number; payments: number; conversionRate: number | null }; insights: string[] } | null>(null)
  useEffect(() => {
    if (!allowed) return
    fetch("/api/revenue?days=30")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setData(d))
      .catch(() => {})
  }, [allowed])
  if (!allowed || !data) return null
  return (
    <Link href="/dashboard/analytics#revenue" className="mt-6 block w-full max-w-xl rounded-2xl border border-border bg-card p-4 text-left transition-colors hover:border-brand/40">
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-2 font-display text-base font-semibold"><TrendingUp className="h-4 w-4 text-brand" /> Insights</span>
        <span className="text-xs text-muted-foreground">Last 30 days</span>
      </div>
      <div className="mt-2 flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <span className="font-display text-2xl font-bold">{formatPaise(data.totals.amountPaise)}</span>
        <span className="text-xs text-muted-foreground">{data.totals.payments} payment{data.totals.payments === 1 ? "" : "s"}{data.totals.conversionRate !== null ? ` · ${data.totals.conversionRate}% of DMs paid` : ""}</span>
      </div>
      <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
        {data.insights.map((t) => <li key={t}>• {t}</li>)}
      </ul>
    </Link>
  )
}
