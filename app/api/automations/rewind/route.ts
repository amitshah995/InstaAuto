/**
 * Rewind API (Growth A, feature 3).
 *   GET  /api/automations/rewind?automationId=..                 -> latest run status ("Rewind: 42 sent, 3 skipped")
 *   POST /api/automations/rewind { automationId, includePublicReply? } -> start a run (one running run per automation)
 *   POST /api/automations/rewind { action: "cancel", runId }          -> cancel; unsent jobs are dropped
 * Who calls this: components/dashboard/RewindPanel.tsx (rule list) and components/dashboard/CreateRuleForm.tsx (the
 * "Also send to people who already commented" option right after creating a rule).
 * Why: see lib/rewind/*. Ownership is enforced with authorizeUser; every query is scoped to that user.
 */
import { type NextRequest, NextResponse } from "next/server"
import { authorizeUser } from "@/lib/auth"
import { cancelRewind, getRewindStatus, startRewind } from "@/lib/rewind/runner"
import { rewindLabel } from "@/lib/rewind/plan"
import { requireRole } from "@/lib/roles/require-role"

export const maxDuration = 30

export async function GET(request: NextRequest) {
  const auth = authorizeUser(request, request.nextUrl.searchParams.get("userId"))
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status })
  const automationId = request.nextUrl.searchParams.get("automationId")
  if (!automationId) return NextResponse.json({ error: "Missing automationId" }, { status: 400 })
  const s = await getRewindStatus(Number(auth.userId), automationId)
  return NextResponse.json(s ? { ...s, label: rewindLabel(s) } : { runId: null })
}

export async function POST(request: NextRequest) {
  const role = await requireRole(request, "automations.write") // agency roles (lib/roles/matrix.ts)
  if (!role.ok) return role.res
  const body = await request.json().catch(() => ({}))
  const auth = authorizeUser(request, body?.userId)
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status })
  const userId = Number(auth.userId)
  if (body?.action === "cancel") {
    const runId = Number(body?.runId)
    if (!Number.isInteger(runId) || runId <= 0) return NextResponse.json({ error: "Missing runId" }, { status: 400 })
    const ok = await cancelRewind(userId, runId)
    return ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Nothing to cancel" }, { status: 404 })
  }
  const automationId = typeof body?.automationId === "string" ? body.automationId : ""
  if (!automationId) return NextResponse.json({ error: "Missing automationId" }, { status: 400 })
  const r = await startRewind(userId, automationId, { includePublicReply: body?.includePublicReply === true })
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status })
  const s = await getRewindStatus(userId, automationId)
  return NextResponse.json({ ok: true, runId: r.runId, ...(s ? { ...s, label: rewindLabel(s) } : {}) })
}
