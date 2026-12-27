// Unit tests for knowledge-gap detection: PII scrub, normalization/grouping, detection rules, Test AI sample questions,
// and store scoping.
import test from "node:test"
import assert from "node:assert/strict"
import { detectGap, gapSample, looksLikeQuestion, normalizeQuestion, scrubPii, suggestTestQuestions } from "../lib/agent/gaps.ts"
import { createGapsStore } from "../lib/agent/gaps-store.ts"

test("PII scrub: emails, phone numbers (any format), links", () => {
  assert.equal(scrubPii("mail me at a.b+x@gmail.com pls"), "mail me at [email] pls")
  assert.equal(scrubPii("call +91 98765-43210 now"), "call [number] now")
  assert.equal(scrubPii("my no 9876543210?"), "my no [number] ?")
  assert.equal(scrubPii("(022) 2345 6789"), "[number]")
  assert.equal(scrubPii("see https://evil.example/x?a=1"), "see [link]")
  assert.equal(scrubPii("batch 2026 starts 12 jan"), "batch 2026 starts 12 jan") // short numbers stay
  assert.ok(!/\d{7}/.test(gapSample("whatsapp 98765 43210 and email x@y.in")))
})

test("normalization groups the same question asked differently, without PII", () => {
  const a = normalizeQuestion("Hi sir, what is the PRICE?? ")
  const b = normalizeQuestion("what is price")
  assert.equal(a, b)
  assert.equal(normalizeQuestion("kitna hai price, mera number 9876543210"), "kitna hai price mera number")
  assert.equal(normalizeQuestion("ok"), "")
  assert.equal(normalizeQuestion("कीमत क्या है?"), "कीमत क्या है")
  assert.ok(normalizeQuestion("x ".repeat(500)).length <= 200)
})

test("detection: unknown handoff, no passage, model lacks info; caps, greetings and injections are not gaps", () => {
  const q = "Do you offer EMI?"
  assert.equal(detectGap({ userText: q, effects: [{ type: "handoff", reason: "unknown: not in knowledge" }], reply: "x" }), "handoff_unknown")
  assert.equal(detectGap({ userText: q, effects: [{ type: "handoff", reason: "turn_limit" }], reply: "x" }), null)
  assert.equal(detectGap({ userText: q, effects: [{ type: "handoff", reason: "person is upset" }], reply: "Sure" }), null)
  assert.equal(detectGap({ userText: q, effects: [], retrieval: { mode: "keyword", chunks: 0 }, reply: "x" }), "no_relevant_passage")
  assert.equal(detectGap({ userText: q, effects: [], retrieval: { mode: "none", chunks: 0 }, reply: "Yes" }), null)
  assert.equal(detectGap({ userText: q, effects: [], retrieval: { mode: "vector", chunks: 2 }, reply: "I don't have that information right now." }), "model_lacks_info")
  assert.equal(detectGap({ userText: "thanks!", effects: [], retrieval: { mode: "keyword", chunks: 0 }, reply: "x" }), null)
  assert.equal(detectGap({ userText: q, effects: [], retrieval: { mode: "keyword", chunks: 0 }, reply: "x", injectionSuspected: true }), null)
  assert.ok(looksLikeQuestion("fees kitni hai") && !looksLikeQuestion("ok"))
})

test("Test AI: three sample questions from FAQs then the offer, no duplicates, no model", () => {
  assert.deepEqual(suggestTestQuestions({ title: "PRP", offer: "", faqs: [{ q: "How long is a session", a: "45m" }, { q: "Is it painful?", a: "No" }, { q: "Any side effects?", a: "Rare" }, { q: "4th", a: "x" }] }), ["How long is a session?", "Is it painful?", "Any side effects?"])
  const s = suggestTestQuestions({ title: "Hair course", offer: "Only ₹499 till Dec 1, book your batch", faqs: [] })
  assert.deepEqual(s, ["How much does it cost?", "What is included in Hair course?", "How do I book a slot?"])
  assert.deepEqual(suggestTestQuestions(null), [])
  assert.equal(suggestTestQuestions({ title: "", offer: "", faqs: [] }).length, 2)
})

test("gaps store: every statement scoped by user_id = $1 (first parameter); grouping key used for the upsert", async () => {
  const calls: { text: string; values: any[] }[] = []
  const s = createGapsStore((async (text: string, values: any[] = []) => { calls.push({ text, values }); return [] }) as any)
  await s.record(5, { mediaId: null, key: "what is price", question: "What is price?", reason: "no_relevant_passage" })
  await s.listOpen(5); await s.get(5, 1); await s.setStatus(5, 1, "dismissed")
  assert.equal(calls.length, 4)
  for (const c of calls) { assert.equal(c.values[0], 5); assert.ok(/user_id = \$1|SELECT \$1/.test(c.text), c.text) }
  assert.ok(/ON CONFLICT \(user_id, media_id, norm_key\)/.test(calls[0].text))
  assert.equal(calls[0].values[1], "") // no Reel = '' so the unique key groups it
})
