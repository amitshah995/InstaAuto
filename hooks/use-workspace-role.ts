"use client"

/**
 * useWorkspaceRole: the signed-in person's role in the account they are viewing, for HIDING actions they cannot use.
 *
 * Who calls this: components/layout/top-navbar.tsx (nav entries), components/dashboard/AutomationList.tsx and
 * AutomationToggle.tsx, components/team/TeamPanel.tsx, the contacts, billing and API & MCP pages.
 * Why: agency teammates (admin/editor/viewer/agent) should not see buttons that the server would refuse. The SERVER is
 * the real gate (lib/roles/require-role.ts); this hook is cosmetic. One fetch of /api/team per page load, shared by
 * every caller. While loading, or if the request fails, it behaves like the owner (the common case) to avoid flicker;
 * the server still refuses anything not allowed.
 */
import { useEffect, useState } from "react"
import { can as canDo, type Permission, type Role } from "@/lib/roles/matrix"

interface TeamInfo {
  role: Role | null
  /** Number of other accounts this person can work in (agency client workspaces). */
  workspaces: number
  acting: boolean
}
let cache: Promise<TeamInfo> | null = null

function loadTeam(): Promise<TeamInfo> {
  if (!cache) {
    cache = fetch("/api/team")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => ({ role: (d?.role as Role) ?? null, workspaces: Array.isArray(d?.workspaces) ? d.workspaces.length : 0, acting: !!d?.acting }))
      .catch(() => ({ role: null, workspaces: 0, acting: false }))
  }
  return cache
}

export function useWorkspaceRole() {
  const [info, setInfo] = useState<TeamInfo | null>(null)
  useEffect(() => {
    let alive = true
    loadTeam().then((r) => {
      if (alive) setInfo(r)
    })
    return () => {
      alive = false
    }
  }, [])
  const role = info?.role ?? null
  const can = (perm: Permission) => (role ? canDo(role, perm) : true)
  return { role, loaded: !!info, can, workspaces: info?.workspaces ?? 0, acting: info?.acting ?? false }
}
