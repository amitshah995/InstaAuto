"use client"

/**
 * Agency client list: every account you can work in with last-30-day stats, one click to open it, one click to its
 * monthly report.
 *
 * Who uses it: agency users (people invited into client workspaces). Linked from the top nav ("Clients", shown only
 * when you have client workspaces) and from Settings > Team access. Data: GET /api/agency/clients. Opening an account
 * uses the existing workspace switch (components/team/switchWorkspace.ts), which re-signs the session on the server.
 */
import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { Loader2, LogIn, FileText } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { switchWorkspace } from "@/components/team/switchWorkspace"
import { ROLE_INFO } from "@/components/team/TeamPanel"
import { formatPaise } from "@/lib/client-report"

interface Stats {
  dmsSent: number
  commentsMatched: number
  newContacts: number
  newLeads: number
  activeAutomations: number
  followers: number | null
  revenuePaise: number
  payments: number
}
interface Account { id: string; username: string; role: string; current: boolean; stats: Stats | null }

export default function ClientsPage() {
  const [accounts, setAccounts] = useState<Account[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [q, setQ] = useState("")
  const router = useRouter()

  useEffect(() => {
    fetch("/api/agency/clients")
      .then(async (r) => {
        const d = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(d.error || "Could not load your accounts")
        setAccounts(d.accounts)
      })
      .catch((e) => setError(e.message))
  }, [])

  const open = async (a: Account, then?: string) => {
    if (a.current) return router.push(then || "/dashboard")
    const err = await switchWorkspace(a.role === "owner" ? undefined : a.id)
    if (err) toast.error(err)
    // switchWorkspace reloads /dashboard; the report link is opened from there by the user.
  }

  const list = (accounts || []).filter((a) => a.username.toLowerCase().includes(q.trim().toLowerCase()))

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold sm:text-3xl">Clients</h1>
          <p className="text-sm text-muted-foreground">Every account you manage, last 30 days. Open one to work in it.</p>
        </div>
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search @username"
          aria-label="Search accounts"
          className="h-10 w-full rounded-lg border border-border bg-card px-3 text-sm sm:w-64"
        />
      </div>

      {error && <p className="text-sm text-warn">{error}</p>}
      {!accounts && !error && <div className="flex h-40 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin" /></div>}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {list.map((a) => (
          <Card key={a.id} className={a.current ? "border-brand" : ""}>
            <CardContent className="space-y-4 p-5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate font-display text-lg font-bold">@{a.username}</p>
                  <p className="text-xs text-muted-foreground">{ROLE_INFO[a.role]?.label ?? a.role}{a.current ? " · open now" : ""}</p>
                </div>
                {a.stats && <span className="rounded-full bg-brand-soft px-2 py-0.5 text-[11px] font-bold text-brand">{a.stats.activeAutomations} live</span>}
              </div>
              {a.stats ? (
                <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                  {[
                    ["DMs sent", a.stats.dmsSent.toLocaleString("en-IN")],
                    ["Comments matched", a.stats.commentsMatched.toLocaleString("en-IN")],
                    ["New contacts", a.stats.newContacts.toLocaleString("en-IN")],
                    ["New leads", a.stats.newLeads.toLocaleString("en-IN")],
                    ["Followers", a.stats.followers === null ? "—" : a.stats.followers.toLocaleString("en-IN")],
                    ["Revenue", formatPaise(a.stats.revenuePaise)],
                  ].map(([k, v]) => (
                    <div key={k}>
                      <dt className="text-[11px] text-muted-foreground">{k}</dt>
                      <dd className="font-semibold">{v}</dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <p className="text-sm text-muted-foreground">Inbox access only.</p>
              )}
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => open(a, a.stats ? undefined : "/dashboard/inbox")}>
                  <LogIn className="mr-1 h-3.5 w-3.5" /> {a.current ? "Go to dashboard" : "Open"}
                </Button>
                {a.stats && a.current && (
                  <Button size="sm" variant="outline" onClick={() => router.push("/dashboard/reports/monthly")}>
                    <FileText className="mr-1 h-3.5 w-3.5" /> Monthly report
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  )
}
