/**
 * Outbound queue: token buckets, enqueue, and the "send now or queue" decision.
 *
 * Who calls this: app/api/instagram/webhook/route.ts (dispatchSend for comment private replies, story replies and rule
 * replies), lib/rewind/* (enqueue past commenters, never inline), lib/outbound/worker.ts (takeToken, pauseBucket),
 * app/api/dashboard/outbound-status (getQueueStatus).
 * Why: keeps webhook latency low (send inline while the account has budget) but never bursts: over budget, the send is
 * stored in outbound_queue and /api/cron/outbound sends it when a token is free. Pure rules: lib/outbound/pacing.ts.
 * Fails OPEN: if migration 41 has not run, dispatchSend sends inline exactly like before.
 */
import { rawQuery } from "@/lib/supabase-server"
import { sendSteps, type SendResult } from "@/lib/messaging/send-steps"
import { pacingConfig, type BucketKind } from "@/lib/outbound/pacing"
import { ENQUEUE_SQL, TAKE_TOKEN_SQL } from "@/lib/outbound/sql"

/** Spends one token atomically. Returns true when the send may go now; null when the table is missing. */
export async function takeToken(userId: number | string, kind: BucketKind, cost = 1): Promise<boolean | null> {
  const cfg = pacingConfig()[kind]
  try {
    // Same math as tryTake() in pacing.ts: refill since updated_at, cap at capacity, spend only if enough.
    const rows = await rawQuery(
      TAKE_TOKEN_SQL,
      [userId, kind, cfg.capacity, cfg.refillPerSec, cost],
    )
    return rows.length > 0
  } catch (e) {
    console.error("[outbound] token bucket unavailable (is migration 41 run?):", (e as Error)?.message)
    return null
  }
}

/** Seconds until the next token for this account and kind (0 when one is free). */
export async function secondsUntilToken(userId: number | string, kind: BucketKind): Promise<number> {
  const cfg = pacingConfig()[kind]
  try {
    const [r] = await rawQuery<{ tokens: number; elapsed: number }>(
      `SELECT tokens, EXTRACT(EPOCH FROM now() - updated_at)::float8 AS elapsed FROM outbound_buckets WHERE user_id=$1 AND bucket=$2`,
      [userId, kind],
    )
    if (!r) return 0
    const t = Math.min(cfg.capacity, Number(r.tokens) + Math.max(0, Number(r.elapsed)) * cfg.refillPerSec)
    return t >= 1 ? 0 : Math.max(1, Math.ceil((1 - t) / cfg.refillPerSec))
  } catch {
    return 60
  }
}

/** Empties the bucket for `pauseSec` after Meta answered with a rate-limit error. */
export async function pauseBucket(userId: number | string, kind: BucketKind, pauseSec: number): Promise<void> {
  const cfg = pacingConfig()[kind]
  try {
    await rawQuery(
      `INSERT INTO outbound_buckets (user_id, bucket, tokens, updated_at) VALUES ($1,$2,$3,now())
       ON CONFLICT (user_id, bucket) DO UPDATE SET tokens = LEAST(outbound_buckets.tokens, 0) + $3, updated_at = now()`,
      [userId, kind, -Math.max(0, pauseSec) * cfg.refillPerSec],
    )
  } catch {
    // table missing: nothing to pause
  }
}

export interface QueuePayload {
  firstRecipient?: Record<string, unknown>
  content?: any
  /** public_reply jobs */
  text?: string
  windowUntil?: string
  log?: { automationId?: string | null; eventType: "comment" | "dm" | "story" | "postback"; triggerText?: string | null }
  after?: { agentStartMediaId?: string; releaseOnFail?: string[]; inboxNote?: string }
}

export interface EnqueueInput {
  userId: number | string
  kind: BucketKind
  idempotencyKey: string
  psid?: string | null
  commentId?: string | null
  payload: QueuePayload
  expiresAt: Date
  runAfter?: Date
  automationId?: string | null
  rewindRunId?: number | null
}

/** Stores one job. Returns "queued", "duplicate" (same idempotency key already exists) or throws on a DB error. */
export async function enqueue(j: EnqueueInput): Promise<"queued" | "duplicate"> {
  const rows = await rawQuery(
    ENQUEUE_SQL,
    [
      j.userId,
      j.kind,
      j.idempotencyKey,
      j.psid ?? null,
      j.commentId ?? null,
      JSON.stringify(j.payload),
      j.expiresAt.toISOString(),
      (j.runAfter ?? new Date()).toISOString(),
      j.automationId ?? null,
      j.rewindRunId ?? null,
    ],
  )
  return rows.length > 0 ? "queued" : "duplicate"
}

export type DispatchResult =
  | { mode: "inline"; ok: boolean; results: SendResult[]; scheduled?: boolean }
  | { mode: "queued" }
  | { mode: "duplicate" }

export interface DispatchInput {
  user: { id: number; access_token: string }
  kind: "dm" | "private_reply"
  psid: string
  firstRecipient: Record<string, unknown>
  content: any
  idempotencyKey: string
  expiresAt: Date
  /** Passed to sendSteps for delayed steps (24h or ad window). */
  windowUntil?: Date
  /** Live comments: Meta allows 100/s and only during the broadcast, so they are never queued. */
  bypassPacing?: boolean
  log?: QueuePayload["log"]
  after?: QueuePayload["after"]
}

/**
 * The webhook's send: inline when the account has budget (low latency, same behaviour as before), otherwise queued.
 * If the queue cannot be used (migration missing, DB error) it sends inline: a delayed DM is better than a lost one.
 */
export async function dispatchSend(d: DispatchInput): Promise<DispatchResult> {
  const inline = async (): Promise<DispatchResult> => {
    const r = await sendSteps(d.user.access_token, d.firstRecipient, d.psid, d.content, { userId: d.user.id, windowUntil: d.windowUntil })
    return { mode: "inline", ...r }
  }
  if (d.bypassPacing) return inline()
  const token = await takeToken(d.user.id, d.kind)
  if (token === null || token === true) return inline()
  try {
    const wait = await secondsUntilToken(d.user.id, d.kind)
    const res = await enqueue({
      userId: d.user.id,
      kind: d.kind,
      idempotencyKey: d.idempotencyKey,
      psid: d.psid,
      commentId: typeof d.firstRecipient?.comment_id === "string" ? (d.firstRecipient.comment_id as string) : null,
      payload: { firstRecipient: d.firstRecipient, content: d.content, windowUntil: d.windowUntil?.toISOString(), log: d.log, after: d.after },
      expiresAt: d.expiresAt,
      runAfter: new Date(Date.now() + wait * 1000),
      automationId: d.log?.automationId ?? null,
    })
    console.log(`[outbound] ${d.kind} for user ${d.user.id} ${res === "queued" ? `queued (next token in ~${wait}s)` : "already queued"}`)
    return { mode: res }
  } catch (e) {
    console.error("[outbound] enqueue failed, sending inline:", (e as Error)?.message)
    return inline()
  }
}

export interface QueueStatus {
  queued: number
  sent24h: number
  failed24h: number
  expired24h: number
  cancelled24h: number
  nextRunAt: string | null
}

/** Counts for the dashboard Queue card. Zeros when migration 41 has not run. */
export async function getQueueStatus(userId: number | string): Promise<QueueStatus> {
  try {
    const [r] = await rawQuery<any>(
      `SELECT
         COUNT(*) FILTER (WHERE status IN ('queued','processing'))::int AS queued,
         COUNT(*) FILTER (WHERE status = 'sent' AND updated_at > now() - interval '24 hours')::int AS sent24h,
         COUNT(*) FILTER (WHERE status = 'failed' AND updated_at > now() - interval '24 hours')::int AS failed24h,
         COUNT(*) FILTER (WHERE status = 'expired' AND updated_at > now() - interval '24 hours')::int AS expired24h,
         COUNT(*) FILTER (WHERE status = 'cancelled' AND updated_at > now() - interval '24 hours')::int AS cancelled24h,
         MIN(run_after) FILTER (WHERE status = 'queued') AS next_run
       FROM outbound_queue WHERE user_id = $1`,
      [userId],
    )
    return {
      queued: r?.queued ?? 0,
      sent24h: r?.sent24h ?? 0,
      failed24h: r?.failed24h ?? 0,
      expired24h: r?.expired24h ?? 0,
      cancelled24h: r?.cancelled24h ?? 0,
      nextRunAt: r?.next_run ? new Date(r.next_run).toISOString() : null,
    }
  } catch {
    return { queued: 0, sent24h: 0, failed24h: 0, expired24h: 0, cancelled24h: 0, nextRunAt: null }
  }
}
