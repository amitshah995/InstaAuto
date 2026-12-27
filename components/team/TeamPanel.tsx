"use client"

/**
 * Settings > Team access: teammates with roles, invite links with a role, the accounts you can work in, and (for owners
 * and admins) the activity log.
 *
 * Who uses it: app/dashboard/settings/page.tsx. Talks to /api/team (GET/POST/PATCH/DELETE) and /api/team/audit.
 * Roles come from lib/roles/matrix.ts; the server re-checks every change, this panel only hides what is not allowed.
 */
import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { Copy, Loader2, Trash2, Users, LogIn, History, LayoutGrid } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { switchWorkspace } from "@/components/team/switchWorkspace"
import { BRAND_NAME } from "@/lib/site"
import { canManageMember, type MemberRole } from "@/lib/roles/matrix"

interface TeamData {
  acting: boolean
  role: string | null
  permissions: string[]
  assignableRoles: MemberRole[]
  members: { id: string; username: string; role: string }[]
  invites: { code: string; url: string; expires_at: string; role?: string }[]
  workspaces: { id: string; username: string; role?: string }[]
}

export const ROLE_INFO: Record<string, { label: string; help: string }> = {
  owner: { label: "Owner", help: "Everything, including billing" },
  admin: { label: "Admin", help: "Everything except billing; manages editors, viewers and agents" },
  editor: { label: "Editor", help: "Automations, flows, contacts, links, AI agent and inbox" },
  viewer: { label: "Viewer", help: "Read-only dashboards and reports" },
  agent: { label: "Inbox agent", help: "Only the inbox: read and reply to conversations" },
}

function RoleBadge({ role }: { role?: string }) {
  const r = role || "admin"
  return <span className="rounded-full bg-brand-soft px-2 py-0.5 text-[10px] font-bold text-brand">{ROLE_INFO[r]?.label ?? r}</span>
}

function AuditLog() {
  const [events, setEvents] = useState<any[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    fetch("/api/team/audit")
      .then(async (r) => {
        const d = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(d.error || "Could not load the activity log")
        setEvents(d.events || [])
      })
      .catch((e) => setErr(e.message))
  }, [])
  const label: Record<string, string> = {
    "team.invite": "created an invite",
    "team.join": "joined the team",
    "team.role_change": "changed a role",
    "team.remove": "removed a teammate",
    "team.leave": "left the team",
    "token.create": "created an API token",
    "token.revoke": "revoked an API token",
    "automation.toggle": "switched an automation",
    "automation.create": "created an automation",
  }
  if (err) return <p className="text-xs text-warn">{err}</p>
  if (!events) return <Loader2 className="h-4 w-4 animate-spin" />
  if (events.length === 0) return <p className="text-xs text-muted-foreground">Nothing yet.</p>
  return (
    <ul className="max-h-64 space-y-1.5 overflow-y-auto pr-1 text-xs">
      {events.map((e) => {
        const m = e.meta || {}
        const detail =
          e.action === "team.role_change" ? ` @${m.username ?? e.target}: ${m.from} → ${m.to}` :
          e.action === "automation.toggle" ? ` “${m.name ?? e.target}” ${m.active ? "on" : "off"}${m.via === "mcp" ? " (via MCP)" : ""}` :
          e.action === "token.create" ? ` “${m.name ?? ""}” (${m.scopes ?? "read"})` :
          e.action === "team.invite" ? ` (${m.role ?? "editor"})` : ""
        return (
          <li key={e.id} className="flex flex-wrap gap-x-1.5 rounded-md border border-border px-2 py-1.5">
            <span className="font-semibold">@{e.actor_username ?? e.actor_id}</span>
            <span>{label[e.action] ?? e.action}{detail}</span>
            <span className="ml-auto text-muted-foreground">{new Date(e.created_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</span>
          </li>
        )
      })}
    </ul>
  )
}

export function TeamPanel() {
  const [data, setData] = useState<TeamData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [inviteRole, setInviteRole] = useState<MemberRole>("editor")
  const [showLog, setShowLog] = useState(false)

  const load = useCallback(async () => {
    const res = await fetch("/api/team")
    const d = await res.json().catch(() => ({}))
    if (!res.ok) return setError(d.error || "Could not load team")
    setError(null)
    setData(d)
  }, [])
  useEffect(() => {
    load()
  }, [load])

  const act = async (fn: () => Promise<Response>, ok?: string) => {
    setBusy(true)
    try {
      const res = await fn()
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d.error || "Failed")
      if (ok) toast.success(ok)
      await load()
      return d
    } catch (e: any) {
      toast.error(e?.message || "Failed")
    } finally {
      setBusy(false)
    }
  }

  if (error) return <Card><CardContent className="p-5 text-sm text-warn">{error}</CardContent></Card>
  if (!data) return <div className="flex h-24 items-center justify-center"><Loader2 className="h-5 w-5 animate-spin" /></div>

  const manage = data.permissions?.includes("team.manage")
  const canAudit = data.permissions?.includes("audit.read")
  const assignable = data.assignableRoles ?? []

  return (
    <Card className="border-border">
      <CardHeader><CardTitle className="flex items-center gap-2 text-base"><Users className="h-4 w-4" /> Team access</CardTitle></CardHeader>
      <CardContent className="space-y-5 text-sm">
        {data.acting && data.role && (
          <p className="rounded-lg bg-c-cream px-3 py-2 text-xs">
            Your role in this account: <b>{ROLE_INFO[data.role]?.label ?? data.role}</b> — {ROLE_INFO[data.role]?.help}.
          </p>
        )}

        {data.workspaces.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Accounts you can work in</p>
              <Link href="/dashboard/clients" className="inline-flex items-center gap-1 text-xs font-semibold text-brand hover:underline">
                <LayoutGrid className="h-3 w-3" /> Client list
              </Link>
            </div>
            {data.workspaces.map((w) => (
              <div key={w.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-2.5">
                <span className="flex items-center gap-2">@{w.username} <RoleBadge role={w.role} /></span>
                <div className="flex gap-1">
                  <Button size="sm" variant="outline" className="h-7" onClick={async () => { const e = await switchWorkspace(w.id); if (e) toast.error(e) }}>
                    <LogIn className="mr-1 h-3 w-3" /> Open
                  </Button>
                  <Button size="sm" variant="ghost" className="h-7 text-destructive" disabled={busy} onClick={() => act(() => fetch(`/api/team?leave=${w.id}`, { method: "DELETE" }), "Left team")}>
                    Leave
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}

        {!manage ? (
          <p className="text-xs text-muted-foreground">
            {data.acting ? "You are working inside another account. Only its owner or an admin can invite or remove people." : "You cannot manage this team."}
          </p>
        ) : (
          <div className="space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Teammates</p>
            {data.members.length === 0 && <p className="text-muted-foreground">No teammates yet.</p>}
            {data.members.map((m) => {
              const editable = canManageMember(data.role, m.role)
              return (
                <div key={m.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-2.5">
                  <span>@{m.username}</span>
                  <div className="flex items-center gap-1">
                    {editable ? (
                      <select
                        aria-label={`Role of @${m.username}`}
                        className="h-7 rounded-md border border-border bg-card px-2 text-xs"
                        value={m.role}
                        disabled={busy}
                        onChange={(e) =>
                          act(() => fetch("/api/team", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ memberId: m.id, role: e.target.value }) }), "Role updated")
                        }
                      >
                        {[...new Set([m.role, ...assignable])].map((r) => <option key={r} value={r}>{ROLE_INFO[r]?.label ?? r}</option>)}
                      </select>
                    ) : (
                      <RoleBadge role={m.role} />
                    )}
                    {editable && (
                      <Button size="icon" variant="ghost" className="h-7 w-7 text-destructive" disabled={busy} aria-label="Remove teammate" onClick={() => act(() => fetch(`/api/team?member=${m.id}`, { method: "DELETE" }), "Teammate removed")}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                </div>
              )
            })}
            {data.invites.map((i) => (
              <div key={i.code} className="flex items-center gap-2 rounded-lg border border-dashed border-border p-2.5">
                <RoleBadge role={i.role || "editor"} />
                <code className="flex-1 truncate text-[11px]">{i.url}</code>
                <Button size="icon" variant="outline" className="h-7 w-7" aria-label="Copy invite link" onClick={() => { navigator.clipboard.writeText(i.url); toast.success("Invite link copied") }}><Copy className="h-3.5 w-3.5" /></Button>
                <Button size="icon" variant="ghost" className="h-7 w-7 text-destructive" aria-label="Cancel invite" disabled={busy} onClick={() => act(() => fetch(`/api/team?invite=${i.code}`, { method: "DELETE" }))}><Trash2 className="h-3.5 w-3.5" /></Button>
              </div>
            ))}
            <div className="flex flex-wrap items-center gap-2">
              <select aria-label="Role for the invite" className="h-9 rounded-md border border-border bg-card px-2 text-sm" value={inviteRole} onChange={(e) => setInviteRole(e.target.value as MemberRole)}>
                {assignable.map((r) => <option key={r} value={r}>{ROLE_INFO[r].label}</option>)}
              </select>
              <Button disabled={busy || !assignable.includes(inviteRole)} onClick={() => act(() => fetch("/api/team", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ role: inviteRole }) }), "Invite link created")}>
                Create invite link
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">{ROLE_INFO[inviteRole]?.help}.</p>
            <p className="text-xs text-muted-foreground leading-relaxed">
              The teammate opens the link while logged in to {BRAND_NAME} with their own Instagram account, then works in this account from their dashboard
              with the role you chose. Links work once and expire in 7 days. Role changes and removals apply at once.
            </p>
          </div>
        )}

        {canAudit && (
          <div className="space-y-2 border-t border-border pt-4">
            <button className="flex items-center gap-1.5 text-xs font-semibold text-brand hover:underline" onClick={() => setShowLog((v) => !v)}>
              <History className="h-3.5 w-3.5" /> {showLog ? "Hide" : "Show"} activity log
            </button>
            {showLog && <AuditLog />}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
