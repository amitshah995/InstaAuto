"use client"

/**
 * Small "Queue" status card: how many sends are waiting for a pacing slot and what happened in the last 24 hours.
 * Who renders it: app/dashboard/automations/page.tsx. Data: GET /api/dashboard/outbound-status.
 * Why: paced DMs are delayed on purpose; the creator should see they are waiting, not lost. Also shows how many chats
 * Meta AI is handling (Celra stays silent in those, see lib/handover/*). Renders nothing until there is something to show.
 */
import { useEffect, useState } from "react"
import { Clock3 } from "lucide-react"

type Status = {
  queued: number
  sent24h: number
  failed24h: number
  expired24h: number
  cancelled24h: number
  nextRunAt: string | null
  metaAiChats: number
  limits: { dmPerHour: number; privateRepliesPerHour: number }
}

function Stat({ label, value, tone }: { label: string; value: number; tone?: "warn" }) {
  return (
    <div className="min-w-0 rounded-xl bg-background px-3 py-2">
      <p className={`font-display text-lg font-semibold leading-tight ${tone === "warn" && value > 0 ? "text-warn" : "text-foreground"}`}>{value}</p>
      <p className="truncate text-[11px] text-muted-foreground">{label}</p>
    </div>
  )
}

export function QueueStatusCard({ userId }: { userId: string }) {
  const [s, setS] = useState<Status | null>(null)

  useEffect(() => {
    if (!userId) return
    let alive = true
    const load = () =>
      fetch(`/api/dashboard/outbound-status?userId=${encodeURIComponent(userId)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => alive && d && setS(d))
        .catch(() => {})
    load()
    const t = window.setInterval(load, 30_000)
    return () => {
      alive = false
      window.clearInterval(t)
    }
  }, [userId])

  if (!s) return null
  const anything = s.queued + s.sent24h + s.failed24h + s.expired24h + s.cancelled24h + s.metaAiChats > 0
  if (!anything) return null
  const dropped = s.expired24h + s.cancelled24h

  return (
    <section aria-label="Sending queue" className="rounded-2xl border border-border bg-secondary/60 p-4">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Clock3 className="h-4 w-4 text-brand" aria-hidden />
        <h2 className="font-display text-sm font-semibold text-foreground">Queue</h2>
        <span className="text-[11px] text-muted-foreground">
          Paced to {s.limits.dmPerHour} DMs and {s.limits.privateRepliesPerHour} comment replies per hour to keep your account safe
        </span>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Waiting to send" value={s.queued} />
        <Stat label="Sent from queue (24h)" value={s.sent24h} />
        <Stat label="Failed (24h)" value={s.failed24h} tone="warn" />
        <Stat label="Not sent, window closed or chat taken (24h)" value={dropped} tone="warn" />
      </div>
      {s.queued > 0 && s.nextRunAt && (
        <p className="mt-2 text-[11px] text-muted-foreground">Next send slot around {new Date(s.nextRunAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.</p>
      )}
      {s.metaAiChats > 0 && (
        <p className="mt-2 text-[11px] text-muted-foreground">
          Meta AI is handling {s.metaAiChats} chat{s.metaAiChats === 1 ? "" : "s"}. Automations stay paused there until Meta passes them back.
        </p>
      )}
    </section>
  )
}
