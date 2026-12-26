/**
 * Database side of conversation ownership (columns from migrations/40-thread-control.sql).
 *
 * Who calls this: lib/handover/webhook.ts (writes what the webhook learned), lib/messaging/send-steps.ts (Meta refused a
 * send with "not thread owner"), lib/outbound/worker.ts and the webhook (threadBlocked before any automatic send),
 * app/api/inbox/conversations/* (shows the state in the inbox).
 * Why: the pure rules live in lib/handover/protocol.ts; this file only loads and saves them.
 * Every function fails OPEN (behaves like before) when migration 40 has not been run, so deploying the code first is safe.
 */
import { rawQuery } from "@/lib/supabase-server"
import {
  EMPTY_THREAD_STATE,
  applySendRefused,
  mayAutoReply,
  type ThreadOwner,
  type ThreadState,
  type OwnerSource,
} from "@/lib/handover/protocol"

interface Row {
  thread_owner: ThreadOwner | null
  thread_owner_app_id: string | null
  thread_owner_source: OwnerSource | null
  thread_owner_at: string | null
  handoff_reason: string | null
}

const toState = (r: Row | undefined): ThreadState =>
  r
    ? {
        owner: r.thread_owner,
        ownerAppId: r.thread_owner_app_id,
        source: r.thread_owner_source,
        at: r.thread_owner_at ? new Date(r.thread_owner_at).getTime() : null,
        handoffReason: r.handoff_reason,
      }
    : EMPTY_THREAD_STATE

/** Current owner of one chat. Unknown (never seen, or migration missing) is EMPTY_THREAD_STATE. */
export async function getThreadState(userId: number | string, igsid: string): Promise<ThreadState> {
  try {
    const rows = await rawQuery<Row>(
      `SELECT thread_owner, thread_owner_app_id, thread_owner_source, thread_owner_at, handoff_reason
         FROM conversations WHERE user_id = $1 AND recipient_id = $2 LIMIT 1`,
      [userId, igsid],
    )
    return toState(rows[0])
  } catch {
    return EMPTY_THREAD_STATE
  }
}

/** True when another app owns the chat, so nothing automatic may be sent to this person. */
export async function threadBlocked(userId: number | string, igsid: string): Promise<boolean> {
  return !mayAutoReply(await getThreadState(userId, igsid))
}

/**
 * Saves a new state. Creates the conversation row when the person has never written on the normal channel (a chat that
 * Meta AI owned from the start), so the inbox can show it. Never throws.
 */
export async function saveThreadState(userId: number | string, igsid: string, s: ThreadState): Promise<void> {
  try {
    const at = s.at ? new Date(s.at).toISOString() : new Date().toISOString()
    const updated = await rawQuery(
      `UPDATE conversations SET thread_owner=$3, thread_owner_app_id=$4, thread_owner_source=$5, thread_owner_at=$6, handoff_reason=$7
        WHERE user_id=$1 AND recipient_id=$2 RETURNING id`,
      [userId, igsid, s.owner, s.ownerAppId, s.source, at, s.handoffReason],
    )
    if (updated.length > 0) return
    await rawQuery(
      `INSERT INTO conversations (user_id, recipient_id, recipient_username, last_message_at, thread_owner, thread_owner_app_id, thread_owner_source, thread_owner_at, handoff_reason)
       VALUES ($1, $2, $3, now(), $4, $5, $6, $7, $8)`,
      [userId, igsid, `cnt_${String(igsid).slice(0, 5)}...`, s.owner, s.ownerAppId, s.source, at, s.handoffReason],
    )
  } catch (e) {
    console.error("[handover] could not save thread owner (is migration 40 run?):", (e as Error)?.message)
  }
}

/**
 * A customer message came in on the normal channel: clear an "other" that was only a standby/send-error hint
 * (see applyMessagingDelivery). One conditional UPDATE, so the common case costs no read.
 */
export async function clearStaleOwner(userId: number | string, igsid: string): Promise<void> {
  try {
    await rawQuery(
      `UPDATE conversations SET thread_owner='idle', thread_owner_app_id=NULL, thread_owner_source='messaging', thread_owner_at=now()
        WHERE user_id=$1 AND recipient_id=$2 AND thread_owner='other' AND COALESCE(thread_owner_source,'') NOT IN ('pass','take')`,
      [userId, igsid],
    )
  } catch {
    // migration 40 not run
  }
}

/** Meta refused one of our sends because another app owns the chat (lib/messaging/send-steps.ts). */
export async function markSendRefused(userId: number | string, igsid: string): Promise<void> {
  const prev = await getThreadState(userId, igsid)
  await saveThreadState(userId, igsid, applySendRefused(prev, Date.now()))
}

/** How many chats another app owns right now, for the dashboard. */
export async function countOwnedElsewhere(userId: number | string): Promise<number> {
  try {
    const [r] = await rawQuery<{ n: number }>(`SELECT COUNT(*)::int AS n FROM conversations WHERE user_id=$1 AND thread_owner='other'`, [userId])
    return r?.n ?? 0
  } catch {
    return 0
  }
}
