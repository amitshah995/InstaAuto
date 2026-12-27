/**
 * Outbound queue worker: sends due jobs from outbound_queue within each account's budget.
 *
 * Who calls this: app/api/cron/outbound/route.ts (every minute from an external pinger, see docs/SCHEDULER.md) and
 * app/api/cron/process-scheduled/route.ts (one extra stage, so an existing every-minute pinger also drains the queue).
 * Why: jobs land here when the webhook had no budget (lib/outbound/queue.ts) or from Rewind (lib/rewind/*).
 * Each job: expired -> dropped with a reason; another app owns the chat -> cancelled; no token -> pushed back to when
 * one is free; else sent once (no inline retry loop), and on failure retried with backoff only for transient errors
 * (decideRetry in lib/outbound/pacing.ts). Claiming uses FOR UPDATE SKIP LOCKED so overlapping runs never double-send.
 */
import { getSupabaseServerClient, rawQuery } from "@/lib/supabase-server"
import { sendSteps } from "@/lib/messaging/send-steps"
import { classifyFailure } from "@/lib/messaging/retry"
import { emitEvent } from "@/lib/webhooks/events"
import { threadBlocked } from "@/lib/handover/store"
import { decideRetry, isExpired, queuedRunOutcome, rateLimitPauseSec, remainingContent, type BucketKind } from "@/lib/outbound/pacing"
import { pauseBucket, secondsUntilToken, takeToken, type QueuePayload } from "@/lib/outbound/queue"
import { CLAIM_JOBS_SQL } from "@/lib/outbound/sql"

interface Job {
  id: number
  user_id: number
  kind: BucketKind
  psid: string | null
  comment_id: string | null
  payload: QueuePayload
  attempts: number
  expires_at: string
  automation_id: string | null
  rewind_run_id: number | null
}

async function claim(limit: number): Promise<Job[]> {
  return rawQuery<Job>(
    CLAIM_JOBS_SQL,
    [limit],
  )
}

async function finish(job: Job, status: "sent" | "failed" | "expired" | "cancelled", reason?: string, error?: string) {
  await rawQuery(
    `UPDATE outbound_queue SET status=$2, drop_reason=$3, last_error=$4, locked_at=NULL, updated_at=now(),
            sent_at = CASE WHEN $2='sent' THEN now() ELSE sent_at END
      WHERE id=$1`,
    [job.id, status, reason ?? null, error ? error.slice(0, 500) : null],
  )
}

/** Puts a job back without counting the attempt (no token yet). */
async function deferNoBudget(job: Job, waitSec: number) {
  await rawQuery(
    `UPDATE outbound_queue SET status='queued', attempts=GREATEST(0, attempts-1), locked_at=NULL, updated_at=now(),
            run_after = now() + ($2 || ' seconds')::interval WHERE id=$1`,
    [job.id, String(Math.max(1, waitSec))],
  )
}

async function retryLater(job: Job, runAtMs: number, error: string, payload?: QueuePayload, kind?: BucketKind) {
  await rawQuery(
    `UPDATE outbound_queue SET status='queued', locked_at=NULL, updated_at=now(), run_after=$2, last_error=$3,
            payload = COALESCE($4::jsonb, payload), kind = COALESCE($5, kind) WHERE id=$1`,
    [job.id, new Date(runAtMs).toISOString(), error.slice(0, 500), payload ? JSON.stringify(payload) : null, kind ?? null],
  )
}

async function logRun(job: Job, status: "sent" | "failed", error?: string | null) {
  const log = job.payload?.log
  if (!log) return
  try {
    await rawQuery(
      `INSERT INTO automation_runs (user_id, automation_id, event_type, trigger_text, matched, action_status, error_message)
       VALUES ($1,$2,$3,$4,TRUE,$5,$6)`,
      [job.user_id, log.automationId ?? null, log.eventType, log.triggerText ?? null, status, error ?? (job.rewind_run_id ? "Sent by Rewind" : "Sent from queue")],
    )
  } catch (e) {
    console.error("[outbound] could not write automation_runs:", (e as Error)?.message)
  }
  const data = { automation_id: log.automationId ?? null, source: log.eventType, igsid: job.psid, trigger_text: log.triggerText ?? null }
  if (status === "sent") await emitEvent(job.user_id, "dm_sent", data)
  else await emitEvent(job.user_id, "dm_failed", { ...data, error: error ?? null })
}

/** Inbox copy of what was sent, like the webhook does for inline sends. Best effort. */
async function saveToInbox(job: Job, user: any, texts: Array<{ text: string; messageId?: string }>) {
  if (!job.psid || texts.length === 0) return
  try {
    const [conv] = await rawQuery<{ id: string }>(`SELECT id FROM conversations WHERE user_id=$1 AND recipient_id=$2 LIMIT 1`, [job.user_id, job.psid])
    let convId = conv?.id
    if (!convId) {
      const [created] = await rawQuery<{ id: string }>(
        `INSERT INTO conversations (user_id, recipient_id, recipient_username, last_message_at) VALUES ($1,$2,$3,now()) RETURNING id`,
        [job.user_id, job.psid, `cnt_${job.psid.slice(0, 5)}...`],
      )
      convId = created?.id
    } else {
      await rawQuery(`UPDATE conversations SET last_message_at=now() WHERE id=$1`, [convId])
    }
    if (!convId) return
    for (const t of texts) {
      await rawQuery(
        `INSERT INTO messages (id, conversation_id, user_id, sender_id, sender_username, content, is_from_instagram)
         VALUES ($1,$2,$3,$4,$5,$6,FALSE) ON CONFLICT (id) DO NOTHING`,
        [t.messageId || `mid_queue_${job.id}_${Math.random()}`, convId, job.user_id, user.business_account_id ?? job.user_id, user.username ?? "me", t.text || "[Sent rich card]"],
      )
    }
  } catch (e) {
    console.error("[outbound] could not save to inbox:", (e as Error)?.message)
  }
}

/** conversations.human_handled for this person. Fails open (false) when the row or column is missing. */
async function humanHandling(userId: number, psid: string): Promise<boolean> {
  try {
    const [c] = await rawQuery<{ human_handled: boolean | null }>(`SELECT human_handled FROM conversations WHERE user_id=$1 AND recipient_id=$2 LIMIT 1`, [userId, psid])
    return c?.human_handled === true
  } catch {
    return false
  }
}

async function releaseClaims(job: Job) {
  const keys = job.payload?.after?.releaseOnFail ?? []
  if (keys.length === 0) return
  await rawQuery(`DELETE FROM processed_events WHERE event_id = ANY($1::text[])`, [keys]).catch(() => {})
}

async function sendPublicReply(token: string, commentId: string, text: string) {
  try {
    const res = await fetch(`https://graph.instagram.com/v24.0/${encodeURIComponent(commentId)}/replies?access_token=${encodeURIComponent(token)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: text }),
      signal: AbortSignal.timeout(10_000),
    })
    const j: any = await res.json().catch(() => ({}))
    const retryAfter = Number(res.headers.get("retry-after"))
    if (j?.error || !res.ok) return { ok: false, status: res.status, error: j?.error ?? { message: `HTTP ${res.status}` }, retryAfterSec: retryAfter > 0 ? retryAfter : undefined }
    return { ok: true }
  } catch {
    return { ok: false, networkError: true }
  }
}

export interface OutboundSummary {
  claimed: number
  sent: number
  deferred: number
  retrying: number
  failed: number
  expired: number
  cancelled: number
}

async function processOne(job: Job, users: Map<number, any>, s: OutboundSummary) {
  const now = Date.now()
  const expiresMs = new Date(job.expires_at).getTime()
  if (isExpired(expiresMs, now)) {
    await finish(job, "expired", "Meta's reply window closed before a send slot was free")
    await releaseClaims(job)
    s.expired++
    return
  }
  let user = users.get(job.user_id)
  if (user === undefined) {
    const supabase = await getSupabaseServerClient()
    const { data } = await supabase.from("users").select("*").eq("id", job.user_id).single()
    user = data ?? null
    users.set(job.user_id, user)
  }
  if (!user?.access_token || user.access_token === "REVOKED") {
    await finish(job, "failed", "Instagram is not connected")
    s.failed++
    return
  }
  if (job.psid && (await threadBlocked(job.user_id, job.psid))) {
    await finish(job, "cancelled", "Meta AI is handling this chat")
    await releaseClaims(job)
    s.cancelled++
    return
  }
  // Human handoff (Inbox "I'll take it"): the webhook checked it before queuing a DM reply, but a person may take over
  // while the job waits. Same scope as the webhook: DM / postback replies only (comment replies never checked it).
  if (job.psid && (job.payload?.log?.eventType === "dm" || job.payload?.log?.eventType === "postback") && (await humanHandling(job.user_id, job.psid))) {
    await finish(job, "cancelled", "A person on your team is handling this chat")
    await releaseClaims(job)
    s.cancelled++
    return
  }
  const got = await takeToken(job.user_id, job.kind)
  if (got === false) {
    await deferNoBudget(job, await secondsUntilToken(job.user_id, job.kind))
    s.deferred++
    return
  }

  if (job.kind === "public_reply") {
    const r = await sendPublicReply(user.access_token, String(job.comment_id), String(job.payload?.text ?? ""))
    if (r.ok) {
      await finish(job, "sent")
      s.sent++
      return
    }
    const cls = classifyFailure(r as any)
    if (cls.reason === "rate_limit") await pauseBucket(job.user_id, job.kind, rateLimitPauseSec((r as any).retryAfterSec))
    const d = decideRetry({ classification: cls, attempts: job.attempts, nowMs: Date.now(), expiresAtMs: expiresMs, retryAfterSec: (r as any).retryAfterSec })
    if (d.action === "retry") {
      await retryLater(job, d.runAtMs, JSON.stringify((r as any).error ?? "network"))
      s.retrying++
    } else {
      await finish(job, d.action === "expire" ? "expired" : "failed", d.reason, JSON.stringify((r as any).error ?? "network"))
      d.action === "expire" ? s.expired++ : s.failed++
    }
    return
  }

  const p = job.payload ?? {}
  const windowUntil = p.windowUntil ? new Date(p.windowUntil) : new Date(expiresMs)
  const r = await sendSteps(user.access_token, p.firstRecipient ?? { id: job.psid }, String(job.psid), p.content ?? {}, {
    userId: job.user_id,
    windowUntil,
    recordFailures: false,
  })
  const sentTexts = r.results.filter((x) => x.ok).map((x) => ({ text: x.text, messageId: x.messageId }))
  await saveToInbox(job, user, sentTexts)
  const outcome = queuedRunOutcome(r)
  if (outcome.done) {
    await finish(job, "sent")
    await logRun(job, "sent")
    if (p.after?.agentStartMediaId && job.psid) {
      // Lazy import: the agent runtime is only needed for agent rules.
      const { commitAgentStart } = await import("@/lib/agent/runtime")
      await commitAgentStart(user, job.psid, p.after.agentStartMediaId)
    }
    s.sent++
    return
  }

  const last = r.results[r.results.length - 1]
  if (last?.quota) {
    await finish(job, "failed", "Plan DM limit reached", last.error)
    await logRun(job, "failed", last.error)
    await releaseClaims(job)
    s.failed++
    return
  }
  const cls = classifyFailure({ status: last?.failure?.status, error: last?.failure?.error, networkError: last?.failure?.networkError })
  if (cls.reason === "rate_limit") await pauseBucket(job.user_id, job.kind, rateLimitPauseSec(last?.failure?.retryAfterSec))
  const d = decideRetry({ classification: cls, attempts: job.attempts, nowMs: Date.now(), expiresAtMs: expiresMs, retryAfterSec: last?.failure?.retryAfterSec })
  if (d.action === "retry") {
    // Steps that already went out are never sent again: keep only the rest, addressed to the person directly.
    let payload: QueuePayload | undefined
    let kind: BucketKind | undefined
    if (!outcome.done && outcome.anySent && job.psid) {
      // Index of the failed step, not the count of sent ones: a skipped block step in between would shift it.
      const rest = remainingContent(p.content, outcome.resumeAt)
      payload = { ...p, content: rest ?? { steps: [] }, firstRecipient: { id: job.psid } }
      kind = "dm"
    }
    await retryLater(job, d.runAtMs, String(last?.error ?? "send failed"), payload, kind)
    s.retrying++
    return
  }
  await finish(job, d.action === "expire" ? "expired" : "failed", d.reason, last?.error)
  await logRun(job, "failed", d.reason)
  if (sentTexts.length === 0) await releaseClaims(job)
  d.action === "expire" ? s.expired++ : s.failed++
}

/**
 * Processes due jobs in bounded batches until none are due, `maxJobs` were handled or the time budget is spent
 * (Vercel functions stop at 60 s). Returns counts for the cron response.
 */
export async function processOutbound(opts: { batch?: number; maxJobs?: number; budgetMs?: number } = {}): Promise<OutboundSummary | { error: string }> {
  const batch = opts.batch ?? 20
  const maxJobs = opts.maxJobs ?? 100
  const budgetMs = opts.budgetMs ?? 40_000
  const started = Date.now()
  const s: OutboundSummary = { claimed: 0, sent: 0, deferred: 0, retrying: 0, failed: 0, expired: 0, cancelled: 0 }
  const users = new Map<number, any>()
  try {
    while (s.claimed < maxJobs && Date.now() - started < budgetMs) {
      const jobs = await claim(Math.min(batch, maxJobs - s.claimed))
      s.claimed += jobs.length
      for (const job of jobs) {
        try {
          await processOne(job, users, s)
        } catch (e) {
          console.error("[outbound] job crashed", job.id, (e as Error)?.message)
          await retryLater(job, Date.now() + 5 * 60_000, String((e as Error)?.message || e)).catch(() => {})
          s.retrying++
        }
      }
      // Only deferred jobs means every due account is out of budget: stop instead of spinning.
      if (jobs.length < batch || jobs.length === 0) break
    }
  } catch (e) {
    return { error: `Outbound queue unavailable (is migration 41 run?): ${(e as Error)?.message}` }
  }
  return s
}
