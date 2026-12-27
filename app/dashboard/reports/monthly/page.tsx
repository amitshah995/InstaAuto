"use client"

/**
 * Monthly client report (white-label-lite), printable and downloadable.
 *
 * Who uses it: account owners and agencies sending a client their month. Linked from Reports and from the Clients list.
 * Data: GET /api/reports/monthly?month=YYYY-MM. "Print / Save as PDF" uses the browser's print dialog; only the report
 * sheet is printed (the dashboard chrome is hidden by the print rule below). "Download CSV" uses lib/client-report.ts.
 * White-label-lite: the sheet shows the client's handle, the custom report title and "Prepared by @agency" — no
 * Celra logo or name on the printed page.
 */
import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { ArrowLeft, Download, Loader2, Printer } from "lucide-react"
import { Button } from "@/components/ui/button"
import { formatPaise, previousMonth, reportToCsv, type MonthlyReport, type MonthCounts } from "@/lib/client-report"

interface Payload { report: MonthlyReport; account: string | null; title: string | null; preparedBy: string | null }

const PRINT_CSS = `@media print {
  body * { visibility: hidden !important; }
  #client-report, #client-report * { visibility: visible !important; }
  #client-report { position: absolute; inset: 0 auto auto 0; width: 100%; border: 0 !important; box-shadow: none !important; }
  @page { margin: 14mm; }
}`

function Delta({ v }: { v: number | null }) {
  if (v === null) return <span className="text-xs text-muted-foreground">—</span>
  return <span className={`text-xs font-semibold ${v >= 0 ? "text-brand" : "text-warn"}`}>{v >= 0 ? "▲" : "▼"} {Math.abs(v)}%</span>
}

export default function MonthlyReportPage() {
  const [month, setMonth] = useState(previousMonth())
  const [data, setData] = useState<Payload | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const load = useCallback(async (m: string) => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/reports/monthly?month=${encodeURIComponent(m)}`)
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d.error || "Could not build the report")
      setData(d)
    } catch (e: any) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }, [])
  useEffect(() => {
    load(month)
  }, [load, month])

  const download = () => {
    if (!data) return
    const csv = reportToCsv(data.report, data.account ? `@${data.account}` : "Account")
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }))
    const a = document.createElement("a")
    a.href = url
    a.download = `report-${data.account || "account"}-${data.report.month}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  const rep = data?.report
  const tiles: [keyof MonthCounts, string][] = [
    ["commentsMatched", "Comments matched"],
    ["dmsSent", "DMs sent"],
    ["newContacts", "New contacts"],
    ["newLeads", "New leads"],
    ["linkClicks", "Link clicks"],
    ["payments", "Payments"],
  ]

  return (
    <div className="mx-auto max-w-4xl space-y-5 p-4 sm:p-6">
      <style>{PRINT_CSS}</style>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <Link href="/dashboard/reports" className="inline-flex items-center gap-1 text-xs font-semibold text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-3.5 w-3.5" /> Reports
          </Link>
          <h1 className="font-display text-2xl font-bold">Monthly client report</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input type="month" value={month} max={new Date().toISOString().slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} aria-label="Month" className="h-9 rounded-md border border-border bg-card px-2 text-sm" />
          <Button variant="outline" size="sm" onClick={download} disabled={!data}><Download className="mr-1 h-4 w-4" /> CSV</Button>
          <Button size="sm" onClick={() => window.print()} disabled={!data}><Printer className="mr-1 h-4 w-4" /> Print / Save as PDF</Button>
        </div>
      </div>

      {error && <p className="text-sm text-warn">{error}</p>}
      {loading && !rep && <div className="flex h-40 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin" /></div>}

      {rep && data && (
        <article id="client-report" className="space-y-6 rounded-2xl border border-border bg-card p-5 text-foreground sm:p-8">
          <header className="flex flex-col gap-1 border-b border-border pb-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-brand">{rep.label}</p>
              <h2 className="font-display text-2xl font-bold">{data.title || `@${data.account ?? "account"} — monthly report`}</h2>
              <p className="text-sm text-muted-foreground">Instagram DM automation results, {rep.from} to {rep.to}</p>
            </div>
            {data.preparedBy && <p className="text-xs text-muted-foreground">Prepared by @{data.preparedBy}</p>}
          </header>

          <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="col-span-2 rounded-xl bg-c-cream p-4">
              <p className="text-xs text-muted-foreground">Attributed revenue</p>
              <p className="font-display text-3xl font-bold">{formatPaise(rep.current.revenuePaise)}</p>
              <Delta v={rep.change.revenuePaise} /> <span className="text-xs text-muted-foreground">vs previous month</span>
            </div>
            <div className="rounded-xl border border-border p-4">
              <p className="text-xs text-muted-foreground">Followers</p>
              <p className="font-display text-2xl font-bold">{rep.followers.end?.toLocaleString("en-IN") ?? "—"}</p>
              {rep.followers.change !== null && <p className={`text-xs font-semibold ${rep.followers.change >= 0 ? "text-brand" : "text-warn"}`}>{rep.followers.change >= 0 ? "+" : ""}{rep.followers.change.toLocaleString("en-IN")} this month</p>}
            </div>
            <div className="rounded-xl border border-border p-4">
              <p className="text-xs text-muted-foreground">DM → payment</p>
              <p className="font-display text-2xl font-bold">{rep.conversionRate === null ? "—" : `${rep.conversionRate}%`}</p>
              <p className="text-xs text-muted-foreground">Reply rate {rep.replyRate === null ? "—" : `${rep.replyRate}%`}</p>
            </div>
          </section>

          <section className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {tiles.map(([k, label]) => (
              <div key={k} className="rounded-xl border border-border p-3">
                <p className="text-xs text-muted-foreground">{label}</p>
                <p className="text-xl font-bold">{rep.current[k].toLocaleString("en-IN")}</p>
                <Delta v={rep.change[k]} />
              </div>
            ))}
          </section>

          <section className="space-y-2">
            <h3 className="font-display text-base font-bold">Top automations</h3>
            {rep.topAutomations.length === 0 ? (
              <p className="text-sm text-muted-foreground">No automation activity this month.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[480px] text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-xs text-muted-foreground">
                      <th className="py-2 pr-2 font-semibold">Automation</th>
                      <th className="py-2 pr-2 text-right font-semibold">Matched</th>
                      <th className="py-2 pr-2 text-right font-semibold">DMs sent</th>
                      <th className="py-2 pr-2 text-right font-semibold">Reply rate</th>
                      <th className="py-2 text-right font-semibold">Revenue</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rep.topAutomations.map((a) => (
                      <tr key={a.id} className="border-b border-border/60">
                        <td className="py-2 pr-2">{a.name}</td>
                        <td className="py-2 pr-2 text-right">{a.matched.toLocaleString("en-IN")}</td>
                        <td className="py-2 pr-2 text-right">{a.sent.toLocaleString("en-IN")}</td>
                        <td className="py-2 pr-2 text-right">{a.sendRate === null ? "—" : `${a.sendRate}%`}</td>
                        <td className="py-2 text-right">{formatPaise(a.revenuePaise ?? 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          <footer className="border-t border-border pt-3 text-[11px] text-muted-foreground">
            Counts come from automation logs and tracked links; revenue counts payments linked to a contact. Numbers start from the day tracking began.
          </footer>
        </article>
      )}
    </div>
  )
}
