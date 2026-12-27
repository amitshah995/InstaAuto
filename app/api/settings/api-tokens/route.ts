/**
 * Personal access tokens for the MCP server (Settings > API & MCP page, app/dashboard/settings/api/page.tsx).
 *
 *  GET    -> tokens of the current workspace (name, prefix, scopes, created, last used, revoked). Never the hash.
 *  POST   { name, scopes: ["read"] | ["read","write"] } -> { token, row }. The token is returned ONCE.
 *  DELETE ?id=<token id> -> revoke.
 * Roles (lib/roles/matrix.ts): agents (inbox only) cannot use tokens; viewers can create read-only tokens; owners and
 * admins see and revoke every token of the account, others only their own. Creation and revocation are audited.
 *
 * Who calls this: the API & MCP settings page only. A signed session is required (no legacy cookie, no PAT: a token
 * cannot mint more tokens). Tokens belong to the workspace being viewed (an agency teammate inside a client account
 * creates a token for that client) and record who created them.
 */
import { type NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { rawQuery } from "@/lib/supabase-server"
import { getTeamCtx } from "@/lib/team"
import { createApiToken, listApiTokens, revokeApiToken } from "@/lib/mcp/token-store"
import { requireRole } from "@/lib/roles/require-role"
import { can } from "@/lib/roles/matrix"
import { recordAuditEvent } from "@/lib/roles/audit-events"

const NOT_SETUP = { error: "API tokens are not set up yet (run migration 60)." }

function fail(tag: string, e: unknown) {
  const msg = (e as Error)?.message || ""
  console.error(`[api-tokens] ${tag}:`, msg.slice(0, 200))
  return NextResponse.json(/api_tokens/.test(msg) ? NOT_SETUP : { error: "Something went wrong. Please try again." }, { status: 500 })
}

export async function GET(request: NextRequest) {
  const ctx = getTeamCtx(request)
  if (!ctx) return NextResponse.json({ error: "Not authenticated" }, { status: 401 })
  const guard = await requireRole(request, "tokens.create")
  if (!guard.ok) return guard.res
  try {
    const all = await listApiTokens(rawQuery, ctx.accountId)
    const tokens = can(guard.role, "team.manage") ? all : all.filter((t) => t.created_by === ctx.selfId)
    return NextResponse.json({ tokens, selfId: ctx.selfId, canWrite: can(guard.role, "tokens.write_scope") })
  } catch (e) {
    return fail("GET", e)
  }
}

const Body = z.object({ name: z.string().max(60), scopes: z.array(z.enum(["read", "write"])).max(2).optional() })

export async function POST(request: NextRequest) {
  const ctx = getTeamCtx(request)
  if (!ctx) return NextResponse.json({ error: "Not authenticated" }, { status: 401 })
  const guard = await requireRole(request, "tokens.create")
  if (!guard.ok) return guard.res
  const parsed = Body.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 })
  if (parsed.data.scopes?.includes("write") && !can(guard.role, "tokens.write_scope")) {
    return NextResponse.json({ error: "Your role can only create read-only tokens." }, { status: 403 })
  }
  try {
    const r = await createApiToken(rawQuery, { accountId: ctx.accountId, createdBy: ctx.selfId, name: parsed.data.name, scopes: parsed.data.scopes })
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 })
    await recordAuditEvent(rawQuery, { accountId: ctx.accountId, actorId: ctx.selfId, action: "token.create", target: r.row.id, meta: { name: r.row.name, prefix: r.row.prefix, scopes: r.row.scopes.join(",") } })
    return NextResponse.json({ token: r.token, row: r.row }, { headers: { "Cache-Control": "no-store" } })
  } catch (e) {
    return fail("POST", e)
  }
}

export async function DELETE(request: NextRequest) {
  const ctx = getTeamCtx(request)
  if (!ctx) return NextResponse.json({ error: "Not authenticated" }, { status: 401 })
  const id = request.nextUrl.searchParams.get("id") || ""
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Missing token id" }, { status: 400 })
  const guard = await requireRole(request, "tokens.create")
  if (!guard.ok) return guard.res
  try {
    // Owners and admins can revoke any token of the account; everyone else only their own.
    const ok = await revokeApiToken(rawQuery, ctx.accountId, id, can(guard.role, "team.manage") ? undefined : ctx.selfId)
    if (!ok) return NextResponse.json({ error: "Token not found or already revoked." }, { status: 404 })
    await recordAuditEvent(rawQuery, { accountId: ctx.accountId, actorId: ctx.selfId, action: "token.revoke", target: id })
    return NextResponse.json({ ok: true })
  } catch (e) {
    return fail("DELETE", e)
  }
}
