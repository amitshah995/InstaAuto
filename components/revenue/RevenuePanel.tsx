"use client"

/**
 * Revenue attribution on the Analytics page: revenue by automation (with DM -> paid conversion), by Reel and by source,
 * plus recent payments.
 *
 * Who uses it: app/dashboard/analytics/page.tsx (section id "revenue", linked from the home Insights card).
 * Data: GET /api/revenue?days=7|30|90. Amounts arrive as integer paise and are formatted without floats.
 */
import { useEffect, useState } from "react"
import { Loader2 } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { formatPaise } from "@/lib/client-report"

interface Data {
  totals: { amountPaise: number; payments: number; dmsSent: number; conversionRate: number | null }
  byAutomation: { id: string; name: string; payments: number; amountPaise: number; dmsSent: number; conversionRate: number | null }[]
  byMedia: { mediaId: string; payments: number; amountPaise: number }[]
  bySource: { kind: string; payments: number; amountPaise: number }[]
  recent: { id: string; amount_paise: number; source_kind: string; method: string; paid_at: string; contact_name: string | null }[]
}

const KIND: Record<string, string> = { ad: "Ads", ref: "Links & QR", comment: "Comments", ai_agent: "AI Sales Agent", dm: "DM automations", direct: "Direct", none: "Unknown" }

function Bars({ items }: { items: { label: string; sub?: string; paise: number }[] }) {
  const max = Math.max(1, ...items.map((i) => i.paise))
  if (items.length === 0) return <p className="text-sm text-muted-foreground">Nothing yet.</p>
  return (
    <ul className="space-y-2.5">
      {items.map((i) => (
        <li key={i.label} className="space-y-1">
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 truncate">{i.label}{i.sub && <span className="ml-1.5 text-xs text-muted-foreground">{i.sub}</span>}</span>
            <span className="shrink-0 font-semibold tabular-nums">{formatPaise(i.paise)}</span>
          </div>
          <div className="h-1.5 rounded-full bg-muted"><div className="h-1.5 rounded-full bg-brand" style={{ width: `${Math.max(2, Math.round((i.paise * 100) / max))}%` }} /></div>
        </li>
      ))}
    </ul>
  )
}

export function RevenuePanel() {
  const [days, setDays] = useState(30)
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    setData(null)
    fetch(`/api/revenue?days=${days}`)
      .then(async (r) => {
        const d = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(d.error || "Could not load revenue")
        setError(null)
        setData(d)
      })
      .catch((e) => setError(e.message))
  }, [days])

  return (
    <section id="revenue" className="space-y-4 scroll-mt-20">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="font-display text-xl font-bold">Revenue attribution</h2>
          <p className="text-sm text-muted-foreground">Which automation, Reel and source produced paid orders.</p>
        </div>
        <div className="flex w-fit rounded-xl border border-border bg-secondary p-1">
          {[7, 30, 90].map((d) => (
            <button key={d} onClick={() => setDays(d)} className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${days === d ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"}`}>{d} days</button>
          ))}
        </div>
      </div>
      {error && <p className="text-sm text-warn">{error}</p>}
      {!data && !error && <div className="flex h-24 items-center justify-center"><Loader2 className="h-5 w-5 animate-spin" /></div>}
      {data && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ["Revenue", formatPaise(data.totals.amountPaise)],
              ["Payments", data.totals.payments.toLocaleString("en-IN")],
              ["DMs sent", data.totals.dmsSent.toLocaleString("en-IN")],
              ["DM → paid", data.totals.conversionRate === null ? "—" : `${data.totals.conversionRate}%`],
            ].map(([k, v]) => (
              <Card key={k}><CardContent className="p-4"><p className="text-2xl font-bold">{v}</p><p className="text-xs text-muted-foreground">{k}</p></CardContent></Card>
            ))}
          </div>
          <div className="grid gap-4 lg:grid-cols-3">
            <Card>
              <CardHeader><CardTitle className="text-base">By automation</CardTitle></CardHeader>
              <CardContent>
                <Bars items={data.byAutomation.slice(0, 8).map((a) => ({ label: a.name, sub: a.conversionRate === null ? `${a.payments} paid` : `${a.conversionRate}% of ${a.dmsSent} DMs`, paise: a.amountPaise }))} />
              </CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle className="text-base">By Reel or post</CardTitle></CardHeader>
              <CardContent>
                <Bars items={data.byMedia.slice(0, 8).map((m) => ({ label: `Post …${m.mediaId.slice(-6)}`, sub: `${m.payments} paid`, paise: m.amountPaise }))} />
              </CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle className="text-base">By source</CardTitle></CardHeader>
              <CardContent>
                <Bars items={data.bySource.map((s) => ({ label: KIND[s.kind] ?? s.kind, sub: `${s.payments} paid`, paise: s.amountPaise }))} />
              </CardContent>
            </Card>
          </div>
          {data.recent.length > 0 && (
            <Card>
              <CardHeader><CardTitle className="text-base">Recent payments</CardTitle></CardHeader>
              <CardContent>
                <ul className="divide-y divide-border text-sm">
                  {data.recent.map((r) => (
                    <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                      <span>{r.contact_name || "Contact"} <span className="text-xs text-muted-foreground">· {KIND[r.source_kind] ?? r.source_kind}{r.method === "manual" ? " · marked as paid" : ""}</span></span>
                      <span className="flex items-center gap-3"><span className="text-xs text-muted-foreground">{new Date(r.paid_at).toLocaleDateString("en-IN")}</span><b className="tabular-nums">{formatPaise(r.amount_paise)}</b></span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}
          <p className="text-xs text-muted-foreground">
            Source is the first link, QR code or ad that brought the person in; the automation is the one that sent the payment link. Sales paid
            outside a DM link count once you use “Mark as paid” on the contact.
          </p>
        </>
      )}
    </section>
  )
}
