"use client"

/**
 * On/off switch for one automation.
 *
 * Who uses it: components/dashboard/AutomationList.tsx (each rule card). Calls POST /api/automations/toggle, which checks
 * the agency role (automations.write) and writes the audit log. Hidden for roles that cannot change automations; they see
 * a read-only "On"/"Off" label instead.
 */
import { useState } from "react"
import { toast } from "sonner"
import { Switch } from "@/components/ui/switch"
import { useWorkspaceRole } from "@/hooks/use-workspace-role"

export function AutomationToggle({ id, active, onChanged }: { id: string; active: boolean; onChanged?: (active: boolean) => void }) {
  const [on, setOn] = useState(active)
  const [busy, setBusy] = useState(false)
  const { can } = useWorkspaceRole()

  if (!can("automations.write")) {
    return <span className={`text-[11px] font-semibold ${on ? "text-brand" : "text-muted-foreground"}`}>{on ? "On" : "Off"}</span>
  }

  const change = async (next: boolean) => {
    setBusy(true)
    setOn(next)
    try {
      const res = await fetch("/api/automations/toggle", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, active: next }) })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d.error || "Could not update")
      toast.success(next ? "Automation switched on" : "Automation switched off")
      onChanged?.(next)
    } catch (e: any) {
      setOn(!next)
      toast.error(e?.message || "Could not update")
    } finally {
      setBusy(false)
    }
  }

  return (
    <label className="flex items-center gap-1.5 text-[11px] font-semibold text-muted-foreground" title={on ? "Switch off" : "Switch on"}>
      <Switch checked={on} disabled={busy} onCheckedChange={change} aria-label={on ? "Switch automation off" : "Switch automation on"} />
      <span className="hidden sm:inline">{on ? "On" : "Off"}</span>
    </label>
  )
}
