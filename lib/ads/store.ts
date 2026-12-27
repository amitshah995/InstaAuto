/**
 * Database side of Click-to-Direct ads (columns from migrations/43-ads.sql).
 *
 * Who calls this: app/api/instagram/webhook/route.ts (records the ad click on the person's first message, reads the
 * window end before queuing a reply) and lib/messaging/send-steps.ts (enqueueJob: delayed steps of an ad chat may run
 * until the ad window ends instead of 24h).
 * Why: Meta allows up to 7 days for chats started from these ads (see lib/ads/referral.ts). Fails open: without
 * migration 43 everything behaves exactly as before (24h).
 */
import { rawQuery } from "@/lib/supabase-server"
import { adWindowUntil, type AdReferral } from "@/lib/ads/referral"

/** Stores the ad and starts the window at this message. The conversation row exists already (the webhook created it). */
export async function recordAdReferral(userId: number | string, igsid: string, ad: AdReferral, messageAtMs: number): Promise<void> {
  try {
    await rawQuery(
      `UPDATE conversations SET ad_id=$3, ad_title=$4, ad_referral_at=$5, ad_window_expires_at=$6 WHERE user_id=$1 AND recipient_id=$2`,
      [userId, igsid, ad.adId, ad.adTitle, new Date(messageAtMs).toISOString(), new Date(adWindowUntil(messageAtMs)).toISOString()],
    )
  } catch (e) {
    console.error("[ads] could not store ad referral (is migration 43 run?):", (e as Error)?.message)
  }
}

/** End of the ad window for this chat in ms, or null (no ad, expired data, or migration missing). */
export async function getAdWindowUntil(userId: number | string, igsid: string): Promise<number | null> {
  try {
    const [r] = await rawQuery<{ until: string | null }>(
      `SELECT ad_window_expires_at AS until FROM conversations WHERE user_id=$1 AND recipient_id=$2 LIMIT 1`,
      [userId, igsid],
    )
    const ms = r?.until ? new Date(r.until).getTime() : NaN
    return Number.isFinite(ms) ? ms : null
  } catch {
    return null
  }
}
