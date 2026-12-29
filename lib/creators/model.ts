/**
 * Celra Creators: shared constants, input cleaning and the collaboration state machine.
 * Pure (no imports from the server) so the API routes, the UI and the tests share one truth.
 *
 * Who calls this: lib/creators/store.ts, app/api/creators/*, components/creators/*, tests/creators.test.ts.
 */

export const NICHES = [
  "fashion", "beauty", "skincare", "fitness", "food", "travel", "tech", "finance", "education", "parenting",
  "home", "lifestyle", "comedy", "gaming", "music", "health", "business", "auto", "pets", "art",
] as const
export type Niche = (typeof NICHES)[number]

export const CONTENT_TYPES = ["reel", "post", "story", "ugc"] as const
export type ContentType = (typeof CONTENT_TYPES)[number]
export const CONTENT_LABEL: Record<ContentType, string> = { reel: "Reel", post: "Feed post", story: "Story", ugc: "UGC video (for the brand's own use)" }

export const GOALS = ["awareness", "leads", "sales", "ugc"] as const
export type Goal = (typeof GOALS)[number]
export const GOAL_LABEL: Record<Goal, string> = { awareness: "Awareness", leads: "Leads (comments and DMs)", sales: "Sales", ugc: "UGC videos only" }

export const USAGE_RIGHTS = ["organic", "paid_30", "paid_90", "perpetual"] as const
export type UsageRights = (typeof USAGE_RIGHTS)[number]
export const USAGE_LABEL: Record<UsageRights, string> = {
  organic: "Brand may repost on its own social accounts",
  paid_30: "Repost, plus use in paid ads for 30 days",
  paid_90: "Repost, plus use in paid ads for 90 days",
  perpetual: "Repost and paid ads with no end date",
}

export const COLLAB_STATUSES = [
  "invited", "applied", "accepted", "declined", "rejected", "withdrawn",
  "draft_submitted", "changes_requested", "approved", "posted", "completed", "cancelled",
] as const
export type CollabStatus = (typeof COLLAB_STATUSES)[number]
export const STATUS_LABEL: Record<CollabStatus, string> = {
  invited: "Invited", applied: "Applied", accepted: "Accepted", declined: "Declined", rejected: "Not selected",
  withdrawn: "Withdrawn", draft_submitted: "Draft in review", changes_requested: "Changes requested",
  approved: "Draft approved", posted: "Posted", completed: "Completed", cancelled: "Cancelled",
}

/** Statuses where the brand may record a payment and see the creator's UPI id. */
export const PAYABLE: ReadonlySet<CollabStatus> = new Set(["approved", "posted", "completed"])
/** Statuses where the creator has a live collaboration (tracking link works). */
export const ACTIVE: ReadonlySet<CollabStatus> = new Set(["accepted", "draft_submitted", "changes_requested", "approved", "posted", "completed"])

export type Actor = "brand" | "creator"
export type CollabAction =
  | "accept_application" | "reject_application" | "accept_invite" | "decline_invite" | "withdraw"
  | "submit_draft" | "approve_draft" | "request_changes" | "submit_post" | "complete" | "cancel"

const TRANSITIONS: Record<CollabAction, { actor: Actor; from: CollabStatus[]; to: CollabStatus }> = {
  accept_application: { actor: "brand", from: ["applied"], to: "accepted" },
  reject_application: { actor: "brand", from: ["applied", "invited"], to: "rejected" },
  accept_invite: { actor: "creator", from: ["invited"], to: "accepted" },
  decline_invite: { actor: "creator", from: ["invited"], to: "declined" },
  withdraw: { actor: "creator", from: ["applied"], to: "withdrawn" },
  submit_draft: { actor: "creator", from: ["accepted", "changes_requested"], to: "draft_submitted" },
  approve_draft: { actor: "brand", from: ["draft_submitted"], to: "approved" },
  request_changes: { actor: "brand", from: ["draft_submitted"], to: "changes_requested" },
  submit_post: { actor: "creator", from: ["approved", "posted"], to: "posted" },
  complete: { actor: "brand", from: ["posted"], to: "completed" },
  cancel: { actor: "brand", from: ["accepted", "draft_submitted", "changes_requested", "approved"], to: "cancelled" },
}

/** Pure: may this actor take this action from this status? Returns the next status or a reason. */
export function nextStatus(action: CollabAction, actor: Actor, from: CollabStatus): { ok: true; to: CollabStatus } | { ok: false; error: string } {
  const t = TRANSITIONS[action]
  if (!t) return { ok: false, error: "Unknown action" }
  if (t.actor !== actor) return { ok: false, error: "You cannot do this on this collaboration." }
  if (!t.from.includes(from)) return { ok: false, error: `This collaboration is "${STATUS_LABEL[from]}", so this step is not available.` }
  return { ok: true, to: t.to }
}
export const isCollabAction = (x: unknown): x is CollabAction => typeof x === "string" && x in TRANSITIONS

// ---------------------------------------------------------------- money
/** "1,499.50" or 1499.5 -> 149950 paise. Null when empty; error when invalid or out of range. */
export function inrToPaise(v: unknown, { max = 1_000_000 } = {}): { ok: true; paise: number | null } | { ok: false; error: string } {
  if (v === undefined || v === null || v === "") return { ok: true, paise: null }
  const n = typeof v === "number" ? v : Number(String(v).replace(/[,₹\s]/g, ""))
  if (!Number.isFinite(n) || n < 0) return { ok: false, error: "Enter an amount in rupees." }
  if (n > max) return { ok: false, error: `Amounts above ₹${max.toLocaleString("en-IN")} are not allowed.` }
  return { ok: true, paise: Math.round(n * 100) }
}
export const formatInrPaise = (p: number | null | undefined) =>
  p === null || p === undefined ? "—" : "₹" + (p / 100).toLocaleString("en-IN", { maximumFractionDigits: p % 100 ? 2 : 0 })

// ---------------------------------------------------------------- cleaning
const str = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim().slice(0, max) : "")
export const cleanText = str

/** Lowercase, deduplicated list of short tags from an array or a comma-separated string. */
export function cleanList(v: unknown, { max = 10, len = 40 } = {}): string[] {
  const raw = Array.isArray(v) ? v : typeof v === "string" ? v.split(/[,\n]/) : []
  const out: string[] = []
  for (const x of raw) {
    const s = str(x, len).replace(/\s+/g, " ")
    if (s && !out.some((o) => o.toLowerCase() === s.toLowerCase())) out.push(s)
    if (out.length >= max) break
  }
  return out
}
const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T => (allowed as readonly string[]).includes(v as string) ? (v as T) : fallback
const pickMany = <T extends string>(v: unknown, allowed: readonly T[]): T[] => cleanList(v, { max: allowed.length }).map((s) => s.toLowerCase()).filter((s): s is T => (allowed as readonly string[]).includes(s))

/** Accepts only https URLs. Returns "" for empty and null for anything else. */
export function cleanUrl(v: unknown): string | null {
  const s = str(v, 500)
  if (!s) return ""
  try {
    const u = new URL(s)
    if (u.protocol !== "https:" || !u.hostname.includes(".")) return null
    return u.toString()
  } catch {
    return null
  }
}

export interface ProfileInput {
  displayName: string; bio: string; niches: Niche[]; city: string; languages: string[]; contentTypes: ContentType[]
  rateReelPaise: number | null; ratePostPaise: number | null; rateStoryPaise: number | null; rateUgcPaise: number | null
  /** undefined = keep the saved UPI id, null = remove it, string = new UPI id */
  payoutUpi: string | null | undefined; payoutName: string; visible: boolean
}

export const UPI_RE = /^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z][a-zA-Z0-9.\-]{1,63}$/

export function sanitizeProfile(b: any): { ok: true; value: ProfileInput } | { ok: false; error: string } {
  const niches = pickMany(b?.niches, NICHES)
  if (niches.length === 0) return { ok: false, error: "Pick at least one niche." }
  const rates: Record<string, number | null> = {}
  for (const k of ["rateReel", "ratePost", "rateStory", "rateUgc"]) {
    const r = inrToPaise(b?.[k])
    if (!r.ok) return { ok: false, error: r.error }
    rates[k] = r.paise
  }
  const upiRaw = str(b?.payoutUpi, 260)
  if (upiRaw && !UPI_RE.test(upiRaw)) return { ok: false, error: "That UPI id does not look right. It should look like name@bank." }
  return {
    ok: true,
    value: {
      displayName: str(b?.displayName, 80), bio: str(b?.bio, 600), niches, city: str(b?.city, 60),
      languages: cleanList(b?.languages, { max: 6, len: 24 }), contentTypes: pickMany(b?.contentTypes, CONTENT_TYPES),
      rateReelPaise: rates.rateReel, ratePostPaise: rates.ratePost, rateStoryPaise: rates.rateStory, rateUgcPaise: rates.rateUgc,
      payoutUpi: upiRaw ? upiRaw.toLowerCase() : b?.payoutUpi === "" ? null : undefined,
      payoutName: str(b?.payoutName, 80), visible: b?.visible !== false,
    },
  }
}

export interface CampaignInput {
  brandName: string; title: string; product: string; goal: Goal; deliverables: Partial<Record<ContentType, number>>
  payPaise: number; bonusNote: string; productSeeding: boolean; creatorsWanted: number
  niches: Niche[]; cities: string[]; languages: string[]; minFollowers: number; maxFollowers: number | null
  briefSummary: string; keyMessages: string[]; dos: string[]; donts: string[]; hooks: string[]
  requiredHashtags: string[]; requiredMentions: string[]; moodLinks: string[]
  commentKeyword: string; landingUrl: string; usageRights: UsageRights; disclosure: string
  applyBy: string | null; postBy: string | null
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const tag = (s: string, prefix: "#" | "@") => {
  const t = s.replace(/^[#@]+/, "").replace(/[^\p{L}\p{N}_.]/gu, "")
  return t ? prefix + t : ""
}

export function sanitizeCampaign(b: any): { ok: true; value: CampaignInput } | { ok: false; error: string } {
  const title = str(b?.title, 120)
  if (title.length < 3) return { ok: false, error: "Give the campaign a title (at least 3 characters)." }
  const pay = inrToPaise(b?.payInr)
  if (!pay.ok) return { ok: false, error: pay.error }
  const deliverables: Partial<Record<ContentType, number>> = {}
  for (const k of CONTENT_TYPES) {
    const n = Math.floor(Number(b?.deliverables?.[k] ?? 0))
    if (Number.isFinite(n) && n > 0) deliverables[k] = Math.min(n, 20)
  }
  if (Object.keys(deliverables).length === 0) return { ok: false, error: "Add at least one deliverable, for example 1 Reel." }
  const landing = cleanUrl(b?.landingUrl)
  if (landing === null) return { ok: false, error: "The link must start with https://" }
  const moodLinks = cleanList(b?.moodLinks, { max: 8, len: 500 }).map(cleanUrl).filter((u): u is string => !!u)
  const minF = Math.max(0, Math.floor(Number(b?.minFollowers) || 0))
  const maxRaw = b?.maxFollowers === "" || b?.maxFollowers === null || b?.maxFollowers === undefined ? null : Math.floor(Number(b.maxFollowers))
  if (maxRaw !== null && (!Number.isFinite(maxRaw) || maxRaw < minF)) return { ok: false, error: "Maximum followers must be more than the minimum." }
  const applyBy = DATE_RE.test(String(b?.applyBy ?? "")) ? String(b.applyBy) : null
  const postBy = DATE_RE.test(String(b?.postBy ?? "")) ? String(b.postBy) : null
  const disclosure = str(b?.disclosure, 40) || "#ad"
  return {
    ok: true,
    value: {
      brandName: str(b?.brandName, 80), title, product: str(b?.product, 300), goal: pick(b?.goal, GOALS, "awareness"),
      deliverables, payPaise: pay.paise ?? 0, bonusNote: str(b?.bonusNote, 300), productSeeding: b?.productSeeding === true,
      creatorsWanted: Math.min(500, Math.max(1, Math.floor(Number(b?.creatorsWanted) || 5))),
      niches: pickMany(b?.niches, NICHES), cities: cleanList(b?.cities, { max: 10, len: 60 }), languages: cleanList(b?.languages, { max: 6, len: 24 }),
      minFollowers: minF, maxFollowers: maxRaw,
      briefSummary: str(b?.briefSummary, 2000), keyMessages: cleanList(b?.keyMessages, { max: 8, len: 200 }),
      dos: cleanList(b?.dos, { max: 10, len: 200 }), donts: cleanList(b?.donts, { max: 10, len: 200 }), hooks: cleanList(b?.hooks, { max: 8, len: 200 }),
      requiredHashtags: cleanList(b?.requiredHashtags, { max: 5, len: 40 }).map((s) => tag(s, "#")).filter(Boolean),
      requiredMentions: cleanList(b?.requiredMentions, { max: 5, len: 40 }).map((s) => tag(s, "@")).filter(Boolean),
      moodLinks, commentKeyword: str(b?.commentKeyword, 30).toUpperCase().replace(/[^\p{L}\p{N}]/gu, ""),
      landingUrl: landing, usageRights: pick(b?.usageRights, USAGE_RIGHTS, "organic"), disclosure, applyBy, postBy,
    },
  }
}

// ---------------------------------------------------------------- tracking
const CODE_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"
/** Short, unambiguous code for /c/<code>. `rand` is injectable for tests. */
export function newTrackingCode(rand: (n: number) => Uint8Array): string {
  const bytes = rand(8)
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("")
}
export const isTrackingCode = (s: unknown): s is string => typeof s === "string" && /^[a-z2-9]{8}$/.test(s)

/** The landing URL with UTM tags so the brand's analytics can see which creator sent the visit. */
export function trackedDestination(landingUrl: string, campaignTitle: string, code: string): string | null {
  try {
    const u = new URL(landingUrl)
    if (u.protocol !== "https:") return null
    const slug = campaignTitle.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "campaign"
    u.searchParams.set("utm_source", "instagram")
    u.searchParams.set("utm_medium", "creator")
    u.searchParams.set("utm_campaign", slug)
    u.searchParams.set("utm_content", code)
    return u.toString()
  } catch {
    return null
  }
}

/** Instagram post or Reel link from the creator. */
export function cleanPostUrl(v: unknown): string | null {
  const s = str(v, 500)
  try {
    const u = new URL(s)
    if (u.protocol !== "https:" || !/(^|\.)instagram\.com$/.test(u.hostname)) return null
    const m = u.pathname.match(/^\/(?:[\w.]+\/)?(p|reel|reels|tv)\/([A-Za-z0-9_-]+)/)
    return m ? `https://www.instagram.com/${m[1] === "reels" ? "reel" : m[1]}/${m[2]}/` : null
  } catch {
    return null
  }
}
/** The shortcode of an Instagram post URL, for comparing a creator's link with their own media list. */
export const postShortcode = (url: string | null | undefined) => (url ? url.match(/\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/)?.[1] ?? null : null)
