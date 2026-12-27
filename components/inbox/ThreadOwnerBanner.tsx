"use client"

/**
 * "Meta AI is handling this chat" strip under the chat header.
 * Who renders it: components/inbox/ChatWindow.tsx. Data: GET/POST /api/inbox/conversations/thread-control.
 * Why: when Meta Business AI (or Meta's own inbox) owns a conversation, Celra's automations stay silent. The owner must see
 * that, and see honestly whether Celra can take the chat over for them (only with a Facebook Page connection) or how to
 * do it in Meta's settings instead.
 */
import { useEffect, useState } from "react"
import { Bot, Loader2 } from "lucide-react"

type Info = { owner: string | null; message: string | null; canControl: boolean; unavailableReason: string | null }

export function ThreadOwnerBanner({ conversationId }: { conversationId: string }) {
  const [info, setInfo] = useState<Info | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [showHelp, setShowHelp] = useState(false)

  useEffect(() => {
    setInfo(null)
    setNote(null)
    fetch(`/api/inbox/conversations/thread-control?conversationId=${encodeURIComponent(conversationId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setInfo(d))
      .catch(() => {})
  }, [conversationId])

  if (!info?.message) return null
  const ownedElsewhere = info.owner === "other"

  const act = async (action: "take" | "hand_back") => {
    setBusy(true)
    setNote(null)
    try {
      const r = await fetch("/api/inbox/conversations/thread-control", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId, action }),
      })
      const d = await r.json().catch(() => ({}))
      if (r.ok) {
        setInfo({ ...info, owner: d.owner, message: d.owner === "other" ? "Handed back. Meta AI will answer this chat." : null })
      } else {
        setNote(typeof d?.error === "string" ? d.error : "Could not change who handles this chat.")
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <div role="status" className="border-b border-border bg-accent px-4 py-2.5 text-xs text-accent-foreground md:px-6">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Bot className="h-4 w-4 shrink-0 text-brand" aria-hidden />
        <span className="min-w-0 flex-1 font-medium">{info.message}</span>
        {ownedElsewhere && info.canControl && (
          <button
            type="button"
            disabled={busy}
            onClick={() => act("take")}
            className="inline-flex h-8 items-center gap-1.5 rounded-full bg-primary px-3 font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Take over from Meta AI
          </button>
        )}
        {!ownedElsewhere && info.canControl && (
          <button
            type="button"
            disabled={busy}
            onClick={() => act("hand_back")}
            className="inline-flex h-8 items-center rounded-full border border-brand/40 px-3 font-semibold text-brand hover:bg-brand-soft disabled:opacity-60"
          >
            Hand back to Meta AI
          </button>
        )}
        {ownedElsewhere && !info.canControl && (
          <button type="button" onClick={() => setShowHelp((v) => !v)} aria-expanded={showHelp} className="font-semibold text-brand underline-offset-2 hover:underline">
            {showHelp ? "Hide" : "How do I take over?"}
          </button>
        )}
      </div>
      {showHelp && info.unavailableReason && (
        <p className="mt-2 max-w-2xl leading-relaxed text-muted-foreground">
          {info.unavailableReason} To answer this person yourself, reply from the Instagram app or Meta Business Suite, or turn on
          {" "}&ldquo;Take control of conversations with your Business AI&rdquo; in your Meta business settings. Celra will start replying
          again as soon as Meta passes the chat back.
        </p>
      )}
      {note && <p className="mt-2 text-warn">{note}</p>}
    </div>
  )
}
