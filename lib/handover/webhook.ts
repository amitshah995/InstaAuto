/**
 * Webhook glue for conversation ownership.
 *
 * Who calls this: app/api/instagram/webhook/route.ts, once per webhook entry, BEFORE any automation runs.
 * Why: keeps the shared webhook file small. This reads the three ownership signals out of an entry and stores them:
 *  1. entry.standby[]       -> a customer wrote while another app (usually Meta Business AI) owns the chat: owner "other".
 *                              The message is still saved to the Celra inbox so the owner can read it; nothing is sent.
 *  2. handover items in entry.messaging[] (pass/take/request thread control, admin_text handoff) -> new owner.
 *  3. a normal customer message in entry.messaging[] -> clears a stale "other" hint (see applyMessagingDelivery).
 * Sources and what is unverified: see lib/handover/protocol.ts.
 */
import { rawQuery } from "@/lib/supabase-server"
import {
  applySignal,
  applyStandby,
  customerIdOf,
  ourAppIds,
  parseHandoverEvent,
  standbyEvents,
} from "@/lib/handover/protocol"
import { clearStaleOwner, getThreadState, saveThreadState } from "@/lib/handover/store"

export interface ThreadSignalSummary {
  standby: number
  handovers: number
}

const isOwnAccount = (user: any, id: string | null) =>
  !!id && (id === String(user.business_account_id ?? "") || id === String(user.page_id ?? "") || id === String(user.id ?? ""))

/** Saves a standby message to the inbox (no automation runs on it). Best effort; duplicates are ignored by the PK. */
async function saveStandbyMessage(user: any, igsid: string, ev: any): Promise<void> {
  const text: string = typeof ev.message?.text === "string" ? ev.message.text : ""
  if (!text && !Array.isArray(ev.message?.attachments)) return
  try {
    const conv = await rawQuery<{ id: string }>(`SELECT id FROM conversations WHERE user_id=$1 AND recipient_id=$2 LIMIT 1`, [user.id, igsid])
    if (!conv[0]) return
    await rawQuery(`UPDATE conversations SET last_message_at=now(), last_inbound_at=now() WHERE id=$1`, [conv[0].id]).catch(() => {})
    await rawQuery(
      `INSERT INTO messages (id, conversation_id, user_id, sender_id, sender_username, content, is_from_instagram)
       VALUES ($1,$2,$3,$4,'User',$5,TRUE) ON CONFLICT (id) DO NOTHING`,
      [String(ev.message?.mid || `mid_standby_${Date.now()}_${Math.random()}`), conv[0].id, user.id, igsid, text || "[Attachment]"],
    )
  } catch (e) {
    console.error("[handover] could not save standby message:", (e as Error)?.message)
  }
}

/**
 * Applies every ownership signal of one entry. Never throws: ownership bookkeeping must not stop the webhook.
 * Returns counts for logging only.
 */
export async function handleThreadSignals(user: any, entry: any, now = Date.now()): Promise<ThreadSignalSummary> {
  const summary: ThreadSignalSummary = { standby: 0, handovers: 0 }
  const ids = ourAppIds()
  try {
    for (const ev of standbyEvents(entry)) {
      if (ev?.read || ev?.delivery || ev?.message?.is_echo) continue
      const igsid = customerIdOf(ev)
      if (!igsid || isOwnAccount(user, igsid)) continue
      const sig = parseHandoverEvent(ev)
      const prev = await getThreadState(user.id, igsid)
      await saveThreadState(user.id, igsid, sig ? applySignal(prev, sig, ids, now) : applyStandby(prev, now))
      if (!sig) await saveStandbyMessage(user, igsid, ev)
      summary.standby++
    }
    for (const ev of Array.isArray(entry?.messaging) ? entry.messaging : []) {
      if (ev?.read || ev?.delivery) continue
      const igsid = customerIdOf(ev)
      if (!igsid || isOwnAccount(user, igsid)) continue
      const sig = parseHandoverEvent(ev)
      if (sig) {
        const prev = await getThreadState(user.id, igsid)
        await saveThreadState(user.id, igsid, applySignal(prev, sig, ids, now))
        summary.handovers++
        console.log(`[handover] ${sig.kind} for a conversation of user ${user.id}`)
      } else if (!ev?.message?.is_echo && (ev?.message || ev?.postback)) {
        await clearStaleOwner(user.id, igsid)
      }
    }
  } catch (e) {
    console.error("[handover] signal handling failed:", (e as Error)?.message)
  }
  return summary
}
