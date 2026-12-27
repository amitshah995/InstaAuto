/**
 * Click-to-Instagram-Direct ads: reading the ad referral and choosing the "ad" rule. Pure (no database, no network).
 *
 * Who calls this: app/api/instagram/webhook/route.ts (DM section: detect the ad, pick the rule, label the contact),
 * lib/ads/store.ts (window end), app/api/automations/route.ts (validates "ad" rules), components/dashboard/CreateRuleForm.tsx
 * and app/dashboard/flow-builder/page.tsx (trigger "From an ad"), tests/growth-ads.test.ts.
 *
 * What Meta documents (read 2026-12-27):
 * - The person's first message after tapping a Click-to-Direct ad carries `message.referral` with
 *   { ref (only if the ad set one), ad_id, source: "ADS", type: "OPEN_THREAD", ads_context_data: { ad_title, photo_url
 *   | video_url } }. https://developers.facebook.com/documentation/instagram-platform/webhooks/examples and
 *   https://developers.facebook.com/documentation/business-messaging/instagram-messaging/webhooks
 * - Changelog, Sep 28 2026: the standard messaging window "may extend up to 7 days for conversations that start from
 *   Click-to-Messenger or Click-to-Direct ads"; the extended period starts when the person sends their first message
 *   after clicking the ad. Other entry points stay at 24 hours.
 *   https://developers.facebook.com/documentation/business-messaging/instagram-messaging/changelog/
 *   ("may": Meta decides; if it did not extend a chat, a late send fails with a window error, which our retry logic treats
 *   as permanent and never retries.)
 * Defensive: we accept the referral in message, postback or standalone positions (same as ig.me links), and treat it as
 * an ad when source is "ADS" (any case) OR an ad_id is present.
 */

export const AD_WINDOW_MS = 7 * 24 * 60 * 60 * 1000
export const ALL_ADS = "all_ads"

export interface AdReferral {
  adId: string
  ref: string | null
  adTitle: string | null
  photoUrl: string | null
  videoUrl: string | null
}

const str = (v: unknown, max = 300): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null)

function readAd(o: any): AdReferral | null {
  if (!o || typeof o !== "object") return null
  const rawId = o.ad_id
  const adId = rawId === undefined || rawId === null || rawId === "" ? null : String(rawId).trim()
  const isAds = typeof o.source === "string" && o.source.toUpperCase() === "ADS"
  if (!adId && !isAds) return null
  if (!adId) return null // an ADS referral without an ad id cannot be matched or labelled
  const ctx = o.ads_context_data && typeof o.ads_context_data === "object" ? o.ads_context_data : {}
  return { adId, ref: str(o.ref, 2083), adTitle: str(ctx.ad_title), photoUrl: str(ctx.photo_url, 2000), videoUrl: str(ctx.video_url, 2000) }
}

/** The ad referral of one messaging event, or null when the chat was not opened from an ad. */
export function extractAdReferral(event: any): AdReferral | null {
  if (!event || typeof event !== "object") return null
  return readAd(event.message?.referral) || readAd(event.postback?.referral) || readAd(event.referral)
}

/** Ad ids are numeric strings. A filter is "all_ads" or a comma list of ad ids. */
export function parseAdFilter(value: unknown): { all: true } | { all: false; ids: string[] } | null {
  const v = String(value ?? "").trim().toLowerCase()
  if (!v || v === ALL_ADS) return { all: true }
  const ids = [...new Set(v.split(",").map((s) => s.trim()).filter(Boolean))]
  if (ids.length === 0) return { all: true }
  if (ids.length > 50 || !ids.every((id) => /^\d{5,30}$/.test(id))) return null
  return { all: false, ids }
}

export function isValidAdFilter(value: unknown): boolean {
  return parseAdFilter(value) !== null
}

/** Normalised value to store as trigger_value. */
export function normalizeAdFilter(value: unknown): string {
  const f = parseAdFilter(value)
  if (!f || f.all) return ALL_ADS
  return f.ids.join(",")
}

/**
 * The DM rule for an ad click. A rule listing this ad id wins over an "all ads" rule. Only DM rules (trigger_source dm)
 * with trigger_type "ad" are considered.
 */
export function findAdRule<T extends { trigger_source?: string; trigger_type?: string; trigger_value?: string }>(rules: T[], adId: string): T | null {
  const candidates = rules.filter((r) => (r.trigger_source === "dm" || !r.trigger_source) && r.trigger_type === "ad")
  const specific = candidates.find((r) => {
    const f = parseAdFilter(r.trigger_value)
    return !!f && !f.all && f.ids.includes(adId)
  })
  if (specific) return specific
  return candidates.find((r) => parseAdFilter(r.trigger_value)?.all === true) ?? null
}

/** Contact source label (contacts.custom_fields.source), first touch wins (lib/contacts/source.ts). */
export function adSourceFor(adId: string): string {
  return `ad:${adId}`.slice(0, 80)
}

/** End of the extended window, counted from the person's first message after the click. */
export function adWindowUntil(firstMessageMs: number): number {
  return firstMessageMs + AD_WINDOW_MS
}

/** True when a send is still inside the window: 24h after the last message, or the ad window if later. */
export function withinMessagingWindow(i: { lastInboundMs: number | null; adWindowUntilMs: number | null; nowMs: number }): boolean {
  const std = i.lastInboundMs !== null && i.nowMs - i.lastInboundMs <= 24 * 60 * 60 * 1000
  const ad = i.adWindowUntilMs !== null && i.nowMs < i.adWindowUntilMs
  return std || ad
}

/** Key for "once per person" on an ad rule (same claim table as ref links). */
export function adOnceScope(adId: string): string {
  return `ad:${adId}`
}
