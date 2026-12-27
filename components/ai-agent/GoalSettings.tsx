"use client"

/**
 * Goal + follow-up settings for the AI Sales Agent (Setup > step 3): the default goal, an optional goal per Reel (and the
 * product a "Sell a product" Reel sells), the booking page for "Book appointment", and the one automatic follow-up.
 * Who renders it: components/ai-agent/SetupWizard.tsx (BehaviorStep). Data: GET/PUT /api/ai-agent/goals.
 */
import { useEffect, useState } from "react"
import Link from "next/link"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Switch } from "@/components/ui/switch"
import { GOALS, GOAL_LABEL } from "@/lib/agent/goals"
import { ErrorNote, apiJson, field, primaryBtn, useApi } from "./shared"

interface ReelGoal { mediaId: string; title: string; goal: string | null; productKey: string | null }

const GOAL_HELP: Record<string, string> = {
  collect_whatsapp: "Answers questions, then asks for consent before taking a WhatsApp number.",
  collect_email: "Answers questions, then offers to continue by email once.",
  book_appointment: "Sends your booking page when the person wants to book. Clicks on it cannot be tracked, so it counts as \"link sent\".",
  sell_product: "Sends a secure Razorpay payment button for your product. Counts as reached when the payment is confirmed.",
}

export function GoalSettings() {
  const { data, error, loading, reload } = useApi<any>("/api/ai-agent/goals")
  const [goal, setGoal] = useState("collect_whatsapp")
  const [bookingUrl, setBookingUrl] = useState("")
  const [fuOn, setFuOn] = useState(true)
  const [fuHours, setFuHours] = useState("3")
  const [fuText, setFuText] = useState("")
  const [reels, setReels] = useState<ReelGoal[]>([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    if (!data?.settings) return
    setGoal(data.settings.goal); setBookingUrl(data.settings.bookingUrl || ""); setFuOn(data.settings.followupEnabled)
    setFuHours(String(Math.round((data.settings.followupDelayMin / 60) * 10) / 10)); setFuText(data.settings.followupText || ""); setReels(data.reels || [])
  }, [data])

  const usesBooking = goal === "book_appointment" || reels.some((r) => r.goal === "book_appointment")
  const usesSell = goal === "sell_product" || reels.some((r) => r.goal === "sell_product")
  const save = async () => {
    setBusy(true); setErr(null)
    const r = await apiJson("/api/ai-agent/goals", { method: "PUT", body: JSON.stringify({ goal, bookingUrl, followupEnabled: fuOn, followupDelayMin: Math.round(Number(fuHours) * 60), followupText: fuText, reels: reels.map((x) => ({ mediaId: x.mediaId, goal: x.goal, productKey: x.productKey })) }) })
    setBusy(false)
    if (!r.ok) return setErr(r.error || "Could not save")
    toast.success("Goal saved"); reload()
  }
  const setReel = (mediaId: string, patch: Partial<ReelGoal>) => setReels((rs) => rs.map((r) => (r.mediaId === mediaId ? { ...r, ...patch } : r)))

  if (loading && !data) return <p className="text-sm text-muted-foreground">Loading goal settings...</p>
  return (
    <div className="space-y-4 rounded-xl border border-border p-3">
      <p className="text-sm font-semibold text-foreground">Goal</p>
      <ErrorNote message={error || err} />
      <label className="block text-sm font-medium text-foreground">What should the agent aim for?
        <select className={`${field} mt-1`} value={goal} onChange={(e) => setGoal(e.target.value)}>
          {GOALS.map((g) => <option key={g} value={g}>{GOAL_LABEL[g]}</option>)}
        </select>
      </label>
      <p className="text-xs text-muted-foreground">{GOAL_HELP[goal]}</p>
      {usesBooking && (
        <label className="block text-sm font-medium text-foreground">Booking page (your scheduling link)
          <input className={`${field} mt-1`} value={bookingUrl} onChange={(e) => setBookingUrl(e.target.value)} placeholder="https://..." inputMode="url" maxLength={300} />
        </label>
      )}
      {usesSell && data && !data.paymentsReady && (
        <p className="rounded-lg bg-[#FFF6F1] px-3 py-2 text-sm text-foreground">Selling needs Razorpay connected and at least one product. <Link href="/dashboard/settings" className="font-semibold text-brand underline">Set up Products &amp; payments</Link></p>
      )}
      {reels.length > 0 && (
        <div className="space-y-2">
          <p className="text-sm font-medium text-foreground">Goal per Reel (optional)</p>
          {reels.map((r) => (
            <div key={r.mediaId} className="grid gap-2 rounded-lg border border-border p-2 md:grid-cols-3">
              <span className="truncate self-center text-sm text-foreground">{r.title || r.mediaId}</span>
              <select className={field} value={r.goal || ""} onChange={(e) => setReel(r.mediaId, { goal: e.target.value || null, productKey: e.target.value === "sell_product" ? r.productKey : null })} aria-label={`Goal for ${r.title || r.mediaId}`}>
                <option value="">Same as default</option>
                {GOALS.map((g) => <option key={g} value={g}>{GOAL_LABEL[g]}</option>)}
              </select>
              {r.goal === "sell_product" ? (
                <select className={field} value={r.productKey || ""} onChange={(e) => setReel(r.mediaId, { productKey: e.target.value || null })} aria-label={`Product for ${r.title || r.mediaId}`}>
                  <option value="">Any of my products</option>
                  {(data?.products || []).map((p: any) => <option key={p.key} value={p.key}>{p.name}</option>)}
                </select>
              ) : <span />}
            </div>
          ))}
        </div>
      )}
      <div className="space-y-2 border-t border-border pt-3">
        <label className="flex items-center gap-2 text-sm font-medium text-foreground"><Switch checked={fuOn} onCheckedChange={setFuOn} aria-label="Automatic follow-up" /> One automatic follow-up if the person goes quiet</label>
        {fuOn && (
          <>
            <label className="block text-xs text-muted-foreground">Wait (hours, 0.5 to 20)
              <input className={`${field} mt-1`} type="number" min={0.5} max={20} step={0.5} value={fuHours} onChange={(e) => setFuHours(e.target.value)} />
            </label>
            <label className="block text-xs text-muted-foreground">Message (optional, leave empty for the default)
              <input className={`${field} mt-1`} value={fuText} maxLength={300} onChange={(e) => setFuText(e.target.value)} placeholder="Just checking in: do you have any other questions?" />
            </label>
            <p className="text-xs text-muted-foreground">Sent at most once per conversation, only inside Instagram&apos;s 24-hour reply window, and never after a handoff, after you take over, or if the person asked to stop.</p>
          </>
        )}
      </div>
      <button type="button" className={primaryBtn} onClick={save} disabled={busy}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}Save goal</button>
    </div>
  )
}
