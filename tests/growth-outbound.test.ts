// Unit tests for outbound pacing (token bucket, reply windows, retry decisions, idempotency). Pure.
import test from "node:test"
import assert from "node:assert/strict"
import {
  DAY_MS,
  DM_SAFETY_MS,
  PRIVATE_REPLY_HARD_CAP_PER_HOUR,
  PRIVATE_REPLY_SAFETY_MS,
  QUEUE_MAX_ATTEMPTS,
  bucketFor,
  decideRetry,
  expiryFor,
  idempotencyKey,
  isExpired,
  normalizeSteps,
  pacingConfig,
  pauseTokens,
  privateReplyKey,
  rateLimitPauseSec,
  refill,
  remainingContent,
  secondsUntil,
  tryTake,
} from "../lib/outbound/pacing.ts"

const T0 = 1_800_000_000_000

test("pacingConfig: defaults 200 DMs/h and 500 private replies/h, private replies never above 700", () => {
  const d = pacingConfig({})
  assert.equal(d.dm.perHour, 200)
  assert.equal(d.private_reply.perHour, 500)
  assert.equal(d.public_reply.perHour, 60)
  assert.equal(pacingConfig({ OUTBOUND_PRIVATE_REPLY_PER_HOUR: "750" }).private_reply.perHour, PRIVATE_REPLY_HARD_CAP_PER_HOUR)
  assert.equal(pacingConfig({ OUTBOUND_DM_PER_HOUR: "50" }).dm.perHour, 50)
  assert.equal(pacingConfig({ OUTBOUND_DM_PER_HOUR: "abc" }).dm.perHour, 200)
  assert.equal(pacingConfig({ OUTBOUND_DM_PER_HOUR: "0" }).dm.perHour, 1)
  // Burst is 5 minutes' worth.
  assert.equal(bucketFor(200).capacity, 17)
  assert.equal(bucketFor(5).capacity, 1)
})

test("token bucket: starts full, drains, refills at the hourly rate, never above capacity", () => {
  const cfg = bucketFor(360) // 0.1 token/s, capacity 30
  let st: any = null
  for (let i = 0; i < 30; i++) {
    const r = tryTake(st, T0, cfg)
    assert.equal(r.ok, true, `take ${i}`)
    st = r.state
  }
  const empty = tryTake(st, T0, cfg)
  assert.equal(empty.ok, false)
  assert.equal(empty.waitSec, 10)
  const later = tryTake(st, T0 + 10_000, cfg)
  assert.equal(later.ok, true)
  assert.equal(refill(0, 1e9, cfg), cfg.capacity)
  assert.equal(refill(5, -100, cfg), 5) // clock going backwards never adds tokens
})

test("200/hour over one hour never exceeds 200 + burst", () => {
  const cfg = bucketFor(200)
  let st: any = null
  let sent = 0
  for (let t = 0; t <= 3600; t += 1) {
    const r = tryTake(st, T0 + t * 1000, cfg)
    st = r.state
    if (r.ok) sent++
  }
  assert.ok(sent <= 200 + cfg.capacity, `sent ${sent}`)
  assert.ok(sent >= 200, `sent ${sent}`)
})

test("pause after a rate-limit error keeps the bucket empty for that long", () => {
  const cfg = bucketFor(360)
  const st = { tokens: pauseTokens(300, cfg), updatedAtMs: T0 }
  assert.equal(tryTake(st, T0 + 299_000, cfg).ok, false)
  assert.equal(tryTake(st, T0 + 310_000, cfg).ok, true)
  assert.equal(secondsUntil(1, cfg), 0)
  assert.equal(rateLimitPauseSec(), 300)
  assert.equal(rateLimitPauseSec(20), 20)
  assert.equal(rateLimitPauseSec(99999), 3600)
})

test("expiry: private reply 7 days minus margin; DM 24h or the ad window, minus margin", () => {
  assert.equal(expiryFor("private_reply", T0), T0 + 7 * DAY_MS - PRIVATE_REPLY_SAFETY_MS)
  assert.equal(expiryFor("dm", T0), T0 + DAY_MS - DM_SAFETY_MS)
  assert.equal(expiryFor("dm", T0, T0 + 7 * DAY_MS), T0 + 7 * DAY_MS - DM_SAFETY_MS)
  assert.equal(expiryFor("dm", T0, T0 + 1000), T0 + DAY_MS - DM_SAFETY_MS) // an ad window shorter than 24h never shortens it
  assert.equal(isExpired(T0, T0), true)
  assert.equal(isExpired(T0 + 1, T0), false)
  assert.equal(isExpired(NaN, T0), true)
})

test("decideRetry: transient retries with backoff, permanent fails, window expires", () => {
  const transient = { kind: "transient" as const, reason: "server" }
  const r1 = decideRetry({ classification: transient, attempts: 1, nowMs: T0, expiresAtMs: T0 + DAY_MS, rand: () => 0.5 })
  assert.deepEqual(r1, { action: "retry", runAtMs: T0 + 60_000 })
  const r3 = decideRetry({ classification: transient, attempts: 3, nowMs: T0, expiresAtMs: T0 + DAY_MS, rand: () => 0.5 })
  assert.deepEqual(r3, { action: "retry", runAtMs: T0 + 300_000 })
  assert.deepEqual(decideRetry({ classification: transient, attempts: 1, nowMs: T0, expiresAtMs: T0 + DAY_MS, retryAfterSec: 30 }), { action: "retry", runAtMs: T0 + 30_000 })
  assert.equal(decideRetry({ classification: transient, attempts: QUEUE_MAX_ATTEMPTS, nowMs: T0, expiresAtMs: T0 + DAY_MS }).action, "fail")
  assert.equal(decideRetry({ classification: transient, attempts: 1, nowMs: T0, expiresAtMs: T0 + 1000, rand: () => 0.5 }).action, "expire")
  assert.equal(decideRetry({ classification: { kind: "permanent", reason: "token" }, attempts: 1, nowMs: T0, expiresAtMs: T0 + DAY_MS }).action, "fail")
  assert.equal(decideRetry({ classification: { kind: "permanent", reason: "window" }, attempts: 1, nowMs: T0, expiresAtMs: T0 + DAY_MS }).action, "expire")
})

test("idempotency keys: stable per (account, recipient, event) and collision-free across splits", () => {
  assert.equal(idempotencyKey(1, "abc", "e1"), idempotencyKey("1", "abc", "e1"))
  assert.notEqual(idempotencyKey(1, "ab", "ce1"), idempotencyKey(1, "abc", "e1"))
  assert.notEqual(idempotencyKey(1, "abc", "e1"), idempotencyKey(2, "abc", "e1"))
  assert.equal(privateReplyKey(5, "c9"), privateReplyKey(5, "c9"))
  assert.notEqual(privateReplyKey(5, "c9"), privateReplyKey(5, "c10"))
})

test("remainingContent never resends steps that went out", () => {
  const seq = { steps: [{ text: "a" }, { text: "b", delay_seconds: 30 }, { text: "c", delay_seconds: 5 }] }
  assert.deepEqual(remainingContent(seq, 1), { steps: [{ text: "b", delay_seconds: 0 }, { text: "c", delay_seconds: 5 }] })
  assert.equal(remainingContent(seq, 3), null)
  assert.equal(remainingContent({ message: "hi" }, 1), null)
  assert.equal(normalizeSteps({ message: "hi" })[0].text, "hi")
  assert.equal(remainingContent({ message: "hi" }, 0)?.steps[0].text, "hi")
})
