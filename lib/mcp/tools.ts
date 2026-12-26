/**
 * The tools the Celra MCP server exposes to Claude, ChatGPT or any MCP client.
 *
 * Who calls this:
 *  - lib/mcp/server.ts registers every entry of MCP_TOOLS on an McpServer and routes calls to runTool().
 *  - tests/mcp-tools.test.ts runs runTool() with a fake query function to check validation, scopes and tenant scoping.
 * Why it is written this way:
 *  - Tenant isolation: every SQL statement takes the workspace id (ctx.accountId) as its FIRST parameter ($1) and filters
 *    on user_id = $1 / account. The id comes from the verified token, never from tool input.
 *  - Inputs are validated with zod here (the SDK validates too; this is the gate tests can exercise without HTTP).
 *  - Safety: no tool can send a DM (Instagram only lets a business reply to people who wrote first, and an assistant
 *    must not start conversations), and no tool returns access tokens, webhook secrets, API keys or unconsented phones.
 *    New automations created here start switched OFF unless the caller explicitly asks for active: true.
 *  - Every query tolerates a table that does not exist yet (returns zeros/empty instead of failing the whole call).
 */
import { z } from "zod"
import { hasScope, type Scope } from "./tokens.ts"
import { applyTagChange, cleanTags } from "../contacts/segments.ts"
import { sanitizeResponseContent } from "../automations/sanitize.ts"
import type { QueryFn } from "./token-store.ts"

export interface ToolCtx {
  /** Workspace id from the verified token. First SQL parameter of every statement. */
  accountId: string
  scopes: Scope[]
  /** The person the token belongs to (for the audit log). */
  actorId: string
  /** Optional audit hook (wired by app/api/mcp/route.ts to audit_events). Must never throw. */
  audit?: (action: string, target: string, meta?: Record<string, unknown>) => Promise<void>
}

export interface ToolDef {
  name: string
  title: string
  description: string
  scope: Scope
  shape: z.ZodRawShape
  run: (ctx: ToolCtx, args: any, q: QueryFn) => Promise<unknown>
}

export type ToolResult = { ok: true; data: unknown } | { ok: false; error: string }

const uuid = z.string().uuid()
const LEAD_STATUSES = ["new", "engaged", "email_lead", "wa_lead", "handoff"] as const
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const MAX_RANGE_DAYS = 366

/** Runs a read that may hit a missing table; returns `fallback` instead of throwing. */
async function tolerant<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn()
  } catch (e) {
    const msg = (e as Error)?.message || ""
    if (/does not exist|relation|column/i.test(msg)) return fallback
    throw e
  }
}

const clip = (s: unknown, n: number) => (typeof s === "string" ? (s.length > n ? s.slice(0, n) + "…" : s) : s ?? null)

/** Pure: validates a YYYY-MM-DD range. Exported for tests and for the analytics route. */
export function parseDateRange(from: string, to: string): { from: string; to: string } | { error: string } {
  if (!DATE_RE.test(from) || !DATE_RE.test(to)) return { error: "Dates must look like 2026-01-31." }
  const a = Date.parse(from + "T00:00:00Z")
  const b = Date.parse(to + "T00:00:00Z")
  if (!Number.isFinite(a) || !Number.isFinite(b)) return { error: "That date does not exist." }
  if (new Date(a).toISOString().slice(0, 10) !== from || new Date(b).toISOString().slice(0, 10) !== to) return { error: "That date does not exist." }
  if (b < a) return { error: "`from` must be on or before `to`." }
  if ((b - a) / 86_400_000 + 1 > MAX_RANGE_DAYS) return { error: `The range can be at most ${MAX_RANGE_DAYS} days.` }
  return { from, to }
}

/** Pure: comma/array keywords -> clean lowercase list (1-10 keywords, 1-40 chars each). */
export function parseKeywords(input: string | string[]): string[] | null {
  const raw = Array.isArray(input) ? input : String(input).split(",")
  const out: string[] = []
  for (const k of raw) {
    const t = String(k).replace(/\s+/g, " ").trim().toLowerCase()
    if (!t) continue
    if (t.length > 40) return null
    if (!out.includes(t)) out.push(t)
  }
  return out.length >= 1 && out.length <= 10 ? out : null
}

export const MCP_TOOLS: ToolDef[] = [
  {
    name: "list_automations",
    title: "List automations",
    description: "Lists this account's DM automations (comment, DM, story and live triggers) with their keywords and on/off state.",
    scope: "read",
    shape: {
      active: z.boolean().optional().describe("Only automations that are on (true) or off (false)."),
      limit: z.number().int().min(1).max(100).optional().describe("Maximum rows, default 50."),
    },
    run: async (ctx, a, q) => {
      const rows = await q(
        `SELECT id::text AS id, name, trigger_source, trigger_type, trigger_value AS keywords, specific_media_id AS media_id, is_active, created_at
           FROM automations WHERE user_id=$1 AND ($2::boolean IS NULL OR is_active=$2)
          ORDER BY created_at DESC LIMIT $3`,
        [ctx.accountId, a.active ?? null, a.limit ?? 50],
      )
      return { automations: rows }
    },
  },
  {
    name: "get_automation_stats",
    title: "Automation stats",
    description: "Matches, DMs sent and failed sends for one automation over the last N days.",
    scope: "read",
    shape: {
      automation_id: uuid.describe("Automation id from list_automations."),
      days: z.number().int().min(1).max(365).optional().describe("Look-back window in days, default 30."),
    },
    run: async (ctx, a, q) => {
      const days = a.days ?? 30
      const [auto] = await q(`SELECT id::text AS id, name, is_active FROM automations WHERE user_id=$1 AND id::text=$2`, [ctx.accountId, a.automation_id])
      if (!auto) return { error: "Automation not found." }
      const [runs] = await tolerant(
        () =>
          q(
            `SELECT COUNT(*) FILTER (WHERE matched)::int AS matched,
                    COUNT(*) FILTER (WHERE action_status='sent')::int AS sent,
                    COUNT(*) FILTER (WHERE action_status='failed')::int AS failed
               FROM automation_runs WHERE user_id=$1 AND automation_id::text=$2 AND created_at > now() - $3::int * interval '1 day'`,
            [ctx.accountId, a.automation_id, days],
          ),
        [{ matched: 0, sent: 0, failed: 0 }],
      )
      return { automation: auto, days, ...runs }
    },
  },
  {
    name: "toggle_automation",
    title: "Turn an automation on or off",
    description: "Switches one automation on or off. Needs a token with the write scope.",
    scope: "write",
    shape: { automation_id: uuid, active: z.boolean() },
    run: async (ctx, a, q) => {
      const rows = await q(
        `UPDATE automations SET is_active=$3, updated_at=now() WHERE user_id=$1 AND id::text=$2 RETURNING id::text AS id, name, is_active`,
        [ctx.accountId, a.automation_id, a.active],
      )
      if (!rows.length) return { error: "Automation not found." }
      await ctx.audit?.("automation.toggle", rows[0].id, { active: a.active, via: "mcp" })
      return { automation: rows[0] }
    },
  },
  {
    name: "create_comment_automation",
    title: "Create a comment automation",
    description:
      "Creates a rule that privately replies by DM to people who comment a keyword on one post/Reel or on all posts. " +
      "It starts switched OFF unless active is true, so you can review it in the dashboard first. Needs the write scope.",
    scope: "write",
    shape: {
      keywords: z.union([z.string().min(1).max(400), z.array(z.string().min(1).max(40)).min(1).max(10)]).describe("Keyword or comma-separated keywords, e.g. \"price, link\"."),
      reply_text: z.string().trim().min(1).max(1000).describe("The DM sent to the person who commented."),
      media_id: z.string().regex(/^\d{5,40}$/).optional().describe("Instagram media id of one post or Reel. Leave out and set all_posts to true for every post."),
      all_posts: z.boolean().optional().describe("Listen on every post instead of one."),
      name: z.string().trim().min(1).max(80).optional(),
      active: z.boolean().optional().describe("Switch it on immediately. Default false."),
    },
    run: async (ctx, a, q) => {
      if (!!a.media_id === !!a.all_posts) return { error: "Give either media_id (one post) or all_posts: true, not both." }
      const keywords = parseKeywords(a.keywords)
      if (!keywords) return { error: "Use 1 to 10 keywords of at most 40 characters each." }
      const content = sanitizeResponseContent({ check_follow: false, comment_scope: a.media_id ? "specific" : "all", message: a.reply_text })
      const name = a.name || `Comment: ${keywords.join(", ")}`.slice(0, 80)
      const rows = await q(
        `INSERT INTO automations (user_id, name, trigger_source, trigger_type, trigger_value, response_type, response_content, is_active, specific_media_id)
         VALUES ($1,$2,'comment','keyword',$3,'pro',$4,$5,$6)
         RETURNING id::text AS id, name, trigger_value AS keywords, specific_media_id AS media_id, is_active`,
        [ctx.accountId, name, keywords.join(", "), JSON.stringify(content), a.active === true, a.media_id ?? null],
      )
      await ctx.audit?.("automation.create", rows[0]?.id ?? "", { via: "mcp", active: a.active === true })
      return { automation: rows[0] }
    },
  },
  {
    name: "list_contacts",
    title: "List contacts",
    description: "Pages through contacts (people who messaged or commented). Filter by tag or lead status.",
    scope: "read",
    shape: {
      page: z.number().int().min(1).max(10_000).optional(),
      page_size: z.number().int().min(1).max(100).optional(),
      tag: z.string().min(1).max(30).optional(),
      lead_status: z.enum(LEAD_STATUSES).optional(),
    },
    run: async (ctx, a, q) => {
      const size = a.page_size ?? 25
      const page = a.page ?? 1
      const tag = a.tag ? cleanTags([a.tag])[0] ?? null : null
      const where = `c.user_id=$1 AND ($2::text IS NULL OR c.tags ? $2) AND ($3::text IS NULL OR c.lead_status=$3)`
      const [total] = await q(`SELECT COUNT(*)::int AS n FROM contacts c WHERE ${where}`, [ctx.accountId, tag, a.lead_status ?? null])
      const rows = await q(
        `SELECT c.id::text AS id, c.name, c.tags, c.lead_status, c.lead_score, c.custom_fields->>'source' AS source, c.created_at, c.updated_at
           FROM contacts c WHERE ${where}
          ORDER BY c.created_at DESC LIMIT $4 OFFSET $5`,
        [ctx.accountId, tag, a.lead_status ?? null, size, (page - 1) * size],
      )
      return { page, page_size: size, total: Number(total?.n || 0), contacts: rows }
    },
  },
  {
    name: "get_contact",
    title: "Get one contact",
    description: "Full details of one contact: name, consented email/phone, tags, notes, custom fields and lead status.",
    scope: "read",
    shape: { contact_id: uuid },
    run: async (ctx, a, q) => {
      // unverified_phone (a number given without consent) is deliberately not selected.
      const [row] = await q(
        `SELECT id::text AS id, igsid, name, email, phone, tags, notes, custom_fields, lead_status, lead_score, lead_media_id, created_at, updated_at
           FROM contacts WHERE user_id=$1 AND id::text=$2`,
        [ctx.accountId, a.contact_id],
      )
      return row ? { contact: row } : { error: "Contact not found." }
    },
  },
  {
    name: "tag_contact",
    title: "Tag a contact",
    description: "Adds and/or removes tags on one contact. Needs the write scope.",
    scope: "write",
    shape: {
      contact_id: uuid,
      add: z.array(z.string().min(1).max(30)).max(20).optional(),
      remove: z.array(z.string().min(1).max(30)).max(20).optional(),
    },
    run: async (ctx, a, q) => {
      if (!a.add?.length && !a.remove?.length) return { error: "Give tags to add or remove." }
      const [row] = await q(`SELECT id::text AS id, tags FROM contacts WHERE user_id=$1 AND id::text=$2`, [ctx.accountId, a.contact_id])
      if (!row) return { error: "Contact not found." }
      const tags = applyTagChange(row.tags, a.add, a.remove)
      await q(`UPDATE contacts SET tags=$3::jsonb, updated_at=now() WHERE user_id=$1 AND id::text=$2`, [ctx.accountId, a.contact_id, JSON.stringify(tags)])
      return { contact_id: row.id, tags }
    },
  },
  {
    name: "list_leads",
    title: "List leads",
    description: "Contacts the AI Sales Agent or a flow marked as leads, newest first, with status and score.",
    scope: "read",
    shape: {
      status: z.enum(LEAD_STATUSES).optional(),
      limit: z.number().int().min(1).max(200).optional(),
    },
    run: async (ctx, a, q) => {
      const rows = await tolerant(
        () =>
          q(
            `SELECT id::text AS id, name, email, phone, lead_status, lead_score, lead_media_id, lead_updated_at
               FROM contacts WHERE user_id=$1 AND lead_status IS NOT NULL AND ($2::text IS NULL OR lead_status=$2)
              ORDER BY lead_updated_at DESC NULLS LAST LIMIT $3`,
            [ctx.accountId, a.status ?? null, a.limit ?? 50],
          ),
        [] as any[],
      )
      return { leads: rows }
    },
  },
  {
    name: "list_recent_conversations",
    title: "Recent conversations",
    description: "Most recent DM conversations with the last message (shortened). Read-only: there is no tool to send messages.",
    scope: "read",
    shape: { limit: z.number().int().min(1).max(50).optional() },
    run: async (ctx, a, q) => {
      const rows = await q(
        `SELECT c.id::text AS id, c.recipient_username AS username, c.last_message_at,
                (SELECT m.content FROM messages m WHERE m.user_id=$1 AND m.conversation_id=c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message
           FROM conversations c WHERE c.user_id=$1
          ORDER BY c.last_message_at DESC NULLS LAST LIMIT $2`,
        [ctx.accountId, a.limit ?? 20],
      )
      return { conversations: rows.map((r: any) => ({ ...r, last_message: clip(r.last_message, 280) })) }
    },
  },
  {
    name: "get_analytics_summary",
    title: "Analytics summary",
    description: "Totals for a date range (UTC days, inclusive): comments matched, DMs sent/failed, new contacts, leads and link clicks.",
    scope: "read",
    shape: {
      from: z.string().regex(DATE_RE).describe("First day, YYYY-MM-DD."),
      to: z.string().regex(DATE_RE).describe("Last day, YYYY-MM-DD."),
    },
    run: async (ctx, a, q) => {
      const range = parseDateRange(a.from, a.to)
      if ("error" in range) return range
      const p = [ctx.accountId, range.from, range.to]
      const win = (col: string) => `${col} >= $2::date AND ${col} < $3::date + 1`
      const one = async (sql: string) => Number((await tolerant(() => q(sql, p), [{ n: 0 }]))[0]?.n || 0)
      const [commentsMatched, dmsSent, dmsFailed, newContacts, newLeads, linkClicks] = await Promise.all([
        one(`SELECT COUNT(*)::int AS n FROM automation_runs WHERE user_id=$1 AND event_type='comment' AND matched AND ${win("created_at")}`),
        one(`SELECT COUNT(*)::int AS n FROM automation_runs WHERE user_id=$1 AND action_status='sent' AND ${win("created_at")}`),
        one(`SELECT COUNT(*)::int AS n FROM automation_runs WHERE user_id=$1 AND action_status='failed' AND ${win("created_at")}`),
        one(`SELECT COUNT(*)::int AS n FROM contacts WHERE user_id=$1 AND ${win("created_at")}`),
        one(`SELECT COUNT(*)::int AS n FROM contacts WHERE user_id=$1 AND lead_status IS NOT NULL AND ${win("lead_updated_at")}`),
        one(`SELECT COUNT(c.id)::int AS n FROM link_clicks c JOIN links l ON l.id=c.link_id WHERE l.user_id=$1 AND c.is_bot=FALSE AND ${win("c.clicked_at")}`),
      ])
      return { from: range.from, to: range.to, commentsMatched, dmsSent, dmsFailed, newContacts, newLeads, linkClicks }
    },
  },
]

export const TOOL_NAMES = MCP_TOOLS.map((t) => t.name)

/** Validates scope and input, then runs one tool. Never throws for bad input; database errors are reported generically. */
export async function runTool(name: string, ctx: ToolCtx, rawArgs: unknown, q: QueryFn): Promise<ToolResult> {
  const def = MCP_TOOLS.find((t) => t.name === name)
  if (!def) return { ok: false, error: "Unknown tool." }
  if (!hasScope(ctx.scopes, def.scope)) return { ok: false, error: `This token does not have the ${def.scope} scope.` }
  const parsed = z.object(def.shape).safeParse(rawArgs ?? {})
  if (!parsed.success) {
    const first = parsed.error.issues[0]
    return { ok: false, error: `Invalid input${first?.path?.length ? ` for ${first.path.join(".")}` : ""}: ${first?.message ?? "check the arguments"}` }
  }
  try {
    const data = (await def.run(ctx, parsed.data, q)) as any
    if (data && typeof data === "object" && typeof data.error === "string") return { ok: false, error: data.error }
    return { ok: true, data }
  } catch (e) {
    console.error(`[mcp] tool ${name} failed:`, ((e as Error)?.message || "").slice(0, 200))
    return { ok: false, error: "Something went wrong while reading your account. Please try again." }
  }
}
