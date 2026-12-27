"use client"

/**
 * Rewind controls for one comment automation: start ("Send to people who commented in the last 7 days"), live progress
 * ("Rewind: 42 sent, 3 skipped") and Cancel.
 * Who renders it: components/dashboard/AutomationList.tsx (a "Rewind" toggle on comment rules).
 * Data: /api/automations/rewind. Why: see lib/rewind/*. Everything is paced through the sending queue, so the copy says
 * messages go out gradually and never promises a delivery time.
 */
import { useCallback, useEffect, useState } from "react"
import { History, Loader2 } from "lucide-react"

type Status = { runId: number | null; status?: string; label?: string; note?: string | null; waiting?: number }

export function RewindPanel({ automationId, userId }: { automationId: string; userId: string }) {
  const [s, setS] = useState<Status | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [publicReply, setPublicReply] = useState(false)

  const load = useCallback(async () => {
    const r = await fetch(`/api/automations/rewind?automationId=${encodeURIComponent(automationId)}&userId=${encodeURIComponent(userId)}`).catch(() => null)
    if (r?.ok) setS(await r.json())
  }, [automationId, userId])

  useEffect(() => {
    load()
  }, [load])

  // Poll while something is still happening.
  const active = s?.status === "running" || (s?.waiting ?? 0) > 0
  useEffect(() => {
    if (!active) return
    const t = window.setInterval(load, 10_000)
    return () => window.clearInterval(t)
  }, [active, load])

  const post = async (body: Record<string, unknown>) => {
    setBusy(true)
    setError(null)
    try {
      const r = await fetch("/api/automations/rewind", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ userId, ...body }) })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) setError(typeof d?.error === "string" ? d.error : "Something went wrong. Please try again.")
      await load()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-3 rounded-xl border border-border bg-secondary/50 p-3 text-xs">
      <div className="flex items-start gap-2">
        <History className="mt-0.5 h-4 w-4 shrink-0 text-brand" aria-hidden />
        <div className="min-w-0 flex-1 space-y-2">
          {s?.runId ? (
            <p className="font-semibold text-foreground" aria-live="polite">{s.label}</p>
          ) : (
            <p className="text-foreground">
              Send this automation&apos;s DM to people who already commented a matching keyword in the last 7 days. One message per
              comment, sent gradually to keep your account safe.
            </p>
          )}
          {s?.note && <p className="text-muted-foreground">{s.note}</p>}
          {error && <p className="text-warn">{error}</p>}
          <div className="flex flex-wrap items-center gap-2">
            {s?.status === "running" || (s?.waiting ?? 0) > 0 ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => post({ action: "cancel", runId: s?.runId })}
                className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-background px-3 font-semibold text-foreground hover:bg-secondary disabled:opacity-60"
              >
                {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Cancel Rewind
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => post({ automationId, includePublicReply: publicReply })}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full bg-primary px-3 font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
                >
                  {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} {s?.runId ? "Run Rewind again" : "Send to past commenters"}
                </button>
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-muted-foreground">
                  <input type="checkbox" checked={publicReply} onChange={(e) => setPublicReply(e.target.checked)} className="h-3.5 w-3.5 accent-primary" />
                  Also reply publicly under each comment
                </label>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
