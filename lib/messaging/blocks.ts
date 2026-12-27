/**
 * "Block" DM steps that are built at send time from owner-managed data: a Payment link (Razorpay, owner's keys) and a
 * Document (owner-uploaded PDF). A block step in a rule or sequence looks like
 *   { type: "payment_link", product_key: "course", block_id?: "b_x1y2" }
 *   { type: "document", doc_key: "brochure", block_id?: "b_x1y2" }
 *
 * Who calls this:
 *  - lib/messaging/send-steps.ts (rules, sequences, scheduled steps): one hook before the normal text/card branch
 *  - lib/messaging/flow-runner.ts (flow nodes of type payment_link / document)
 *  - lib/agent/runtime.ts (the agent's send_payment_link / send_document tools, after code validated the key)
 * Why a separate module: the shared send path only gets a few lines; everything about these blocks lives here.
 * A block that cannot be built (feature off, keys missing, product/document deleted) returns ok:false with a reason, and the
 * caller skips it. A dead button is never sent.
 */
import { createOwnerPaymentLink } from "@/lib/payments/service"
import { buildDocumentBlock } from "@/lib/documents/service"

export type BlockSource = "rule" | "flow" | "agent"
export interface BlockCtx { userId: number | string; source: BlockSource; automationId?: string | null; mediaId?: string | null }

export type BuiltBlock =
  | { ok: true; message: Record<string, unknown>; textLog: string; fallback?: Record<string, unknown> }
  | { ok: false; textLog: string; error: string }

export function isBlockStep(step: unknown): step is { type: "payment_link" | "document"; product_key?: string; doc_key?: string; block_id?: string } {
  const t = (step as any)?.type
  return t === "payment_link" || t === "document"
}

/** Builds the Instagram `message` object for one block step. Never throws. */
export async function buildBlockMessage(step: any, ctx: BlockCtx, psid: string): Promise<BuiltBlock> {
  try {
    if (step?.type === "payment_link") {
      const r = await createOwnerPaymentLink({ userId: ctx.userId, igsid: psid, productKey: step.product_key, source: ctx.source, automationId: ctx.automationId ?? null, mediaId: ctx.mediaId ?? null, blockId: step.block_id ?? null })
      if (!r.ok) return { ok: false, textLog: "[Payment link]", error: `Payment link not sent: ${r.error}` }
      return { ok: true, message: r.message, textLog: `[Payment link] ${r.product.name}` }
    }
    if (step?.type === "document") {
      const r = await buildDocumentBlock(ctx.userId, step.doc_key)
      if (!r.ok) return { ok: false, textLog: "[Document]", error: `Document not sent: ${r.error}` }
      return { ok: true, message: r.message, fallback: r.fallback, textLog: `[Document] ${r.title}` }
    }
  } catch (e) {
    console.error("[blocks] build failed:", (e as Error)?.name)
  }
  return { ok: false, textLog: "[Block]", error: "This block could not be built" }
}
