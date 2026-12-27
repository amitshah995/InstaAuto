"use client"

/**
 * "Unanswered questions" (Knowledge tab): questions the agent could not answer from your knowledge, grouped and counted.
 * "Add answer" saves it as an FAQ on that Reel and re-indexes it; "Dismiss" hides it. Numbers and emails people typed were
 * already replaced before storing. Also holds the "Test AI" quick button with three sample questions from your knowledge.
 * Who renders it: app/dashboard/ai-agent/knowledge/page.tsx. Data: /api/ai-agent/gaps and /api/ai-agent/status.
 */
import { useState } from "react"
import Link from "next/link"
import { Loader2, MessageCircleQuestion, Play } from "lucide-react"
import { toast } from "sonner"
import { suggestTestQuestions } from "@/lib/agent/gaps"
import { ErrorNote, HEADING, apiJson, card, field, ghostBtn, primaryBtn, useApi } from "./shared"

interface Gap { id: number; mediaId: string | null; reelTitle: string | null; question: string; count: number; lastSeen: string }

export function UnansweredQuestions() {
  const { data, error, loading, reload } = useApi<{ gaps: Gap[]; reels: { mediaId: string; title: string }[] }>("/api/ai-agent/gaps")
  const status = useApi<any>("/api/ai-agent/status")
  const [open, setOpen] = useState<number | null>(null)
  const [answer, setAnswer] = useState("")
  const [reel, setReel] = useState("")
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const firstActive = (status.data?.knowledge || []).find((k: any) => k.active)
  const samples = suggestTestQuestions(firstActive)

  const add = async (g: Gap) => {
    setBusy(true); setErr(null)
    const r = await apiJson<any>("/api/ai-agent/gaps", { method: "POST", body: JSON.stringify({ id: g.id, answer, mediaId: g.mediaId || reel }) })
    setBusy(false)
    if (!r.ok) return setErr(r.error || "Could not save")
    toast.success(r.data.indexed ? "Answer added and indexed" : "Answer added"); setOpen(null); setAnswer(""); reload()
  }
  const dismiss = async (g: Gap) => {
    const r = await apiJson("/api/ai-agent/gaps", { method: "PUT", body: JSON.stringify({ id: g.id, action: "dismiss" }) })
    if (!r.ok) return setErr(r.error || "Could not dismiss")
    reload()
  }

  return (
    <section className={`${card} space-y-3`} aria-labelledby="gaps-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="gaps-heading" className={`${HEADING} flex items-center gap-2 text-base font-semibold text-foreground`}><MessageCircleQuestion className="h-4 w-4 text-brand" />Unanswered questions</h3>
        <Link href={samples.length ? `/dashboard/ai-agent/test?q=${encodeURIComponent(samples[0])}` : "/dashboard/ai-agent/test"} className={ghostBtn}><Play className="h-4 w-4" />Test AI</Link>
      </div>
      {samples.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <span>Try:</span>
          {samples.map((q) => <Link key={q} href={`/dashboard/ai-agent/test?q=${encodeURIComponent(q)}`} className="rounded-full border border-border px-2.5 py-0.5 font-medium text-foreground hover:bg-secondary">{q}</Link>)}
        </div>
      )}
      <p className="text-sm text-muted-foreground">Questions people asked that your knowledge did not answer. Add an answer once and the agent uses it from then on.</p>
      <ErrorNote message={error || err} />
      {loading && !data && <p className="text-sm text-muted-foreground"><Loader2 className="mr-1 inline h-4 w-4 animate-spin" />Loading...</p>}
      {data && data.gaps.length === 0 && <p className="text-sm text-muted-foreground">No unanswered questions yet.</p>}
      {data && data.gaps.length > 0 && (
        <ul className="divide-y divide-border">
          {data.gaps.map((g) => (
            <li key={g.id} className="space-y-2 py-3">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <p className="break-words text-sm font-medium text-foreground">{g.question}</p>
                  <p className="text-xs text-muted-foreground">Asked {g.count} time{g.count === 1 ? "" : "s"} · {g.reelTitle || "No Reel"} · last {new Date(g.lastSeen).toLocaleDateString()}</p>
                </div>
                <div className="flex shrink-0 gap-2">
                  <button type="button" className={ghostBtn} onClick={() => { setOpen(open === g.id ? null : g.id); setAnswer(""); setReel(data.reels[0]?.mediaId || "") }}>Add answer</button>
                  <button type="button" className={ghostBtn} onClick={() => dismiss(g)} aria-label={`Dismiss ${g.question}`}>Dismiss</button>
                </div>
              </div>
              {open === g.id && (
                <div className="space-y-2 rounded-xl bg-secondary/40 p-3">
                  {!g.mediaId && (
                    <label className="block text-xs text-muted-foreground">Add it to the Reel
                      <select className={`${field} mt-1`} value={reel} onChange={(e) => setReel(e.target.value)}>
                        {data.reels.length === 0 && <option value="">Add Reel knowledge first</option>}
                        {data.reels.map((r) => <option key={r.mediaId} value={r.mediaId}>{r.title}</option>)}
                      </select>
                    </label>
                  )}
                  <textarea className={`${field} min-h-20`} value={answer} maxLength={800} onChange={(e) => setAnswer(e.target.value)} placeholder="Your answer, as you want the agent to give it" aria-label="Answer" />
                  <button type="button" className={primaryBtn} disabled={busy || !answer.trim() || (!g.mediaId && !reel)} onClick={() => add(g)}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}Save as FAQ</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
