/**
 * Knowledge gaps ("Unanswered questions") and the "Test AI" sample questions. Pure: no database, no network, no model.
 *
 * Who calls this:
 *  - lib/agent/gaps-db.ts recordKnowledgeGapFromTurn (after each live agent turn): detectGap + scrubPii + normalizeQuestion
 *  - app/api/ai-agent/gaps (Add answer turns a gap into an FAQ)
 *  - components/ai-agent/TestPanel.tsx and UnansweredQuestions.tsx: suggestTestQuestions (picked from FAQs / offer, no LLM)
 *  - tests/agent-gaps.test.ts
 * Privacy: a question is stored only after phone numbers, emails and links are replaced by placeholders, and capped.
 */
import type { Knowledge } from "./types.ts"

export const GAP_QUESTION_MAX = 200

/** Replaces emails, phone-like digit runs (7+ digits, with spaces/dashes/dots/brackets, optional +country) and links. */
export function scrubPii(text: unknown): string {
  return String(text ?? "")
    .slice(0, 2000)
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]")
    .replace(/https?:\/\/\S+|www\.\S+/gi, "[link]")
    .replace(/[+(]?(?:\d[\s\-().]*){7,}/g, (m) => (m.replace(/\D/g, "").length >= 7 ? " [number] " : m))
    .replace(/\s+/g, " ")
    .trim()
}

const FILLER = new Set(["please", "pls", "plz", "kindly", "hi", "hello", "hey", "hii", "sir", "mam", "maam", "madam", "bro", "ji", "dear", "ok", "okay", "the", "a", "an", "um", "uh", "just", "tell", "me", "can", "you", "could"])

/** Grouping key: scrubbed, lowercased, punctuation and filler words removed, whitespace collapsed. "" = not worth storing. */
export function normalizeQuestion(text: unknown): string {
  const words = scrubPii(text)
    .toLowerCase()
    .replace(/\[(email|number|link)\]/g, " ")
    .replace(/[\u2018\u2019']/g, "")
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((w) => w && !FILLER.has(w))
  const key = words.join(" ").slice(0, GAP_QUESTION_MAX).trim()
  return key.length >= 3 ? key : ""
}

/** The sample shown to the owner: scrubbed and capped, original casing kept. */
export const gapSample = (text: unknown) => scrubPii(text).slice(0, GAP_QUESTION_MAX)

const QUESTION_WORDS = /\b(what|how|when|where|which|who|why|is|are|do|does|can|will|price|cost|fees?|charges?|kya|kaise|kab|kahan|kitna|kitne|kitni|kaun|konsa|kyun|hai)\b/i
/** A real question (not "hi", "ok", "thanks"): has a "?" or a question word, and some substance. */
export function looksLikeQuestion(text: unknown): boolean {
  const t = String(text ?? "").trim()
  if (t.length < 6) return false
  return t.includes("?") || QUESTION_WORDS.test(t)
}

const UNKNOWN_HANDOFF = /unknown|unspecified|not (in|covered|mentioned|available)|no (info|information|answer|details)|don'?t know|do not know|cannot answer|can'?t answer|not sure|outside (the )?knowledge|missing/i
const CAP_REASONS = new Set(["turn_limit", "cost_limit", "repeated_manipulation"])
const MODEL_LACKS_INFO = /(don'?t|do not) have (that|this|the|any|enough) (info|information|details)|not sure about (that|this)|(couldn'?t|could not|can'?t|cannot) find (that|this|the|any)|isn'?t (in|covered by) (my|the) (info|information|details)|no information (about|on)|(will|would) (connect|check with) (you with )?(a|the|our) (human|team|team member)|a team member will (reply|follow up|get back)/i

export type GapReason = "handoff_unknown" | "no_relevant_passage" | "model_lacks_info"

/**
 * Was this turn a question the knowledge could not answer?
 *  - the model handed over with an "I don't know"-type reason (cap handoffs like turn_limit are not gaps)
 *  - retrieval ran and found no passage for a real question
 *  - the reply says it lacks the information
 */
export function detectGap(t: {
  userText: string
  effects: { type: string; reason?: string }[]
  retrieval?: { mode: string; chunks: number } | null
  reply: string | null
  injectionSuspected?: boolean
}): GapReason | null {
  if (t.injectionSuspected) return null // manipulation attempts are not knowledge gaps
  const handoff = t.effects.find((e) => e.type === "handoff")
  if (handoff && !CAP_REASONS.has(String(handoff.reason)) && UNKNOWN_HANDOFF.test(String(handoff.reason ?? "")) && looksLikeQuestion(t.userText)) return "handoff_unknown"
  if (!looksLikeQuestion(t.userText)) return null
  if (t.retrieval && t.retrieval.mode !== "none" && t.retrieval.chunks === 0) return "no_relevant_passage"
  if (t.reply && MODEL_LACKS_INFO.test(t.reply)) return "model_lacks_info"
  return null
}

/** Three sample questions for "Test AI": FAQ questions first, then questions about the offer. No model call. */
export function suggestTestQuestions(k: Pick<Knowledge, "title" | "offer" | "faqs"> | null | undefined, max = 3): string[] {
  if (!k) return []
  const out: string[] = []
  const push = (q: string) => {
    const t = q.replace(/\s+/g, " ").trim().slice(0, 120)
    if (t && !out.some((x) => x.toLowerCase() === t.toLowerCase())) out.push(t)
  }
  for (const f of k.faqs || []) if (out.length < max && f.q?.trim()) push(f.q.trim().endsWith("?") ? f.q : `${f.q}?`)
  const offer = (k.offer || "").toLowerCase()
  const name = (k.title || "").trim().slice(0, 50)
  const extra = [
    /₹|rs\.?\s?\d|price|fee|cost|\d+\s?(rupees|inr)/i.test(offer) ? "How much does it cost?" : null,
    name ? `What is included in ${name}?` : "What is included?",
    /book|slot|appointment|session|class|batch/i.test(offer) ? "How do I book a slot?" : "How do I get started?",
    /date|till|until|last|deadline|valid/i.test(offer) ? "Until when is this offer valid?" : null,
  ]
  for (const q of extra) if (q && out.length < max) push(q)
  return out.slice(0, max)
}
