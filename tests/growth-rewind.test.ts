// Unit tests for Rewind decisions (which past comments get the one private reply). Pure.
import test from "node:test"
import assert from "node:assert/strict"
import {
  REWIND_MAX_MEDIA,
  decideComment,
  mediaToScan,
  parseCommentsPage,
  rewindCutoffMs,
  rewindEligibility,
  rewindLabel,
  type IgComment,
  type RewindRule,
} from "../lib/rewind/plan.ts"
import { DAY_MS, PRIVATE_REPLY_SAFETY_MS } from "../lib/outbound/pacing.ts"

const NOW = Date.parse("2026-12-20T12:00:00Z")
const rule: RewindRule = { id: "r1", trigger_source: "comment", is_active: true, trigger_type: "keyword", trigger_value: "price, link", specific_media_id: "m1", response_content: { message: "hi" } }
const global: RewindRule = { id: "g1", trigger_source: "comment", is_active: true, trigger_type: "keyword", trigger_value: "info", specific_media_id: null, response_content: { message: "x" } }
const c = (over: Partial<IgComment> = {}): IgComment => ({ id: "c1", text: "What's the PRICE?", timestampMs: NOW - DAY_MS, fromId: "u1", username: "ana", ...over })
const ctx = { rule, activeCommentRules: [rule, global], mediaId: "m1", ownIds: ["biz"], cutoffMs: rewindCutoffMs(NOW) }

test("eligibility: comment keyword / reply-all on one post only; not agent, not pending next-post, not off", () => {
  assert.deepEqual(rewindEligibility(rule), { ok: true })
  assert.equal(rewindEligibility({ ...rule, trigger_source: "dm" }).ok, false)
  assert.equal(rewindEligibility({ ...rule, is_active: false }).ok, false)
  assert.equal(rewindEligibility({ ...rule, response_content: { response_kind: "ai_agent" } }).ok, false)
  assert.equal(rewindEligibility({ ...rule, specific_media_id: null, response_content: { comment_scope: "next" } }).ok, false)
  assert.equal(rewindEligibility({ ...rule, trigger_type: "reply_all" }).ok, true)
  assert.equal(rewindEligibility({ ...rule, trigger_type: "reply_all", specific_media_id: null }).ok, false)
  assert.equal(rewindEligibility(null).ok, false)
})

test("cutoff is 7 days minus the 6h safety margin", () => {
  assert.equal(rewindCutoffMs(NOW), NOW - 7 * DAY_MS + PRIVATE_REPLY_SAFETY_MS)
})

test("decideComment: matches like the live webhook (case-insensitive keyword), skips own account and other rules", () => {
  assert.deepEqual(decideComment(c(), ctx), { action: "queue" })
  assert.deepEqual(decideComment(c({ fromId: "biz" }), ctx), { action: "skip", reason: "own_account" })
  assert.deepEqual(decideComment(c({ fromId: null }), ctx), { action: "skip", reason: "no_sender" })
  assert.deepEqual(decideComment(c({ text: "nice reel" }), ctx), { action: "skip", reason: "no_match" })
  // "info" is answered by the global rule live, so Rewind of r1 leaves it alone.
  assert.deepEqual(decideComment(c({ text: "info pls" }), ctx), { action: "skip", reason: "other_rule" })
  // A reply-all rule bound to the post wins over r1 live, so r1's Rewind skips it too.
  const replyAll: RewindRule = { id: "ra", trigger_source: "comment", trigger_type: "reply_all", trigger_value: "ALL_COMMENTS", specific_media_id: "m1" }
  assert.deepEqual(decideComment(c(), { ...ctx, activeCommentRules: [rule, replyAll] }), { action: "skip", reason: "other_rule" })
})

test("decideComment: older than the cutoff (or no timestamp) stops the scan of that post", () => {
  assert.deepEqual(decideComment(c({ timestampMs: NOW - 7 * DAY_MS }), ctx), { action: "stop" })
  assert.deepEqual(decideComment(c({ timestampMs: NOW - 7 * DAY_MS + PRIVATE_REPLY_SAFETY_MS - 1 }), ctx), { action: "stop" })
  assert.deepEqual(decideComment(c({ timestampMs: null }), ctx), { action: "stop" })
  assert.deepEqual(decideComment(c({ timestampMs: NOW - 6 * DAY_MS }), ctx), { action: "queue" })
})

test("parseCommentsPage: Instagram timestamps, from, cursor only while paging.next exists, errors", () => {
  const page = parseCommentsPage({
    data: [
      { id: "1", text: "price", timestamp: "2026-12-19T10:00:00+0000", from: { id: "u1", username: "ana" } },
      { id: "2", timestamp: "bad" },
      { nope: true },
    ],
    paging: { cursors: { after: "CUR" }, next: "https://graph.instagram.com/...?after=CUR" },
  })
  assert.equal(page.comments.length, 2)
  assert.equal(page.comments[0].timestampMs, Date.parse("2026-12-19T10:00:00Z"))
  assert.equal(page.comments[0].fromId, "u1")
  assert.equal(page.comments[1].timestampMs, null)
  assert.equal(page.comments[1].text, "")
  assert.equal(page.after, "CUR")
  assert.equal(parseCommentsPage({ data: [], paging: { cursors: { after: "X" } } }).after, null)
  assert.match(String(parseCommentsPage({ error: { message: "Unsupported get request" } }).error), /Unsupported/)
  assert.ok(parseCommentsPage(null).error)
})

test("mediaToScan: one post, or recent posts capped and de-duplicated", () => {
  assert.deepEqual(mediaToScan(rule, ["a", "b"]), ["m1"])
  const many = Array.from({ length: 50 }, (_, i) => `p${i}`)
  assert.equal(mediaToScan(global, [...many, "p1"]).length, REWIND_MAX_MEDIA)
  assert.deepEqual(mediaToScan(global, ["a", "a", "", "b"]), ["a", "b"])
})

test("rewindLabel reads like 'Rewind: 42 sent, 3 skipped'", () => {
  assert.equal(rewindLabel({ status: "done", sent: 42, waiting: 0, skipped: 3, failed: 0 }), "Rewind: 42 sent, 3 skipped")
  assert.equal(rewindLabel({ status: "running", sent: 1, waiting: 5, skipped: 0, failed: 2 }), "Rewind: 1 sent, 5 waiting, 0 skipped, 2 not delivered (scanning comments)")
  assert.match(rewindLabel({ status: "cancelled", sent: 0, waiting: 0, skipped: 0, failed: 0 }), /cancelled/)
})
