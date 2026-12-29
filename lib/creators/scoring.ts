/**
 * Celra Creators: creator stats from the creator's own Instagram data, the campaign match score,
 * and automatic checks on a draft caption. Pure, so the UI and tests can use it.
 *
 * Match score: a plain weighted sum of simple rules (niche, followers range, city, language, engagement,
 * content type, completed profile). It deliberately avoids any text-similarity or trained model.
 */
import type { ContentType, Niche } from "./model.ts"

// ---------------------------------------------------------------- stats
export interface MediaLike { kind: string; timestamp: string; likeCount?: number; commentCount: number }
export interface CreatorStats {
  followers: number; mediaCount: number; avgLikes: number | null; avgComments: number
  engagementPct: number | null; reelsSharePct: number | null; postsPerWeek: number | null
}

/** Averages over the most recent posts (up to 30). Likes can be hidden, so they are optional. */
export function computeStats(followers: number, mediaCount: number, media: MediaLike[], now = Date.now()): CreatorStats {
  const recent = media.slice(0, 30)
  const withLikes = recent.filter((m) => typeof m.likeCount === "number")
  const avgLikes = withLikes.length ? Math.round(withLikes.reduce((s, m) => s + (m.likeCount ?? 0), 0) / withLikes.length) : null
  const avgComments = recent.length ? Math.round(recent.reduce((s, m) => s + m.commentCount, 0) / recent.length) : 0
  const engagementPct = followers > 0 && recent.length && avgLikes !== null ? Math.round(((avgLikes + avgComments) / followers) * 10000) / 100 : null
  const reelsSharePct = recent.length ? Math.round((recent.filter((m) => m.kind === "reel").length / recent.length) * 1000) / 10 : null
  let postsPerWeek: number | null = null
  if (recent.length >= 2) {
    const oldest = Math.min(...recent.map((m) => +new Date(m.timestamp)))
    const weeks = Math.max(1, (now - oldest) / (7 * 86_400_000))
    postsPerWeek = Math.round((recent.length / weeks) * 10) / 10
  }
  return { followers, mediaCount, avgLikes, avgComments, engagementPct, reelsSharePct, postsPerWeek }
}

/** Rough tier names used in filters and cards. */
export function followerTier(f: number | null | undefined): string {
  if (!f) return "New"
  if (f < 10_000) return "Nano"
  if (f < 100_000) return "Micro"
  if (f < 500_000) return "Mid-tier"
  if (f < 1_000_000) return "Macro"
  return "Mega"
}

// ---------------------------------------------------------------- matching
export interface MatchCreator {
  niches: string[]; city: string; languages: string[]; contentTypes: string[]
  followers: number | null; engagementPct: number | null; bio: string; ratesSet: boolean
}
export interface MatchCampaign {
  niches: string[]; cities: string[]; languages: string[]; minFollowers: number; maxFollowers: number | null
  deliverables: Partial<Record<ContentType, number>>
}

const lc = (a: string[]) => a.map((x) => x.toLowerCase().trim()).filter(Boolean)

export function matchScore(c: MatchCreator, k: MatchCampaign): { score: number; reasons: string[]; fits: boolean } {
  const reasons: string[] = []
  let score = 0
  let fits = true

  const cn = lc(c.niches), kn = lc(k.niches)
  if (kn.length === 0) score += 20
  else {
    const hit = kn.filter((n) => cn.includes(n))
    if (hit.length) { score += 35; reasons.push(`Creates ${hit.join(", ")} content`) }
    else fits = false
  }

  const f = c.followers ?? 0
  const inRange = f >= k.minFollowers && (k.maxFollowers === null || f <= k.maxFollowers)
  if (inRange) { score += 20; if (k.minFollowers || k.maxFollowers) reasons.push("Follower count is in your range") }
  else fits = false

  const kc = lc(k.cities)
  if (kc.length === 0) score += 10
  else if (kc.includes(c.city.toLowerCase().trim())) { score += 10; reasons.push(`Based in ${c.city}`) }

  const kl = lc(k.languages)
  if (kl.length === 0) score += 5
  else if (kl.some((l) => lc(c.languages).includes(l))) { score += 5; reasons.push("Speaks your language") }

  const e = c.engagementPct
  if (e !== null) {
    const pts = e >= 6 ? 15 : e >= 3 ? 11 : e >= 1.5 ? 7 : e >= 0.5 ? 3 : 0
    score += pts
    if (pts >= 11) reasons.push(`Engagement ${e}%`)
  }

  const wanted = Object.keys(k.deliverables)
  const ct = lc(c.contentTypes)
  if (ct.length === 0 || wanted.every((w) => ct.includes(w))) score += 10
  else if (wanted.some((w) => ct.includes(w))) score += 5

  if (c.bio.trim() && c.ratesSet) score += 5

  return { score: Math.min(100, score), reasons: reasons.slice(0, 4), fits }
}

// ---------------------------------------------------------------- compliance checks on a draft caption
export type CheckState = "good" | "warn" | "bad"
export interface DraftCheck { id: string; label: string; state: CheckState; detail: string }
export interface CheckCampaign { requiredHashtags: string[]; requiredMentions: string[]; disclosure: string; commentKeyword: string; donts: string[] }

const DISCLOSURES = ["#ad", "#sponsored", "#collab", "#paidpartnership", "#partnership", "paid partnership"]
/** Phrases that need proof or are not allowed in ads in India (ASCI). A warning, not a block. */
const RISKY = [
  /\bguarantee(d|s)?\b/i, /\b100\s?%\s?(result|effective|safe|cure)/i, /\bcure[sd]?\b/i, /\bpermanent(ly)?\b/i,
  /\bno side[- ]?effects?\b/i, /\bclinically proven\b/i, /\bdoctor recommended\b/i, /\b(get|make|earn) rich\b/i,
  /\bdouble your money\b/i, /\brisk[- ]?free\b/i, /\bnumber ?1\b|\b#1\b|\bbest in (india|the world)\b/i, /\binstant(ly)? (results?|weight loss)\b/i,
]

export function checkDraft(caption: string, k: CheckCampaign): DraftCheck[] {
  const text = caption || ""
  const lower = text.toLowerCase()
  const tags = new Set((text.match(/#[\p{L}\p{N}_]+/gu) || []).map((t) => t.toLowerCase()))
  const mentions = new Set((text.match(/@[\w.]+/g) || []).map((t) => t.toLowerCase()))
  const out: DraftCheck[] = []
  const add = (id: string, label: string, state: CheckState, detail: string) => out.push({ id, label, state, detail })

  const want = (k.disclosure || "#ad").toLowerCase()
  if (lower.includes(want) || DISCLOSURES.some((d) => lower.includes(d))) add("disclosure", "Ad disclosure", "good", "The caption says it is a paid collaboration.")
  else add("disclosure", "Ad disclosure", "bad", `Add ${k.disclosure || "#ad"} near the start of the caption, and turn on Instagram's "Paid partnership" label. Indian ad rules (ASCI) require a clear disclosure.`)

  const missingTags = k.requiredHashtags.filter((h) => !tags.has(h.toLowerCase()))
  if (k.requiredHashtags.length) add("hashtags", "Required hashtags", missingTags.length ? "bad" : "good", missingTags.length ? `Missing: ${missingTags.join(" ")}` : "All required hashtags are there.")
  const missingMentions = k.requiredMentions.filter((m) => !mentions.has(m.toLowerCase()))
  if (k.requiredMentions.length) add("mentions", "Required mentions", missingMentions.length ? "bad" : "good", missingMentions.length ? `Missing: ${missingMentions.join(" ")}` : "All required mentions are there.")

  if (k.commentKeyword) {
    const has = new RegExp(`(^|[^\\p{L}\\p{N}])${k.commentKeyword.toLowerCase()}([^\\p{L}\\p{N}]|$)`, "u").test(lower)
    add("keyword", "Comment keyword", has ? "good" : "warn", has ? `Asks people to comment ${k.commentKeyword}.` : `Ask viewers to comment ${k.commentKeyword} so the brand can send them the details automatically.`)
  }

  if (tags.size > 5) add("hashtag-count", "Hashtag count", "warn", `${tags.size} hashtags. Instagram now limits posts and Reels to five.`)

  const risky = RISKY.filter((r) => r.test(text)).map((r) => text.match(r)?.[0]).filter(Boolean) as string[]
  if (risky.length) add("claims", "Claims", "warn", `Check these words with the brand: "${risky.join('", "')}". Claims like these need proof or are not allowed in ads.`)

  const dontHits = k.donts.filter((d) => {
    const words = d.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) || []
    return words.length > 0 && words.length <= 3 && words.every((w) => lower.includes(w))
  })
  if (dontHits.length) add("donts", "Brief don'ts", "warn", `The caption may go against the brief: ${dontHits.join("; ")}`)

  if ([...text].length > 2200) add("length", "Length", "bad", "Captions can be at most 2,200 characters.")
  return out
}

export const hasBlockingCheck = (checks: DraftCheck[]) => checks.some((c) => c.state === "bad")
export type { Niche }
