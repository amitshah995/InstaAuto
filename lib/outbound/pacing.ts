/**
 * Outbound pacing rules. Pure: no database, no network, no app imports (unit-testable with plain node).
 *
 * Who calls this: lib/outbound/queue.ts (token bucket + enqueue), lib/outbound/worker.ts (expiry, retry decisions),
 * lib/rewind/* (expiry of past comments), app/api/instagram/webhook/route.ts (keys and expiry for each send),
 * tests/growth-outbound.test.ts.
 * Why it exists: before, every DM was sent inline from the webhook, so a viral post could burst hundreds of DMs in a
 * minute. Each account now has a token bucket per kind of send; anything over budget waits in outbound_queue.
 *
 * Meta's numbers (read 2026-12-27, https://developers.facebook.com/documentation/instagram-platform/overview):
 *  - Private Replies to comments on posts/reels: 750 calls per hour per Instagram professional account.
 *  - Private Replies to Live comments: 100 calls per second (we never pace those, the broadcast is short).
 *  - Send API text: 100 calls per second per account.
 *  - Standard window 24h; after a Click-to-Direct ad it "may last up to 7 days" from the person's message.
 * Private replies: one message per comment, within 7 days of the comment
 * (https://developers.facebook.com/documentation/instagram-platform/private-replies).
 * Our defaults are far below Meta's ceilings on purpose (account safety): 200 DMs/hour, 500 private replies/hour,
 * private replies hard-capped at 700/hour even if the env asks for more.
 */

export type BucketKind = "dm" | "private_reply" | "public_reply"

export interface BucketConfig {
  perHour: number
  /** Largest burst allowed: 5 minutes' worth of the hourly budget, at least 1. */
  capacity: number
  refillPerSec: number
}

export const PRIVATE_REPLY_HARD_CAP_PER_HOUR = 700 // Meta: 750/hour. Never configurable above this.
const HOUR_S = 3600

function intFrom(raw: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number.parseInt(String(raw ?? ""), 10)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

export function bucketFor(perHour: number): BucketConfig {
  return { perHour, capacity: Math.max(1, Math.ceil(perHour / 12)), refillPerSec: perHour / HOUR_S }
}

/** Per-account budgets from the environment (OUTBOUND_DM_PER_HOUR, OUTBOUND_PRIVATE_REPLY_PER_HOUR, OUTBOUND_PUBLIC_REPLY_PER_HOUR). */
export function pacingConfig(env: Record<string, string | undefined> = process.env): Record<BucketKind, BucketConfig> {
  return {
    dm: bucketFor(intFrom(env.OUTBOUND_DM_PER_HOUR, 200, 1, 3600)),
    private_reply: bucketFor(intFrom(env.OUTBOUND_PRIVATE_REPLY_PER_HOUR, 500, 1, PRIVATE_REPLY_HARD_CAP_PER_HOUR)),
    public_reply: bucketFor(intFrom(env.OUTBOUND_PUBLIC_REPLY_PER_HOUR, 60, 1, 600)),
  }
}

/** Tokens after `elapsedSec` of refill. Negative tokens are a pause ("debt") set after a Meta rate-limit error. */
export function refill(tokens: number, elapsedSec: number, cfg: BucketConfig): number {
  return Math.min(cfg.capacity, tokens + Math.max(0, elapsedSec) * cfg.refillPerSec)
}

export interface BucketState {
  tokens: number
  updatedAtMs: number
}

/**
 * Tries to spend `cost` tokens. A bucket never seen starts full. Mirrors the SQL in lib/outbound/queue.ts (takeToken),
 * which does the same thing atomically in one statement.
 */
export function tryTake(
  state: BucketState | null,
  nowMs: number,
  cfg: BucketConfig,
  cost = 1,
): { ok: boolean; state: BucketState; waitSec: number } {
  const current = state ? refill(state.tokens, (nowMs - state.updatedAtMs) / 1000, cfg) : cfg.capacity
  if (current >= cost) return { ok: true, state: { tokens: current - cost, updatedAtMs: nowMs }, waitSec: 0 }
  return { ok: false, state: state ?? { tokens: current, updatedAtMs: nowMs }, waitSec: secondsUntil(current, cfg, cost) }
}

/** Seconds until `cost` tokens are available, rounded up (at least 1). */
export function secondsUntil(tokens: number, cfg: BucketConfig, cost = 1): number {
  if (tokens >= cost) return 0
  return Math.max(1, Math.ceil((cost - tokens) / cfg.refillPerSec))
}

/** Tokens to set so the bucket stays empty for `pauseSec` (used after a Meta rate-limit error). */
export function pauseTokens(pauseSec: number, cfg: BucketConfig): number {
  return -Math.max(0, pauseSec) * cfg.refillPerSec
}

// ---------- reply windows ----------

export const DAY_MS = 24 * 60 * 60 * 1000
/** A private reply is allowed 7 days after the comment. We stop 6 hours earlier so a late retry never breaks the rule. */
export const PRIVATE_REPLY_SAFETY_MS = 6 * 60 * 60 * 1000
/** DMs: stop 5 minutes before the 24h (or ad) window closes. */
export const DM_SAFETY_MS = 5 * 60 * 1000

/** Last moment a job may still be sent. eventAtMs = the comment time (private reply) or the person's last message (DM). */
export function expiryFor(kind: BucketKind, eventAtMs: number, adWindowUntilMs?: number | null): number {
  if (kind === "private_reply" || kind === "public_reply") return eventAtMs + 7 * DAY_MS - PRIVATE_REPLY_SAFETY_MS
  const standard = eventAtMs + DAY_MS
  const ad = adWindowUntilMs && Number.isFinite(adWindowUntilMs) ? adWindowUntilMs : 0
  return Math.max(standard, ad) - DM_SAFETY_MS
}

export function isExpired(expiresAtMs: number, nowMs: number): boolean {
  return !Number.isFinite(expiresAtMs) || nowMs >= expiresAtMs
}

// ---------- retries ----------

/** Waits between queue attempts (seconds): 1, 2, 5, 15, 30, 60 minutes. */
export const QUEUE_RETRY_DELAYS_SEC = [60, 120, 300, 900, 1800, 3600]
export const QUEUE_MAX_ATTEMPTS = QUEUE_RETRY_DELAYS_SEC.length + 1

export type RetryDecision =
  | { action: "retry"; runAtMs: number }
  | { action: "fail"; reason: string }
  | { action: "expire"; reason: string }

/**
 * What to do after a failed attempt. classification comes from lib/messaging/retry.ts classifyFailure.
 * attempts = attempts made so far (1 after the first try). Retry-After from Meta wins over our schedule.
 */
export function decideRetry(i: {
  classification: { kind: "transient" | "permanent"; reason: string }
  attempts: number
  nowMs: number
  expiresAtMs: number
  retryAfterSec?: number
  maxAttempts?: number
  rand?: () => number
}): RetryDecision {
  if (i.classification.kind === "permanent") {
    if (i.classification.reason === "window") return { action: "expire", reason: "Meta's reply window had closed" }
    return { action: "fail", reason: `Meta refused the message (${i.classification.reason})` }
  }
  const max = i.maxAttempts ?? QUEUE_MAX_ATTEMPTS
  if (i.attempts >= max) return { action: "fail", reason: `Gave up after ${i.attempts} attempts (${i.classification.reason})` }
  const base = QUEUE_RETRY_DELAYS_SEC[Math.min(i.attempts - 1, QUEUE_RETRY_DELAYS_SEC.length - 1)] ?? 60
  const rand = i.rand ?? Math.random
  const jittered = Math.round(base * (0.8 + rand() * 0.4))
  const waitSec = i.retryAfterSec && i.retryAfterSec > 0 ? Math.max(i.retryAfterSec, 1) : jittered
  const runAtMs = i.nowMs + waitSec * 1000
  if (runAtMs >= i.expiresAtMs) return { action: "expire", reason: "Reply window would close before the next retry" }
  return { action: "retry", runAtMs }
}

/** How long to pause an account's bucket after Meta said "slow down". */
export function rateLimitPauseSec(retryAfterSec?: number): number {
  return retryAfterSec && retryAfterSec > 0 ? Math.min(retryAfterSec, 3600) : 300
}

// ---------- idempotency ----------

/**
 * One key per (account, recipient, trigger event). Parts are length-prefixed so different splits can never collide.
 * The same comment always gets the same key, so the live webhook, the reconcile cron and Rewind can never queue two
 * private replies for one comment.
 */
export function idempotencyKey(userId: string | number, recipient: string, triggerEvent: string): string {
  const part = (v: string | number) => `${String(v).length}:${v}`
  return `ob_${part(userId)}_${part(recipient)}_${part(triggerEvent)}`
}

/** The key for the one private reply a comment may get. */
export function privateReplyKey(userId: string | number, commentId: string): string {
  return idempotencyKey(userId, `comment:${commentId}`, `private_reply:${commentId}`)
}

// ---------- partial sequences ----------

/** Same step normalisation as sendSteps (lib/messaging/send-steps.ts). */
export function normalizeSteps(content: any): any[] {
  if (Array.isArray(content?.steps) && content.steps.length > 0) return content.steps
  return [
    {
      text: content?.message,
      card: content?.card,
      quick_replies: content?.quick_replies,
      cards: content?.cards,
      delay_seconds: content?.delay_seconds,
    },
  ]
}

/** Content still to send after `sentCount` steps went out, or null when nothing is left. Delay of the new first step is dropped. */
export function remainingContent(content: any, sentCount: number): { steps: any[] } | null {
  const steps = normalizeSteps(content).slice(Math.max(0, sentCount))
  if (steps.length === 0) return null
  return { steps: steps.map((s, i) => (i === 0 ? { ...s, delay_seconds: 0 } : s)) }
}

/**
 * How a queued sendSteps run ended. sendSteps returns one result per step it reached, in order; a Payment link / Document
 * block that cannot be built is skipped (ok:false) and the sequence goes on, so "how many results are ok" is NOT the index
 * of the failed step. resumeAt is the index of the step that stopped the run (retry from there, never resend a step).
 *  - done: the last step reached went out (or the rest was handed to the delayed-step scheduler).
 */
export function queuedRunOutcome(r: { ok: boolean; scheduled?: boolean; results: Array<{ ok: boolean }> }): { done: true } | { done: false; resumeAt: number; anySent: boolean } {
  const n = r.results.length
  if (r.ok || r.scheduled || (n > 0 && r.results[n - 1].ok)) return { done: true }
  return { done: false, resumeAt: Math.max(0, n - 1), anySent: r.results.some((x) => x.ok) }
}
