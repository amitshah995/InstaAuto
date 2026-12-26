/**
 * Conversation ownership ("thread control") for Instagram chats. Pure: no database, no network.
 *
 * Who calls this: lib/handover/store.ts (turns webhook signals into a stored per-conversation owner),
 * lib/handover/webhook.ts (reads standby / handover events out of a webhook entry), lib/outbound/* (refuses to
 * send while another app owns the chat), app/api/inbox/* (shows "Meta AI is handling this chat"),
 * tests/growth-handover.test.ts.
 * Why it exists: since 2026 Meta Business AI can own an Instagram conversation. While another app owns it, Celra must
 * not auto-reply; it may answer again only after Meta passes control back.
 *
 * What Meta documents (read 2026-12-27):
 * - Conversation Routing for Instagram (Handover Protocol is retired for Instagram; routing is "mostly backward
 *   compatible"). When Meta Business AI owns a conversation, your app receives messages on the STANDBY channel and should
 *   not respond; it should respond after a `messaging_handovers` event containing `pass_thread_control`. Thread states:
 *   Idle (no user message in 24h, or control released) or Active.
 *   https://developers.facebook.com/documentation/business-messaging/instagram-messaging/features/conversation-routing
 * - Changelog Oct 18 2026: "Take control of conversations with your Business AI" is off by default; when off, untagged
 *   Send API requests fail with error code 100, subcode 2534037. "Wait for a messaging_handovers webhook event containing
 *   pass_thread_control before responding."
 *   https://developers.facebook.com/documentation/business-messaging/instagram-messaging/changelog/
 * - Event shapes (Messenger reference, the Instagram pages link to it): pass_thread_control / take_thread_control carry
 *   previous_owner_app_id (null when idle), new_owner_app_id, metadata; request_thread_control carries
 *   requested_owner_app_id, metadata.
 *   https://developers.facebook.com/documentation/business-messaging/messenger-platform/webhooks/webhook-events/messaging_handovers
 * - Standby events arrive in entry[].standby[] instead of entry[].messaging[].
 *   https://developers.facebook.com/documentation/business-messaging/messenger-platform/webhooks/webhook-events/standby
 * - Instagram Login webhook fields include `messaging_handover` (singular) and `standby`.
 *   https://developers.facebook.com/documentation/instagram-platform/webhooks/fields
 * - A first-party Meta app handing a chat off can also show up as `message.admin_text` (optional
 *   `message.handoff_reason`: purchase_intent | payment_received | human_requested | other), Instagram + Facebook Login.
 *   https://developers.facebook.com/documentation/instagram-platform/webhooks/examples
 * - Error 2534037 (and 10/2018300): "your app isn't the thread owner".
 *   https://developers.facebook.com/documentation/business-messaging/messenger-platform/error-codes
 *
 * NOT verified (handled defensively, by shape): the exact Instagram Login JSON for the handover event (field name is
 * singular there, plural in the Messenger docs; we never look at the field name), whether `standby` items for Instagram
 * look exactly like Messenger's, and Meta Business AI's app id (not published). Because the Business AI app id is unknown,
 * any owner that is not one of OUR app ids counts as "another app".
 */

export type ThreadOwner = "us" | "other" | "idle"

/** Where we learned who owns the chat. Stored next to the owner so the dashboard can explain it. */
export type OwnerSource = "pass" | "take" | "release" | "standby" | "messaging" | "admin_handoff" | "send_error"

export interface ThreadState {
  owner: ThreadOwner | null
  ownerAppId: string | null
  source: OwnerSource | null
  at: number | null
  handoffReason: string | null
}

export type HandoverSignal =
  | { kind: "pass"; newOwnerAppId: string | null; previousOwnerAppId: string | null; metadata: string | null }
  | { kind: "take"; newOwnerAppId: string | null; previousOwnerAppId: string | null; metadata: string | null }
  | { kind: "request"; requestedOwnerAppId: string | null; metadata: string | null }
  | { kind: "admin_handoff"; handoffReason: string | null }

const idOf = (v: unknown): string | null => (v === null || v === undefined || v === "" ? null : String(v))
const strOf = (v: unknown): string | null => (typeof v === "string" && v ? v.slice(0, 500) : null)

/**
 * Reads a handover signal from one `messaging` (or `standby`) item, by shape. Returns null for ordinary messages.
 * A `message.admin_text` notice is only a handoff when it comes WITHOUT a normal text (Meta omits mid/text then).
 */
export function parseHandoverEvent(ev: any): HandoverSignal | null {
  if (!ev || typeof ev !== "object") return null
  const p = ev.pass_thread_control
  if (p && typeof p === "object") {
    return { kind: "pass", newOwnerAppId: idOf(p.new_owner_app_id), previousOwnerAppId: idOf(p.previous_owner_app_id), metadata: strOf(p.metadata) }
  }
  const t = ev.take_thread_control
  if (t && typeof t === "object") {
    return { kind: "take", newOwnerAppId: idOf(t.new_owner_app_id), previousOwnerAppId: idOf(t.previous_owner_app_id), metadata: strOf(t.metadata) }
  }
  const r = ev.request_thread_control
  if (r && typeof r === "object") return { kind: "request", requestedOwnerAppId: idOf(r.requested_owner_app_id), metadata: strOf(r.metadata) }
  const m = ev.message
  if (m && typeof m === "object" && typeof m.admin_text === "string" && m.admin_text && !m.text && !m.is_echo) {
    return { kind: "admin_handoff", handoffReason: strOf(m.handoff_reason) }
  }
  return null
}

/** Our own app ids from the environment (the Meta app id and, if different, the Instagram app id). */
export function ourAppIds(env: Record<string, string | undefined> = process.env): string[] {
  const ids = [env.META_APP_ID, env.INSTAGRAM_APP_ID, env.NEXT_PUBLIC_INSTAGRAM_APP_ID].map((v) => String(v ?? "").trim()).filter(Boolean)
  return [...new Set(ids)]
}

/** The items of entry.standby (messages we receive while another app owns the chat). */
export function standbyEvents(entry: any): any[] {
  return entry && Array.isArray(entry.standby) ? entry.standby : []
}

/**
 * The customer's id for an event. Handover events and standby items use sender = customer, recipient = business;
 * an echo flips that (sender = business), so for echoes the recipient is the customer.
 */
export function customerIdOf(ev: any): string | null {
  if (!ev || typeof ev !== "object") return null
  if (ev.message?.is_echo) return idOf(ev.recipient?.id)
  return idOf(ev.sender?.id)
}

/**
 * New owner state after a signal. Rules:
 *  - pass_thread_control: Meta sends it to the app RECEIVING control. new_owner_app_id equal to one of our ids -> "us";
 *    another id -> "other"; no id and we do not know our ids -> "us" (we received it, so it was passed to us).
 *  - take_thread_control: sent to the app that LOST control. new owner ours -> "us", else "other".
 *  - request_thread_control: another app asks US for control. Ownership does not change.
 *  - admin_handoff: a first-party Meta app handed the chat to the connected apps -> "us".
 */
export function applySignal(prev: ThreadState, sig: HandoverSignal, ids: string[], now: number): ThreadState {
  const mine = (id: string | null) => id !== null && ids.includes(id)
  if (sig.kind === "request") return prev
  if (sig.kind === "admin_handoff") return { owner: "us", ownerAppId: null, source: "admin_handoff", at: now, handoffReason: sig.handoffReason }
  const newId = sig.newOwnerAppId
  let owner: ThreadOwner
  if (sig.kind === "pass") owner = newId === null ? "us" : ids.length === 0 ? "us" : mine(newId) ? "us" : "other"
  else owner = newId !== null && mine(newId) ? "us" : "other"
  return { owner, ownerAppId: newId, source: sig.kind, at: now, handoffReason: null }
}

/** A message reached us on the standby channel: someone else owns the chat. */
export function applyStandby(prev: ThreadState, now: number): ThreadState {
  return { owner: "other", ownerAppId: prev.owner === "other" ? prev.ownerAppId : null, source: "standby", at: now, handoffReason: null }
}

/**
 * A customer message reached us on the normal `messaging` channel. Meta delivers to the owner (or to everyone while the
 * thread is idle / routing is not set up), so a stale "other" from a standby hint is cleared. An "other" learned from an
 * explicit pass/take event is kept until Meta tells us otherwise, as the changelog asks ("wait for pass_thread_control").
 */
export function applyMessagingDelivery(prev: ThreadState, now: number): ThreadState {
  if (prev.owner !== "other") return prev
  if (prev.source === "pass" || prev.source === "take") return prev
  return { owner: "idle", ownerAppId: null, source: "messaging", at: now, handoffReason: null }
}

/** Meta refused a send because we are not the thread owner. */
export function applySendRefused(prev: ThreadState, now: number): ThreadState {
  return { owner: "other", ownerAppId: prev.ownerAppId, source: "send_error", at: now, handoffReason: null }
}

/** The one rule every sender must follow: never auto-reply while another app owns the chat. */
export function mayAutoReply(state: Pick<ThreadState, "owner"> | null | undefined): boolean {
  return !state || state.owner !== "other"
}

/** Meta's "you are not the thread owner" refusal (100/2534037, or 10/2018300). */
export function isNotThreadOwnerError(err: { code?: number; error_subcode?: number } | null | undefined): boolean {
  if (!err) return false
  return err.error_subcode === 2534037 || err.error_subcode === 2018300
}

/**
 * Meta's own inbox apps, documented as pass targets on the Conversation Routing APIs page: Page Inbox 263902037430900,
 * Instagram Inbox 1217981644879628. When one of them owns the chat a person is answering by hand in Meta's tools.
 * https://developers.facebook.com/documentation/business-messaging/instagram-messaging/features/conversation-routing/apis
 */
export const META_INBOX_APP_IDS = ["263902037430900", "1217981644879628"]

/** Short English line for the inbox and the automations page. Null when nothing needs saying. */
export function describeOwner(state: Pick<ThreadState, "owner" | "source" | "handoffReason" | "ownerAppId"> | null | undefined): string | null {
  if (!state || state.owner !== "other") {
    if (state?.source === "admin_handoff" && state.handoffReason) return `Meta AI handed this chat to you (${state.handoffReason.replace(/_/g, " ")})`
    return null
  }
  if (state.ownerAppId && META_INBOX_APP_IDS.includes(state.ownerAppId)) {
    return "This chat is being answered in Meta's inbox. Automations stay paused until it is passed back."
  }
  // Meta does not publish Business AI's app id, so any other owner is described as Meta AI (the common case per Meta's docs).
  return "Meta AI is handling this chat. Automations stay paused until Meta passes it back."
}

export const EMPTY_THREAD_STATE: ThreadState = { owner: null, ownerAppId: null, source: null, at: null, handoffReason: null }
