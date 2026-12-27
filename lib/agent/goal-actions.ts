/**
 * Executes the agent's goal effects after its reply went out: a payment button, a PDF, or the owner's booking page.
 *
 * Who calls this: lib/agent/runtime.ts handleAgentDm (live chats only; the Test panel never calls it).
 * Why: the engine only returns validated effects ({ type: "send_block" } / { type: "send_booking_link" }); building the
 * message from owner data, metering the DM and sending it is done here. The booking URL comes from Settings only.
 */
import { releaseDm, reserveDm } from "@/lib/billing/usage"
import { postGraphMessage } from "@/lib/messaging/send-steps"
import { sendBlockAction } from "@/lib/messaging/flow-blocks"
import { toGenericTemplateMessage } from "@/lib/messaging/cards"
import type { Effect } from "./types.ts"

/** The booking card: title + one "Book a time" button to the owner's own booking page. */
export function bookingCardMessage(url: string, businessName: string) {
  const title = `Book with ${businessName}`.slice(0, 80)
  return toGenericTemplateMessage([{ title, subtitle: "Pick a time that suits you", buttons: [{ type: "web_url", url, title: "Book a time" }] }])
}

export async function sendGoalEffects(
  user: { id: number; access_token: string; username?: string | null },
  igsid: string,
  effects: Effect[],
  opts: { mediaId: string | null; bookingUrl: string | null },
): Promise<{ sent: number; failed: number }> {
  let sent = 0
  let failed = 0
  for (const e of effects) {
    if (e.type === "send_block") {
      const action = e.block.type === "payment_link" ? { kind: "payment_link" as const, productKey: e.block.product_key } : { kind: "document" as const, docKey: e.block.doc_key }
      const ok = await sendBlockAction(user.access_token, igsid, action, { userId: user.id, automationId: null, source: "agent", mediaId: opts.mediaId }).catch(() => false)
      ok ? sent++ : failed++
    } else if (e.type === "send_booking_link" && opts.bookingUrl) {
      if (!(await reserveDm(user.id)).allowed) { failed++; continue }
      const r = await postGraphMessage(user.access_token, { recipient: { id: igsid }, message: bookingCardMessage(opts.bookingUrl, String(user.username || "us")) })
      if (r.ok) sent++
      else { failed++; await releaseDm(user.id) }
    }
  }
  return { sent, failed }
}
