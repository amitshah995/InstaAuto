// Unit tests for conversation ownership (Meta Business AI handover). Pure, no network, no database.
import test from "node:test"
import assert from "node:assert/strict"
import {
  EMPTY_THREAD_STATE,
  applyMessagingDelivery,
  applySendRefused,
  applySignal,
  applyStandby,
  customerIdOf,
  describeOwner,
  isNotThreadOwnerError,
  mayAutoReply,
  ourAppIds,
  parseHandoverEvent,
  standbyEvents,
} from "../lib/handover/protocol.ts"
import { classifyFailure } from "../lib/messaging/retry.ts"

const NOW = 1_800_000_000_000

test("parseHandoverEvent reads pass / take / request / admin_text by shape", () => {
  assert.deepEqual(parseHandoverEvent({ pass_thread_control: { previous_owner_app_id: "9", new_owner_app_id: 123, metadata: "m" } }), {
    kind: "pass",
    newOwnerAppId: "123",
    previousOwnerAppId: "9",
    metadata: "m",
  })
  assert.equal(parseHandoverEvent({ take_thread_control: { previous_owner_app_id: null, new_owner_app_id: "5" } })?.kind, "take")
  assert.deepEqual(parseHandoverEvent({ request_thread_control: { requested_owner_app_id: "7" } }), { kind: "request", requestedOwnerAppId: "7", metadata: null })
  assert.deepEqual(parseHandoverEvent({ message: { admin_text: "Handed off", handoff_reason: "human_requested" } }), {
    kind: "admin_handoff",
    handoffReason: "human_requested",
  })
  // An ordinary message, or admin_text riding on a real text, is not a handover.
  assert.equal(parseHandoverEvent({ message: { mid: "m1", text: "hi" } }), null)
  assert.equal(parseHandoverEvent({ message: { text: "hi", admin_text: "x" } }), null)
  assert.equal(parseHandoverEvent(null), null)
  assert.equal(parseHandoverEvent({ pass_thread_control: "bad" }), null)
})

test("pass_thread_control to us (or to an unknown id we cannot check) makes us the owner", () => {
  const ids = ["111"]
  const toUs = applySignal(EMPTY_THREAD_STATE, { kind: "pass", newOwnerAppId: "111", previousOwnerAppId: "999", metadata: null }, ids, NOW)
  assert.equal(toUs.owner, "us")
  const toOther = applySignal(EMPTY_THREAD_STATE, { kind: "pass", newOwnerAppId: "999", previousOwnerAppId: "111", metadata: null }, ids, NOW)
  assert.equal(toOther.owner, "other")
  // Our ids not configured: Meta sends pass_thread_control to the receiving app, so it was passed to us.
  assert.equal(applySignal(EMPTY_THREAD_STATE, { kind: "pass", newOwnerAppId: "999", previousOwnerAppId: null, metadata: null }, [], NOW).owner, "us")
  assert.equal(applySignal(EMPTY_THREAD_STATE, { kind: "pass", newOwnerAppId: null, previousOwnerAppId: null, metadata: null }, ids, NOW).owner, "us")
})

test("take_thread_control means someone took it from us unless the new owner is us", () => {
  assert.equal(applySignal(EMPTY_THREAD_STATE, { kind: "take", newOwnerAppId: "999", previousOwnerAppId: "111", metadata: null }, ["111"], NOW).owner, "other")
  assert.equal(applySignal(EMPTY_THREAD_STATE, { kind: "take", newOwnerAppId: null, previousOwnerAppId: "111", metadata: null }, [], NOW).owner, "other")
  assert.equal(applySignal(EMPTY_THREAD_STATE, { kind: "take", newOwnerAppId: "111", previousOwnerAppId: null, metadata: null }, ["111"], NOW).owner, "us")
})

test("request_thread_control does not change ownership; admin handoff gives it to us with the reason", () => {
  const prev = { ...EMPTY_THREAD_STATE, owner: "us" as const }
  assert.equal(applySignal(prev, { kind: "request", requestedOwnerAppId: "7", metadata: null }, [], NOW), prev)
  const s = applySignal({ ...EMPTY_THREAD_STATE, owner: "other" }, { kind: "admin_handoff", handoffReason: "purchase_intent" }, [], NOW)
  assert.equal(s.owner, "us")
  assert.equal(s.handoffReason, "purchase_intent")
})

test("standby marks other; a normal delivery clears a hint but not an explicit pass/take", () => {
  const sb = applyStandby(EMPTY_THREAD_STATE, NOW)
  assert.equal(sb.owner, "other")
  assert.equal(mayAutoReply(sb), false)
  assert.equal(applyMessagingDelivery(sb, NOW + 1).owner, "idle")
  const explicit = applySignal(EMPTY_THREAD_STATE, { kind: "take", newOwnerAppId: "999", previousOwnerAppId: null, metadata: null }, ["111"], NOW)
  assert.equal(applyMessagingDelivery(explicit, NOW + 1).owner, "other")
  const refused = applySendRefused(EMPTY_THREAD_STATE, NOW)
  assert.equal(refused.owner, "other")
  assert.equal(applyMessagingDelivery(refused, NOW + 1).owner, "idle")
  // Not "other": unchanged object.
  const us = { ...EMPTY_THREAD_STATE, owner: "us" as const }
  assert.equal(applyMessagingDelivery(us, NOW), us)
})

test("mayAutoReply only refuses when another app owns the chat", () => {
  assert.equal(mayAutoReply(null), true)
  assert.equal(mayAutoReply(EMPTY_THREAD_STATE), true)
  assert.equal(mayAutoReply({ owner: "idle" }), true)
  assert.equal(mayAutoReply({ owner: "us" }), true)
  assert.equal(mayAutoReply({ owner: "other" }), false)
})

test("helpers: standby items, customer id (echo flips), our app ids, not-owner errors", () => {
  assert.deepEqual(standbyEvents({ standby: [{ a: 1 }] }), [{ a: 1 }])
  assert.deepEqual(standbyEvents({ messaging: [] }), [])
  assert.equal(customerIdOf({ sender: { id: "c1" }, recipient: { id: "biz" } }), "c1")
  assert.equal(customerIdOf({ sender: { id: "biz" }, recipient: { id: "c1" }, message: { is_echo: true } }), "c1")
  assert.deepEqual(ourAppIds({ META_APP_ID: "1", INSTAGRAM_APP_ID: "2", NEXT_PUBLIC_INSTAGRAM_APP_ID: "2" }), ["1", "2"])
  assert.deepEqual(ourAppIds({}), [])
  assert.equal(isNotThreadOwnerError({ code: 100, error_subcode: 2534037 }), true)
  assert.equal(isNotThreadOwnerError({ code: 10, error_subcode: 2018300 }), true)
  assert.equal(isNotThreadOwnerError({ code: 100 }), false)
  assert.equal(isNotThreadOwnerError(null), false)
})

test("classifyFailure: not-thread-owner and 'bothersome' are permanent, never retried", () => {
  assert.deepEqual(classifyFailure({ error: { code: 100, error_subcode: 2534037 } }), { kind: "permanent", reason: "thread_owner" })
  assert.deepEqual(classifyFailure({ error: { code: 10, error_subcode: 2018300 } }), { kind: "permanent", reason: "thread_owner" })
  assert.deepEqual(classifyFailure({ error: { code: 613, error_subcode: 2018338 } }), { kind: "permanent", reason: "spam" })
  // Plain 613 is still a retryable rate limit.
  assert.equal(classifyFailure({ error: { code: 613, error_subcode: 2534040 } }).kind, "transient")
})

test("describeOwner: Meta AI vs Meta inbox wording, nothing for our own chats", () => {
  assert.match(String(describeOwner({ owner: "other", source: "standby", handoffReason: null, ownerAppId: null })), /Meta AI is handling this chat/)
  assert.match(String(describeOwner({ owner: "other", source: "pass", handoffReason: null, ownerAppId: "263902037430900" })), /Meta's inbox/)
  assert.equal(describeOwner({ owner: "us", source: "pass", handoffReason: null, ownerAppId: null }), null)
  assert.match(String(describeOwner({ owner: "us", source: "admin_handoff", handoffReason: "human_requested", ownerAppId: null })), /human requested/)
  assert.equal(describeOwner(null), null)
})
