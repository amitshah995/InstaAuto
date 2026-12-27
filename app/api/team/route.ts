import { type NextRequest, NextResponse } from "next/server"
import { rawQuery } from "@/lib/supabase-server"
import { getSiteUrl } from "@/lib/site"
import { getTeamCtx, makeInviteCode } from "@/lib/team"
import { getEntitlement } from "@/lib/billing/usage"
import { z } from "zod"
import { currentRole, requireRole } from "@/lib/roles/require-role"
import { assignableRoles, canChangeRole, canManageMember, isMemberRole, permissionsOf } from "@/lib/roles/matrix"
import { recordAuditEvent } from "@/lib/roles/audit-events"

/** Members with their role; falls back to "admin" for every member before migration 61 adds the column. */
async function listMembers(accountId: string) {
  try {
    return await rawQuery(`SELECT u.id::text AS id, u.username, t.created_at, t.role FROM team_members t JOIN users u ON u.id=t.member_id WHERE t.owner_id=$1 ORDER BY t.created_at`, [accountId])
  } catch (e) {
    if (!/column .*role/i.test((e as Error)?.message || "")) throw e
    const rows = await rawQuery(`SELECT u.id::text AS id, u.username, t.created_at FROM team_members t JOIN users u ON u.id=t.member_id WHERE t.owner_id=$1 ORDER BY t.created_at`, [accountId])
    return rows.map((r: any) => ({ ...r, role: "admin" }))
  }
}

/** Workspaces the person belongs to, with their role in each (agency account switcher). */
async function listWorkspaces(selfId: string) {
  try {
    return await rawQuery(`SELECT u.id::text AS id, u.username, t.role FROM team_members t JOIN users u ON u.id=t.owner_id WHERE t.member_id=$1 ORDER BY u.username`, [selfId])
  } catch (e) {
    if (!/column .*role/i.test((e as Error)?.message || "")) throw e
    const rows = await rawQuery(`SELECT u.id::text AS id, u.username FROM team_members t JOIN users u ON u.id=t.owner_id WHERE t.member_id=$1 ORDER BY u.username`, [selfId])
    return rows.map((r: any) => ({ ...r, role: "admin" }))
  }
}

const NOT_SETUP = { error: "Team access is not set up yet (run migration 25)." }

export async function GET(request: NextRequest) {
  const ctx = getTeamCtx(request)
  if (!ctx) return NextResponse.json({ error: "Not authenticated" }, { status: 401 })
  try {
    const role = await currentRole(request)
    const manage = permissionsOf(role).includes("team.manage")
    const [members, invites, workspaces, [self]] = await Promise.all([
      manage ? listMembers(ctx.accountId) : Promise.resolve([]),
      manage
        ? rawQuery(`SELECT code, expires_at, role FROM team_invites WHERE owner_id=$1 AND used_by IS NULL AND expires_at > now() ORDER BY created_at DESC`, [ctx.accountId]).catch(() =>
            rawQuery(`SELECT code, expires_at FROM team_invites WHERE owner_id=$1 AND used_by IS NULL AND expires_at > now() ORDER BY created_at DESC`, [ctx.accountId]),
          )
        : Promise.resolve([]),
      listWorkspaces(ctx.selfId),
      rawQuery(`SELECT id::text AS id, username FROM users WHERE id=$1`, [ctx.selfId]),
    ])
    const [account] = await rawQuery(`SELECT id::text AS id, username FROM users WHERE id=$1`, [ctx.accountId])
    return NextResponse.json({
      acting: ctx.acting,
      role,
      permissions: permissionsOf(role),
      assignableRoles: assignableRoles(role),
      self,
      account,
      members,
      invites: (invites as any[]).map((i) => ({ ...i, url: `${getSiteUrl()}/team/join/${i.code}` })),
      workspaces,
    })
  } catch (e) {
    console.error("[team] GET", e)
    return NextResponse.json(NOT_SETUP, { status: 500 })
  }
}

/** Create an invite link (owner or admin). Body: { role?: "admin"|"editor"|"viewer"|"agent" } (default editor). */
export async function POST(request: NextRequest) {
  const ctx = getTeamCtx(request)
  if (!ctx) return NextResponse.json({ error: "Not authenticated" }, { status: 401 })
  const guard = await requireRole(request, "team.manage")
  if (!guard.ok) return guard.res
  const body = await request.json().catch(() => ({}))
  const inviteRole = body?.role === undefined ? "editor" : body.role
  if (!isMemberRole(inviteRole) || !(assignableRoles(guard.role) as string[]).includes(inviteRole)) {
    return NextResponse.json({ error: "You cannot invite someone with that role." }, { status: 403 })
  }
  try {
    const [{ n }] = await rawQuery<{ n: number }>(
      `SELECT (SELECT COUNT(*) FROM team_members WHERE owner_id=$1) + (SELECT COUNT(*) FROM team_invites WHERE owner_id=$1 AND used_by IS NULL AND expires_at > now()) AS n`,
      [ctx.accountId],
    )
    if (Number(n) >= 10) return NextResponse.json({ error: "You can have up to 10 teammates and open invites." }, { status: 400 })
    // Plan seats (owner counts as one). Only enforced when billing is switched on; during the beta the old cap applies.
    const ent = await getEntitlement(ctx.accountId)
    if (ent.enforce && Number(n) + 1 >= ent.plan.seats) {
      return NextResponse.json({ error: `Your ${ent.plan.name} plan includes ${ent.plan.seats} seat${ent.plan.seats === 1 ? "" : "s"}. Upgrade to invite more people.` }, { status: 402 })
    }
    const code = makeInviteCode()
    try {
      await rawQuery(`INSERT INTO team_invites (code, owner_id, role) VALUES ($1,$2,$3)`, [code, ctx.accountId, inviteRole])
    } catch (e) {
      if (!/column .*role/i.test((e as Error)?.message || "")) throw e
      // Before migration 61 an invite cannot carry a role; the member gets the column default when it is added.
      await rawQuery(`INSERT INTO team_invites (code, owner_id) VALUES ($1,$2)`, [code, ctx.accountId])
    }
    await recordAuditEvent(rawQuery, { accountId: ctx.accountId, actorId: ctx.selfId, action: "team.invite", meta: { role: inviteRole } })
    return NextResponse.json({ code, url: `${getSiteUrl()}/team/join/${code}` })
  } catch (e) {
    console.error("[team] POST", e)
    return NextResponse.json(NOT_SETUP, { status: 500 })
  }
}

/** Remove a teammate or cancel an invite (owner only). A member can also leave a workspace with ?leave=<ownerId>. */
export async function DELETE(request: NextRequest) {
  const ctx = getTeamCtx(request)
  if (!ctx) return NextResponse.json({ error: "Not authenticated" }, { status: 401 })
  const q = request.nextUrl.searchParams
  try {
    const leave = q.get("leave")
    if (leave) {
      const left = await rawQuery(`DELETE FROM team_members WHERE owner_id=$1 AND member_id=$2 RETURNING member_id`, [leave, ctx.selfId])
      if (left.length) await recordAuditEvent(rawQuery, { accountId: leave, actorId: ctx.selfId, action: "team.leave", target: ctx.selfId })
      return NextResponse.json({ ok: true })
    }
    const guard = await requireRole(request, "team.manage")
    if (!guard.ok) return guard.res
    const member = q.get("member")
    const invite = q.get("invite")
    if (member) {
      const [m] = await listMembers(ctx.accountId).then((rows: any[]) => rows.filter((r) => r.id === String(member)))
      if (!m) return NextResponse.json({ error: "Teammate not found" }, { status: 404 })
      if (!canManageMember(guard.role, m.role)) return NextResponse.json({ error: "Only the owner can remove an admin." }, { status: 403 })
      await rawQuery(`DELETE FROM team_members WHERE owner_id=$1 AND member_id=$2`, [ctx.accountId, member])
      await recordAuditEvent(rawQuery, { accountId: ctx.accountId, actorId: ctx.selfId, action: "team.remove", target: String(member), meta: { role: m.role, username: m.username } })
    } else if (invite) await rawQuery(`DELETE FROM team_invites WHERE owner_id=$1 AND code=$2`, [ctx.accountId, invite])
    else return NextResponse.json({ error: "Nothing to remove" }, { status: 400 })
    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error("[team] DELETE", e)
    return NextResponse.json(NOT_SETUP, { status: 500 })
  }
}

const RoleBody = z.object({ memberId: z.string().regex(/^\d{1,25}$/), role: z.enum(["admin", "editor", "viewer", "agent"]) })

/** Change a teammate's role (owner: any member role; admin: editor/viewer/agent, never another admin). Audited. */
export async function PATCH(request: NextRequest) {
  const ctx = getTeamCtx(request)
  if (!ctx) return NextResponse.json({ error: "Not authenticated" }, { status: 401 })
  const guard = await requireRole(request, "team.manage")
  if (!guard.ok) return guard.res
  const parsed = RoleBody.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 })
  const { memberId, role } = parsed.data
  try {
    const [m] = (await listMembers(ctx.accountId)).filter((r: any) => r.id === memberId)
    if (!m) return NextResponse.json({ error: "Teammate not found" }, { status: 404 })
    if (!canChangeRole(guard.role, m.role, role)) return NextResponse.json({ error: "You cannot give that role to this teammate." }, { status: 403 })
    if (m.role === role) return NextResponse.json({ ok: true })
    await rawQuery(`UPDATE team_members SET role=$3 WHERE owner_id=$1 AND member_id=$2`, [ctx.accountId, memberId, role])
    await recordAuditEvent(rawQuery, { accountId: ctx.accountId, actorId: ctx.selfId, action: "team.role_change", target: memberId, meta: { from: m.role, to: role, username: m.username } })
    return NextResponse.json({ ok: true })
  } catch (e) {
    const msg = (e as Error)?.message || ""
    console.error("[team] PATCH", msg.slice(0, 200))
    return NextResponse.json({ error: /column .*role/i.test(msg) ? "Roles are not set up yet (run migration 61)." : NOT_SETUP.error }, { status: 500 })
  }
}
