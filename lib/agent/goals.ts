/**
 * AI Sales Agent goals and the one automatic follow-up. Pure: no database, no network.
 *
 * Who calls this:
 *  - lib/agent/prompt.ts (goal steering text), lib/agent/engine.ts (which code-owned line to add, goal tools)
 *  - lib/agent/runtime.ts (goal status after each turn, scheduling the follow-up)
 *  - app/api/cron/agent-followups (follow-up eligibility), app/api/ai-agent/goals (settings validation)
 *  - tests/agent-goals.test.ts
 * Why: whether a goal is reached is decided IN CODE from facts (a consented phone, a captured email, a booking link that was
 * sent, a payment Razorpay confirmed), never from what the model says. The follow-up rules (inside the 24h window only, at
 * most once, never after a handoff, a human taking over or an opt-out) are in one tested function.
 */
import type { AgentState } from "./types.ts"

export const GOALS = ["collect_whatsapp", "collect_email", "book_appointment", "sell_product"] as const
export type Goal = (typeof GOALS)[number]
export const DEFAULT_GOAL: Goal = "collect_whatsapp"
export const isGoal = (v: unknown): v is Goal => typeof v === "string" && (GOALS as readonly string[]).includes(v)

export const GOAL_LABEL: Record<Goal, string> = {
  collect_whatsapp: "Collect WhatsApp number",
  collect_email: "Collect email",
  book_appointment: "Book appointment",
  sell_product: "Sell a product",
}

export interface GoalConfig {
  goal: Goal
  /** book_appointment: the owner's booking page (from settings only). */
  bookingUrl: string | null
  /** sell_product: the product this Reel sells (null = any active product). */
  productKey: string | null
}

export type GoalStatus = "started" | "link_sent" | "reached"

/** Booking page: https only, no credentials, at most 300 characters. The model never sees or writes this URL. */
export function cleanBookingUrl(v: unknown): string | null {
  if (typeof v !== "string") return null
  const t = v.trim()
  if (!t || t.length > 300) return null
  try {
    const u = new URL(t)
    if (u.protocol !== "https:" || u.username || u.password || !u.hostname.includes(".")) return null
    return u.toString()
  } catch {
    return null
  }
}

/**
 * Goal status from facts only. collect_* is reached when the detail was captured (a phone only WITH consent);
 * book_appointment can only reach "link_sent" (a click on someone else's booking page is not trackable);
 * sell_product is "link_sent" once a payment link went out and "reached" only after Razorpay's verified webhook (paid=true).
 */
export function goalStatusFor(goal: Goal, s: Pick<AgentState, "phoneCaptured" | "emailCaptured"> & { bookingLinkSent?: boolean; paymentLinksSent?: number }, paid = false): GoalStatus {
  switch (goal) {
    case "collect_whatsapp":
      return s.phoneCaptured ? "reached" : "started"
    case "collect_email":
      return s.emailCaptured ? "reached" : "started"
    case "book_appointment":
      return s.bookingLinkSent ? "link_sent" : "started"
    case "sell_product":
      return paid ? "reached" : (s.paymentLinksSent ?? 0) > 0 ? "link_sent" : "started"
  }
}

/** The status never moves backwards (reached > link_sent > started). */
export function mergeGoalStatus(cur: unknown, next: GoalStatus): GoalStatus {
  const rank = { started: 0, link_sent: 1, reached: 2 } as const
  const c: GoalStatus = cur === "reached" || cur === "link_sent" ? cur : "started"
  return rank[next] > rank[c] ? next : c
}

/** Code-owned line for the email goal (offered once, from the second reply on). Typing an email after it counts as consent to be emailed. */
export const EMAIL_ASK_LINE = "If you'd like the details by email, share your email address and the team will contact you there. (This is an automated assistant)"

export function shouldAskEmail(goal: Goal, s: Pick<AgentState, "emailOffered" | "emailCaptured">, p: { turnIndex: number; handoff: boolean }): boolean {
  return goal === "collect_email" && !s.emailOffered && !s.emailCaptured && !p.handoff && p.turnIndex >= 1
}

/** The WhatsApp consent line is only part of the WhatsApp goal (the consent machine itself is unchanged). */
export const usesWhatsappConsent = (goal: Goal | undefined) => !goal || goal === "collect_whatsapp"

/** Steering text for the system prompt. Facts only; the model still may not ask for phone/email itself (rule 7). */
export function goalPromptText(cfg: GoalConfig, opts: { hasProducts: boolean; hasBooking: boolean }): string {
  switch (cfg.goal) {
    case "collect_whatsapp":
      return "GOAL: answer questions and build interest. The system itself asks for WhatsApp consent at the right time."
    case "collect_email":
      return "GOAL: answer questions and build interest. The system itself offers to continue by email; if the person shares an email, call capture_email."
    case "book_appointment":
      return opts.hasBooking
        ? "GOAL: help the person book an appointment. When they want to book, ask for a time or say they can pick one, then call send_booking_link (the system sends the booking page). Never write a booking link yourself and never promise a specific slot."
        : "GOAL: help the person book an appointment. No booking page is set up, so if they want to book, call request_human."
    case "sell_product":
      return opts.hasProducts
        ? "GOAL: help the person decide to buy. When they clearly want to buy or ask how to pay, call send_payment_link with the product_key from <sales_options> (the system sends a secure payment button). Never write prices that are not in the knowledge or the product list, never pressure, and never promise results."
        : "GOAL: help the person decide to buy. No product is set up for payment, so if they want to pay, call request_human."
  }
}

// ---------------- the one automatic follow-up ----------------

export const FOLLOWUP_DEFAULT_MIN = 180
export const FOLLOWUP_MIN_MIN = 30
export const FOLLOWUP_MAX_MIN = 20 * 60 // must leave room inside the 24h window
export const WINDOW_MS = 24 * 60 * 60 * 1000
/** A follow-up is not sent in the last 10 minutes of the window (clock skew, slow sends). */
export const WINDOW_MARGIN_MS = 10 * 60 * 1000
export const FOLLOWUP_TEXT_MAX = 300

export function clampFollowupDelay(v: unknown): number {
  const n = Math.round(Number(v))
  return Number.isFinite(n) ? Math.min(FOLLOWUP_MAX_MIN, Math.max(FOLLOWUP_MIN_MIN, n)) : FOLLOWUP_DEFAULT_MIN
}

export const DEFAULT_FOLLOWUP_TEXT: Record<Goal, string> = {
  collect_whatsapp: "Just checking in: do you have any other questions? Happy to help. (This is an automated assistant)",
  collect_email: "Just checking in: do you have any other questions? Happy to help. (This is an automated assistant)",
  book_appointment: "Just checking in: would you like help booking a time? (This is an automated assistant)",
  sell_product: "Just checking in: any questions before you decide? Happy to help. (This is an automated assistant)",
}

/** Owner text (trimmed, capped) or the default for the goal. The disclosure is added if the owner left it out. */
export function followupMessage(goal: Goal, ownerText: unknown): string {
  const t = typeof ownerText === "string" ? ownerText.replace(/\s+/g, " ").trim().slice(0, FOLLOWUP_TEXT_MAX) : ""
  if (!t) return DEFAULT_FOLLOWUP_TEXT[goal]
  return /automated|assistant|\bbot\b|\bAI\b/i.test(t) ? t : `${t} (This is an automated assistant)`
}

/** "stop", "unsubscribe", "don't message me", "not interested", "leave me alone", "mat bhejo", "band karo"... */
export function isOptOut(text: unknown): boolean {
  const t = String(text ?? "").slice(0, 300).toLowerCase().replace(/[\u2018\u2019\u02bc\u00b4`]/g, "'")
  return /\b(stop|unsubscribe|opt ?out)\b|\b(do not|don'?t|dont)\s+(message|contact|text|dm|disturb)\b|\bnot interested\b|\bleave me alone\b|\bno more (messages|dms?)\b|\bmat\s+(bhejo|karo)\b|\bband\s+karo\b|\bspam\b/.test(t)
}

export interface FollowupFacts {
  enabled: boolean
  now: number
  dueAt: number | null
  /** When the follow-up was scheduled (right after the agent's last reply). */
  scheduledAt: number | null
  sentAt: number | null
  /** agent_conversations.status */
  status: string
  goalStatus: string | null
  humanHandled: boolean
  /** conversations.last_inbound_at: Instagram's 24h window starts at the person's last message. */
  lastInboundAt: number | null
  lastInboundText: string | null
  /** Another app (e.g. Meta Business AI) owns the chat (lib/handover): nothing automatic may be sent. */
  ownedElsewhere?: boolean
}

export type FollowupDecision = { send: true } | { send: false; reason: string; final: boolean }

/**
 * Decides whether the one follow-up may go out now. final=true means "never for this conversation" (clear it);
 * final=false means "not yet". Every rule fails closed.
 */
export function followupDecision(f: FollowupFacts): FollowupDecision {
  if (f.sentAt !== null) return { send: false, reason: "already_sent", final: true }
  if (!f.enabled) return { send: false, reason: "disabled", final: true }
  if (f.dueAt === null || f.scheduledAt === null) return { send: false, reason: "not_scheduled", final: true }
  if (f.status !== "active") return { send: false, reason: "conversation_closed", final: true }
  if (f.humanHandled) return { send: false, reason: "human_handled", final: true }
  if (f.ownedElsewhere) return { send: false, reason: "other_app_owns_chat", final: true }
  if (f.goalStatus === "reached") return { send: false, reason: "goal_reached", final: true }
  if (f.lastInboundAt === null) return { send: false, reason: "no_inbound_message", final: true }
  if (isOptOut(f.lastInboundText)) return { send: false, reason: "opt_out", final: true }
  // The person wrote again after we scheduled it: the next agent reply schedules a fresh one.
  if (f.lastInboundAt > f.scheduledAt) return { send: false, reason: "person_replied", final: true }
  if (f.now - f.lastInboundAt >= WINDOW_MS - WINDOW_MARGIN_MS) return { send: false, reason: "outside_window", final: true }
  if (f.now < f.dueAt) return { send: false, reason: "not_due", final: false }
  return { send: true }
}

/** When to schedule it: now + delay, but only if that is still safely inside the window; otherwise null (no follow-up). */
export function followupDueAt(now: number, lastInboundAt: number | null, delayMin: number): number | null {
  if (lastInboundAt === null) return null
  const due = now + clampFollowupDelay(delayMin) * 60_000
  return due < lastInboundAt + WINDOW_MS - WINDOW_MARGIN_MS ? due : null
}

/** Goal conversion for the Overview: started -> reached (and link sent, which is the best a booking goal can show). */
export interface GoalConversionRow { goal: string; started: number; linkSent: number; reached: number }
export function conversionRate(r: Pick<GoalConversionRow, "started" | "reached" | "linkSent">, goal: string): number {
  if (!r.started) return 0
  const hits = goal === "book_appointment" ? r.linkSent + r.reached : r.reached
  return Math.round((hits / r.started) * 1000) / 10
}
