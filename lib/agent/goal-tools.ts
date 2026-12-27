/**
 * Goal tools for the AI Sales Agent: send_payment_link(product_key), send_document(doc_key), send_booking_link(). Pure.
 *
 * Who calls this: lib/agent/engine.ts (which tools to offer this turn, and what a tool call really does), tests.
 * Why: the model may only REQUEST these. Code checks that the tool is offered for this Reel's goal, that the key is one the
 * owner created (products / uploaded PDFs listed in AgentContext.salesOptions), and per-conversation caps. The model never
 * sees or writes a URL or an amount: the runtime builds the payment link / file / booking button from owner data.
 * The base tools (capture_phone, capture_email, request_human, end_conversation) stay in lib/agent/tools.ts unchanged.
 */
import type { AgentContext, AgentState, Effect } from "./types.ts"

export const MAX_PAYMENT_LINKS_PER_CONVERSATION = 2
export const MAX_DOCS_PER_CONVERSATION = 3
const KEY_RE = /^[a-z0-9][a-z0-9_-]{1,39}$/

const DEFS = {
  send_payment_link: {
    name: "send_payment_link",
    description: "Call when the person clearly wants to buy or asks how to pay. The system sends a secure payment button for the product. Pass the product_key exactly as listed in <sales_options>.",
    input_schema: { type: "object", properties: { product_key: { type: "string", description: "A product_key from <sales_options>" } }, required: ["product_key"], additionalProperties: false },
  },
  send_document: {
    name: "send_document",
    description: "Call when the person asks for a brochure, price list or other document that is listed in <sales_options>. Pass its doc_key exactly.",
    input_schema: { type: "object", properties: { doc_key: { type: "string", description: "A doc_key from <sales_options>" } }, required: ["doc_key"], additionalProperties: false },
  },
  send_booking_link: {
    name: "send_booking_link",
    description: "Call when the person wants to book an appointment. The system sends the business's booking page.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
} as const

export type GoalToolName = keyof typeof DEFS
export const isGoalToolName = (n: unknown): n is GoalToolName => typeof n === "string" && Object.prototype.hasOwnProperty.call(DEFS, n)

/** Products the agent may sell for this Reel: the goal's product if one is chosen, otherwise all active products. */
export function sellableProducts(ctx: AgentContext) {
  const all = ctx.salesOptions?.products ?? []
  const pk = ctx.goal?.productKey
  return pk ? all.filter((p) => p.key === pk) : all
}

/** Which goal tools are offered this turn. */
export function offeredGoalTools(ctx: AgentContext): GoalToolName[] {
  const out: GoalToolName[] = []
  if (ctx.goal?.goal === "sell_product" && sellableProducts(ctx).length > 0) out.push("send_payment_link")
  if ((ctx.salesOptions?.documents ?? []).length > 0) out.push("send_document")
  if (ctx.goal?.goal === "book_appointment" && ctx.goal.bookingUrl) out.push("send_booking_link")
  return out
}
export const goalToolDefsFor = (ctx: AgentContext) => offeredGoalTools(ctx).map((n) => DEFS[n])

export type GoalToolArgs = { name: "send_payment_link"; key: string } | { name: "send_document"; key: string } | { name: "send_booking_link" }

/** Shape + "is it offered" + "is the key the owner's". Unknown or not-offered tools are errors. */
export function validateGoalToolInput(name: unknown, input: unknown, ctx: AgentContext): { ok: true; args: GoalToolArgs } | { ok: false; error: string } {
  if (!isGoalToolName(name) || !offeredGoalTools(ctx).includes(name)) return { ok: false, error: "tool not available" }
  const o = input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : null
  if (!o) return { ok: false, error: "arguments must be an object" }
  if (name === "send_booking_link") return { ok: true, args: { name } }
  const raw = name === "send_payment_link" ? o.product_key : o.doc_key
  if (typeof raw !== "string" || !KEY_RE.test(raw.trim())) return { ok: false, error: "unknown key" }
  const key = raw.trim()
  const allowed = name === "send_payment_link" ? sellableProducts(ctx).map((p) => p.key) : (ctx.salesOptions?.documents ?? []).map((d) => d.key)
  if (!allowed.includes(key)) return { ok: false, error: "unknown key: use one listed in <sales_options>" }
  return { ok: true, args: { name, key } }
}

export interface GoalToolOutcome {
  result: string
  effect?: Effect
  statePatch?: Partial<Pick<AgentState, "bookingLinkSent" | "paymentLinksSent" | "docsSent">>
  isError?: boolean
}

/** What one validated goal tool call does (caps per conversation; repeats are no-ops). */
export function runGoalTool(args: GoalToolArgs, state: AgentState): GoalToolOutcome {
  switch (args.name) {
    case "send_payment_link": {
      const n = state.paymentLinksSent ?? 0
      if (n >= MAX_PAYMENT_LINKS_PER_CONVERSATION) return { result: "A payment button was already sent. Point the person to it; do not send another.", isError: true }
      return {
        result: "The payment button will be sent right after your message. Say so briefly. Do not write a link or a price that is not listed.",
        effect: { type: "send_block", block: { type: "payment_link", product_key: args.key } },
        statePatch: { paymentLinksSent: n + 1 },
      }
    }
    case "send_document": {
      const sent = state.docsSent ?? []
      if (sent.includes(args.key)) return { result: "That document was already sent. Do not send it again." }
      if (sent.length >= MAX_DOCS_PER_CONVERSATION) return { result: "Enough documents were sent in this chat. Do not send more.", isError: true }
      return { result: "The document will be sent right after your message. Say so briefly.", effect: { type: "send_block", block: { type: "document", doc_key: args.key } }, statePatch: { docsSent: [...sent, args.key] } }
    }
    case "send_booking_link":
      if (state.bookingLinkSent) return { result: "The booking page was already sent. Point the person to it." }
      return { result: "The booking page will be sent right after your message. Say so briefly. Do not write a link.", effect: { type: "send_booking_link" }, statePatch: { bookingLinkSent: true } }
  }
}
