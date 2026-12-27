/**
 * Agency mode: the role matrix. Pure (no imports) so the server guard, the UI and the tests share one truth.
 *
 * Who calls this:
 *  - lib/roles/require-role.ts (server: every mutating API route goes through requireRole -> can()).
 *  - hooks/use-workspace-role.ts (client: hides buttons a role cannot use; the server still enforces).
 *  - lib/mcp/token-store.ts / app/api/mcp/route.ts (a token never does more than its creator's role allows).
 *  - app/api/team/route.ts (who may invite, remove and change roles).
 *  - tests/roles-matrix.test.ts.
 *
 * Roles (owner is the account itself; the others are rows in team_members.role, migration 61):
 *  owner  - everything, including billing.
 *  admin  - everything except billing; manages editors, viewers and agents (not other admins).
 *  editor - builds automations, flows, links, contacts, AI agent; replies in the inbox. No settings, no team.
 *  viewer - read-only dashboards and reports.
 *  agent  - inbox only (read and reply to conversations).
 */

export const ROLES = ["owner", "admin", "editor", "viewer", "agent"] as const
export type Role = (typeof ROLES)[number]
/** Roles that can be given to a teammate (owner is never assignable). */
export const MEMBER_ROLES = ["admin", "editor", "viewer", "agent"] as const
export type MemberRole = (typeof MEMBER_ROLES)[number]

export const PERMISSIONS = [
  "dashboard.read", // automations, contacts, analytics, reports, AI agent pages
  "inbox.read",
  "inbox.reply",
  "automations.write", // automations, flows, ice breakers, versions
  "contacts.write",
  "contacts.export",
  "broadcasts.send",
  "content.write", // links, shop, scheduler, uploads
  "ai_agent.write",
  "settings.manage", // webhooks, AI auto-reply, report sharing, activity reset
  "team.manage",
  "tokens.create",
  "tokens.write_scope", // may create/use a token with the write scope
  "audit.read",
  "billing.manage",
] as const
export type Permission = (typeof PERMISSIONS)[number]

const ALL = new Set<Permission>(PERMISSIONS)
const MATRIX: Record<Role, ReadonlySet<Permission>> = {
  owner: ALL,
  admin: new Set(PERMISSIONS.filter((p) => p !== "billing.manage")),
  editor: new Set<Permission>([
    "dashboard.read", "inbox.read", "inbox.reply", "automations.write", "contacts.write", "contacts.export",
    "broadcasts.send", "content.write", "ai_agent.write", "tokens.create", "tokens.write_scope",
  ]),
  viewer: new Set<Permission>(["dashboard.read", "inbox.read", "tokens.create"]),
  agent: new Set<Permission>(["inbox.read", "inbox.reply"]),
}

export function isRole(x: unknown): x is Role {
  return typeof x === "string" && (ROLES as readonly string[]).includes(x)
}
export function isMemberRole(x: unknown): x is MemberRole {
  return typeof x === "string" && (MEMBER_ROLES as readonly string[]).includes(x)
}

/** Unknown/garbage roles get nothing. */
export function can(role: string | null | undefined, perm: Permission): boolean {
  return isRole(role) ? MATRIX[role].has(perm) : false
}

/** Everything a role may do (for the UI). */
export function permissionsOf(role: string | null | undefined): Permission[] {
  return isRole(role) ? PERMISSIONS.filter((p) => MATRIX[role].has(p)) : []
}

/** Roles `actor` may hand out (invite with, or change someone to). */
export function assignableRoles(actor: string | null | undefined): MemberRole[] {
  if (actor === "owner") return [...MEMBER_ROLES]
  if (actor === "admin") return ["editor", "viewer", "agent"]
  return []
}

/** May `actor` remove or re-role a teammate whose current role is `target`? Admins cannot touch other admins. */
export function canManageMember(actor: string | null | undefined, target: string | null | undefined): boolean {
  if (!can(actor, "team.manage")) return false
  if (actor === "owner") return isMemberRole(target)
  return isMemberRole(target) && target !== "admin"
}

/** May `actor` change a teammate from `from` to `to`? */
export function canChangeRole(actor: string | null | undefined, from: string | null | undefined, to: string | null | undefined): boolean {
  return canManageMember(actor, from) && (assignableRoles(actor) as string[]).includes(String(to))
}

/**
 * Scopes a token really has: the token's own scopes cut down to what its creator's role allows.
 * agent -> none (inbox only, no API); viewer -> read; editor/admin/owner -> as granted.
 */
export function effectiveTokenScopes(role: string | null | undefined, scopes: readonly string[]): ("read" | "write")[] {
  if (!can(role, "tokens.create") || !can(role, "dashboard.read")) return []
  const out: ("read" | "write")[] = []
  if (scopes.includes("read") || scopes.includes("write")) out.push("read")
  if (scopes.includes("write") && can(role, "tokens.write_scope")) out.push("write")
  return out
}

/** Migration rule, mirrored here for tests: a pre-roles team member becomes admin (the owner is never in team_members). */
export function defaultRoleForExistingMember(stored: string | null | undefined): MemberRole {
  return isMemberRole(stored) ? stored : "admin"
}
