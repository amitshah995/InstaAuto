/**
 * Rewind: DM people who commented BEFORE a comment automation existed. Pure rules (no database, no network).
 *
 * Who calls this: lib/rewind/runner.ts (scan + enqueue), app/api/automations/rewind/route.ts (eligibility, labels),
 * components/dashboard/RewindPanel.tsx (labels), tests/growth-rewind.test.ts.
 * Why: a creator often sets up the automation after the post went viral. Meta allows ONE private reply per comment within
 * 7 days of the comment (https://developers.facebook.com/documentation/instagram-platform/private-replies), so the
 * comments of the last 7 days can still get the DM. Rewind never bursts: everything goes through the paced outbound
 * queue (lib/outbound/*).
 *
 * Reading comments (https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-media/comments):
 * GET graph.instagram.com/{ig-media-id}/comments with instagram_business_basic + instagram_business_manage_comments
 * (Instagram Login). Reverse chronological by default, at most 50 per page, top-level comments only, cannot be filtered
 * by time. So we page until the first comment older than the cutoff and stop. Replies to comments are not read (the
 * live webhook does handle replies; Rewind skips them). Paging uses Graph's standard cursor `paging.cursors.after`,
 * present only while `paging.next` exists (standard Graph paging; the comments page itself does not describe it).
 */
import { pickCommentAutomation, isNextPostPending, parseIgTimestamp, type ScopedRule } from "../automations/comment-scope.ts"
import { DAY_MS, PRIVATE_REPLY_SAFETY_MS } from "../outbound/pacing.ts"

/** Most private replies one Rewind run may queue. */
export const REWIND_CAP = 500
/** "All posts" rules: how many recent posts/reels are scanned. Older posts are skipped. */
export const REWIND_MAX_MEDIA = 30
export const COMMENTS_PAGE_SIZE = 50

export interface RewindRule extends ScopedRule {
  id: string
  trigger_source?: string
  is_active?: boolean
}

/** Whether a rule can be rewound, with the reason shown to the owner when not. */
export function rewindEligibility(rule: RewindRule | null | undefined): { ok: true } | { ok: false; reason: string } {
  if (!rule) return { ok: false, reason: "Automation not found" }
  if (rule.trigger_source !== "comment") return { ok: false, reason: "Rewind works for comment automations on posts and reels" }
  if (rule.is_active === false) return { ok: false, reason: "Turn the automation on first" }
  if (rule.response_content?.response_kind === "ai_agent") return { ok: false, reason: "Rewind is not available for AI Sales Agent automations" }
  if (isNextPostPending(rule)) return { ok: false, reason: "This automation is waiting for your next post, so there are no past comments yet" }
  if (rule.trigger_type !== "keyword" && rule.trigger_type !== "reply_all") return { ok: false, reason: "Rewind needs a keyword or reply-to-all automation" }
  if (rule.trigger_type === "reply_all" && !rule.specific_media_id) return { ok: false, reason: "Reply-to-all automations need one post" }
  return { ok: true }
}

/** Oldest comment time still eligible: 7 days minus the same safety margin the queue uses. */
export function rewindCutoffMs(nowMs: number): number {
  return nowMs - 7 * DAY_MS + PRIVATE_REPLY_SAFETY_MS
}

export interface IgComment {
  id: string
  text: string
  timestampMs: number | null
  fromId: string | null
  username: string | null
}

/** Reads one page of GET /{media}/comments. Malformed entries are dropped. */
export function parseCommentsPage(json: any): { comments: IgComment[]; after: string | null; error: string | null } {
  if (!json || typeof json !== "object") return { comments: [], after: null, error: "Empty response" }
  if (json.error) return { comments: [], after: null, error: String(json.error.message || "Instagram error").slice(0, 200) }
  const comments: IgComment[] = (Array.isArray(json.data) ? json.data : [])
    .filter((c: any) => c && typeof c.id === "string")
    .map((c: any) => ({
      id: c.id,
      text: typeof c.text === "string" ? c.text : "",
      timestampMs: parseIgTimestamp(c.timestamp),
      fromId: c.from?.id ? String(c.from.id) : null,
      username: typeof c.from?.username === "string" ? c.from.username : typeof c.username === "string" ? c.username : null,
    }))
  const after = json.paging?.next && typeof json.paging?.cursors?.after === "string" ? json.paging.cursors.after : null
  return { comments, after, error: null }
}

export type CommentDecision =
  | { action: "queue" }
  | { action: "skip"; reason: "own_account" | "no_sender" | "too_old" | "no_match" | "other_rule" }
  | { action: "stop" }

/**
 * Same decision the live webhook would have made for this comment (lib/automations/comment-scope.ts pickCommentAutomation,
 * text lowercased and trimmed exactly like the webhook), restricted to the rule being rewound. A comment that another
 * rule would have answered is left alone. "stop" = older than the cutoff: since pages are newest first, nothing older
 * can follow on this post.
 */
export function decideComment(
  c: IgComment,
  ctx: { rule: RewindRule; activeCommentRules: RewindRule[]; mediaId: string; ownIds: string[]; cutoffMs: number },
): CommentDecision {
  if (c.timestampMs === null || c.timestampMs < ctx.cutoffMs) return { action: "stop" }
  if (!c.fromId) return { action: "skip", reason: "no_sender" }
  if (ctx.ownIds.includes(c.fromId)) return { action: "skip", reason: "own_account" }
  const text = c.text.toLowerCase().trim()
  const pick = pickCommentAutomation(ctx.activeCommentRules, { mediaId: ctx.mediaId, text, mediaPublishedMs: null })
  if (!pick.match) return { action: "skip", reason: "no_match" }
  if (pick.match.id !== ctx.rule.id) return { action: "skip", reason: "other_rule" }
  return { action: "queue" }
}

/** Posts to scan: the rule's one post, or the most recent posts for an "all posts" rule. */
export function mediaToScan(rule: RewindRule, recentMediaIds: string[]): string[] {
  if (rule.specific_media_id) return [rule.specific_media_id]
  return [...new Set(recentMediaIds.filter(Boolean))].slice(0, REWIND_MAX_MEDIA)
}

export interface RewindCounts {
  status: string
  sent: number
  waiting: number
  skipped: number
  failed: number
}

/** "Rewind: 42 sent, 3 skipped" plus what is still going on. */
export function rewindLabel(c: RewindCounts): string {
  const parts = [`${c.sent} sent`]
  if (c.waiting > 0) parts.push(`${c.waiting} waiting`)
  parts.push(`${c.skipped} skipped`)
  if (c.failed > 0) parts.push(`${c.failed} not delivered`)
  const tail = c.status === "running" ? " (scanning comments)" : c.status === "cancelled" ? " (cancelled)" : c.status === "failed" ? " (stopped)" : ""
  return `Rewind: ${parts.join(", ")}${tail}`
}
