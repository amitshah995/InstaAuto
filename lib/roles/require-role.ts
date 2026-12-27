/**
 * requireRole: the ONE server-side role check for agency mode.
 *
 * Who calls this: every mutating API route (automations, flows/versions, ice breakers, contacts, broadcasts, links,
 * shop, scheduler, uploads, AI agent, webhooks/settings, reports sharing, inbox replies, billing, team, API tokens).
 * Usage, right after the route's existing auth check:
 *     const role = await requireRole(request, "automations.write")
 *     if (!role.ok) return role.res
 * Why it is separate from authorizeUser: authorizeUser answers "which account", this answers "may this person do
 * this here". It re-reads the teammate's role from the database on every call, so a downgrade or removal applies
 * immediately (not only when the 2-hour acting session expires).
 * Behaviour:
 *  - Signed session for the account itself (no `mb`): role owner.
 *  - Signed session of a teammate acting inside an account (`mb` set): role from team_members; removed -> 403.
 *  - No signed session: falls back to authorizeUser (legacy Android/unsigned behaviour stays exactly as it was, as the
 *    account itself; a teammate never has an unsigned session).
 *  - A claimed userId (query/body) that differs from the signed account is a 403, like authorizeUser.
 *  - If the role lookup fails, access is refused (fail closed).
 */
import { NextResponse, type NextRequest } from "next/server"
import { authorizeUser, getVerifiedSessionPayload } from "@/lib/auth"
import { rawQuery } from "@/lib/supabase-server"
import { can, type Permission, type Role } from "./matrix.ts"
import { memberRoleOf } from "./member-role.ts"

export type RoleOk = { ok: true; userId: string; selfId: string; role: Role; acting: boolean }
export type RoleFail = { ok: false; status: 401 | 403 | 503; error: string; res: NextResponse }

const fail = (status: 401 | 403 | 503, error: string): RoleFail => ({ ok: false, status, error, res: NextResponse.json({ error }, { status }) })

const ROLE_LABEL: Record<string, string> = { admin: "Admin", editor: "Editor", viewer: "Viewer", agent: "Inbox agent" }

/** Pure decision, exported for tests: given who is calling and their role, may they use `perm`? */
export function decideAccess(input: { role: string | null; perm: Permission }): { ok: true } | { ok: false; status: 403; error: string } {
  if (!input.role) return { ok: false, status: 403, error: "You are no longer on this team. Switch back to your own account." }
  if (!can(input.role, input.perm)) {
    return { ok: false, status: 403, error: `Your role (${ROLE_LABEL[input.role] ?? input.role}) cannot do this. Ask the account owner or an admin.` }
  }
  return { ok: true }
}

export async function requireRole(request: NextRequest, perm: Permission, claimedUserId?: string | null): Promise<RoleOk | RoleFail> {
  const payload = getVerifiedSessionPayload(request)
  if (!payload) {
    const auth = authorizeUser(request, claimedUserId ?? null)
    if (!auth.ok) {
      // Routes that already let a legacy client through (no identity at all) keep doing so: their own check decided.
      if (auth.status === 401 && !claimedUserId) return { ok: true, userId: "", selfId: "", role: "owner", acting: false }
      return fail(auth.status, auth.error)
    }
    return { ok: true, userId: auth.userId, selfId: auth.userId, role: "owner", acting: false }
  }
  if (claimedUserId && String(claimedUserId) !== payload.uid) return fail(403, "Forbidden")

  const acting = !!payload.mb && payload.mb !== payload.uid
  let role: string | null = "owner"
  if (acting) {
    try {
      role = await memberRoleOf(rawQuery, payload.uid, payload.mb!)
    } catch (e) {
      console.error("[roles] lookup failed:", ((e as Error)?.message || "").slice(0, 200))
      return fail(503, "Could not check your access. Please try again.")
    }
  }
  const d = decideAccess({ role, perm })
  if (!d.ok) return fail(d.status, d.error)
  return { ok: true, userId: payload.uid, selfId: acting ? payload.mb! : payload.uid, role: role as Role, acting }
}

/** Role of the caller in the workspace they are viewing (for GET /api/team and the UI). Null when not signed in / removed. */
export async function currentRole(request: NextRequest): Promise<Role | null> {
  const payload = getVerifiedSessionPayload(request)
  if (!payload) return null
  if (!payload.mb || payload.mb === payload.uid) return "owner"
  try {
    return ((await memberRoleOf(rawQuery, payload.uid, payload.mb)) as Role | null) ?? null
  } catch {
    return null
  }
}
