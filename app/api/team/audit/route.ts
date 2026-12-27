/**
 * GET /api/team/audit -> the last 100 audit events of the current workspace (role changes, invites, removals, API token
 * creation/revocation, automation on/off). Owner and admins only (permission audit.read).
 * Who calls this: components/team/AuditLogPanel.tsx on the Settings page.
 */
import { type NextRequest, NextResponse } from "next/server"
import { rawQuery } from "@/lib/supabase-server"
import { requireRole } from "@/lib/roles/require-role"
import { listAuditEvents } from "@/lib/roles/audit-events"

export async function GET(request: NextRequest) {
  const guard = await requireRole(request, "audit.read")
  if (!guard.ok) return guard.res
  if (!guard.userId) return NextResponse.json({ error: "Not authenticated" }, { status: 401 })
  try {
    return NextResponse.json({ events: await listAuditEvents(rawQuery, guard.userId, 100) })
  } catch (e) {
    const msg = (e as Error)?.message || ""
    console.error("[audit-log] GET", msg.slice(0, 200))
    return NextResponse.json({ error: /audit_events/.test(msg) ? "The activity log is not set up yet (run migration 61)." : "Could not load the activity log." }, { status: 500 })
  }
}
