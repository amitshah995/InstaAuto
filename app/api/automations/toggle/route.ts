/**
 * POST /api/automations/toggle { id, active } -> switches one automation on or off.
 *
 * Who calls this: components/dashboard/AutomationToggle.tsx (the switch on each rule card).
 * Why a separate route: switching a rule off is the most common change an agency makes for a client, it must be quick,
 * role-checked (automations.write: owner, admin, editor) and written to the audit log, without touching the full
 * PUT /api/automations editor path. Scoped by the session's account id.
 */
import { type NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { rawQuery } from "@/lib/supabase-server"
import { requireRole } from "@/lib/roles/require-role"
import { recordAuditEvent } from "@/lib/roles/audit-events"

const Body = z.object({ id: z.string().uuid(), active: z.boolean() })

export async function POST(request: NextRequest) {
  const guard = await requireRole(request, "automations.write")
  if (!guard.ok) return guard.res
  if (!guard.userId) return NextResponse.json({ error: "Not authenticated" }, { status: 401 })
  const parsed = Body.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 })
  try {
    const rows = await rawQuery(
      `UPDATE automations SET is_active=$3, updated_at=now() WHERE user_id=$1 AND id::text=$2 RETURNING id::text AS id, name, is_active`,
      [guard.userId, parsed.data.id, parsed.data.active],
    )
    if (!rows.length) return NextResponse.json({ error: "Automation not found" }, { status: 404 })
    await recordAuditEvent(rawQuery, { accountId: guard.userId, actorId: guard.selfId, action: "automation.toggle", target: rows[0].id, meta: { active: parsed.data.active, name: rows[0].name } })
    return NextResponse.json(rows[0])
  } catch (e) {
    console.error("[automations] toggle", ((e as Error)?.message || "").slice(0, 200))
    return NextResponse.json({ error: "Could not update the automation" }, { status: 500 })
  }
}
