/**
 * Audit log for agency mode (table audit_events, migration 61).
 *
 * Who calls this:
 *  - app/api/team/route.ts: invites, role changes, removals.
 *  - app/api/settings/api-tokens/route.ts: token created / revoked.
 *  - app/api/automations/toggle/route.ts and app/api/mcp/route.ts: automation switched on/off (and created via MCP).
 *  - app/api/team/audit/route.ts: lists the log for owners/admins.
 * Why: when several people (an agency and its client) share one account, the owner must be able to see who changed
 * access and who switched an automation off. recordAuditEvent never throws: a missing table or a DB hiccup must not
 * break the action being logged. Never put secrets or tokens in `meta` (token events store the display prefix only).
 */
export type QueryFn = <T = any>(text: string, values?: any[]) => Promise<T[]>

export const AUDIT_ACTIONS = [
  "team.invite",
  "team.join",
  "team.role_change",
  "team.remove",
  "team.leave",
  "token.create",
  "token.revoke",
  "automation.toggle",
  "automation.create",
] as const
export type AuditAction = (typeof AUDIT_ACTIONS)[number]

export interface AuditEventInput {
  accountId: string | number
  actorId: string | number
  action: AuditAction
  target?: string | null
  meta?: Record<string, unknown>
}

/** Pure: trims meta to small scalar values so nothing large or nested (or a stray secret-looking key) is stored. */
export function cleanMeta(meta: Record<string, unknown> | undefined): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = {}
  if (!meta) return out
  for (const [k, v] of Object.entries(meta).slice(0, 12)) {
    if (/token$|secret|password|hash|key$/i.test(k) && k !== "prefix") continue
    if (v === null || typeof v === "number" || typeof v === "boolean") out[k.slice(0, 40)] = v
    else if (typeof v === "string") out[k.slice(0, 40)] = v.slice(0, 120)
  }
  return out
}

export async function recordAuditEvent(q: QueryFn, e: AuditEventInput): Promise<void> {
  try {
    await q(`INSERT INTO audit_events (account_id, actor_id, action, target, meta) VALUES ($1,$2,$3,$4,$5)`, [
      e.accountId,
      e.actorId,
      e.action,
      e.target ? String(e.target).slice(0, 120) : null,
      JSON.stringify(cleanMeta(e.meta)),
    ])
  } catch (err) {
    const msg = (err as Error)?.message || ""
    if (!/audit_events/.test(msg)) console.error("[audit] write failed:", msg.slice(0, 200))
  }
}

export async function listAuditEvents(q: QueryFn, accountId: string, limit = 100) {
  return q(
    `SELECT e.id::text AS id, e.action, e.target, e.meta, e.created_at, e.actor_id::text AS actor_id, u.username AS actor_username
       FROM audit_events e LEFT JOIN users u ON u.id = e.actor_id
      WHERE e.account_id=$1 ORDER BY e.created_at DESC LIMIT $2`,
    [accountId, Math.min(Math.max(limit, 1), 500)],
  )
}
