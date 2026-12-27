/**
 * Sends one Payment link / Document flow node. Same metering as every other flow send (reserve one DM, release it if the
 * send failed) and the same document fallback as sendSteps (link button when Instagram refuses the file).
 *
 * Who calls this: lib/messaging/flow-runner.ts for actions of kind "payment_link" / "document" (lib/flows/engine.ts).
 * Why separate: keeps the shared flow runner change to one call.
 */
import { releaseDm, reserveDm } from "@/lib/billing/usage"
import { postGraphMessage } from "@/lib/messaging/send-steps"
import { buildBlockMessage } from "@/lib/messaging/blocks"

export async function sendBlockAction(
  accessToken: string,
  psid: string,
  action: { kind: "payment_link"; productKey: string } | { kind: "document"; docKey: string },
  ctx: { userId: number; automationId: string | null },
): Promise<boolean> {
  const step = action.kind === "payment_link" ? { type: "payment_link", product_key: action.productKey } : { type: "document", doc_key: action.docKey }
  const block = await buildBlockMessage(step, { userId: ctx.userId, source: "flow", automationId: ctx.automationId }, psid)
  if (!block.ok) {
    console.warn("[flow] block node skipped:", block.error.slice(0, 120))
    return false
  }
  if (!(await reserveDm(ctx.userId)).allowed) return false
  let sent = await postGraphMessage(accessToken, { recipient: { id: psid }, message: block.message })
  if (!sent.ok && block.fallback && !sent.networkError) sent = await postGraphMessage(accessToken, { recipient: { id: psid }, message: block.fallback })
  if (!sent.ok) await releaseDm(ctx.userId)
  return sent.ok
}
