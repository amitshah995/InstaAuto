"use client"

/**
 * Settings > API & MCP.
 *
 * Who uses it: account owners and teammates who want Claude, ChatGPT or another MCP client to read (and optionally
 * change) this Celra account. Linked from the Settings page header.
 * What it does: creates personal access tokens (shown once), lists them with prefix, scopes and last use, revokes them,
 * and shows copy-paste setup for the remote MCP server at /api/mcp. Talks to app/api/settings/api-tokens/route.ts.
 */
import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { ArrowLeft, Check, Copy, KeyRound, Loader2, ShieldAlert, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { BRAND_NAME } from "@/lib/site"

interface TokenRow {
  id: string
  name: string
  prefix: string
  scopes: string[]
  created_by: string
  created_by_username?: string | null
  created_at: string
  last_used_at: string | null
  revoked_at: string | null
}

const fmt = (d: string | null) => (d ? new Date(d).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "Never")

function CopyBlock({ label, text }: { label: string; text: string }) {
  const [done, setDone] = useState(false)
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold text-muted-foreground">{label}</p>
        <Button
          size="sm"
          variant="outline"
          className="h-7"
          onClick={() => {
            navigator.clipboard.writeText(text)
            setDone(true)
            setTimeout(() => setDone(false), 1500)
          }}
        >
          {done ? <Check className="mr-1 h-3 w-3" /> : <Copy className="mr-1 h-3 w-3" />} Copy
        </Button>
      </div>
      <pre className="overflow-x-auto rounded-lg border border-border bg-c-cream p-3 text-[11px] leading-relaxed text-foreground">{text}</pre>
    </div>
  )
}

export default function ApiSettingsPage() {
  const [tokens, setTokens] = useState<TokenRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [name, setName] = useState("")
  const [write, setWrite] = useState(false)
  const [busy, setBusy] = useState(false)
  const [fresh, setFresh] = useState<string | null>(null)
  const [origin, setOrigin] = useState("")
  // From the server: false for viewers (agency roles), who can only make read-only tokens.
  const [canWriteScope, setCanWriteScope] = useState(true)

  useEffect(() => setOrigin(window.location.origin), [])

  const load = useCallback(async () => {
    const res = await fetch("/api/settings/api-tokens")
    const d = await res.json().catch(() => ({}))
    if (!res.ok) return setError(d.error || "Could not load tokens")
    setError(null)
    setTokens(d.tokens || [])
    setCanWriteScope(d.canWrite !== false)
  }, [])
  useEffect(() => {
    load()
  }, [load])

  const create = async () => {
    setBusy(true)
    try {
      const res = await fetch("/api/settings/api-tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, scopes: write ? ["read", "write"] : ["read"] }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d.error || "Could not create the token")
      setFresh(d.token)
      setName("")
      await load()
    } catch (e: any) {
      toast.error(e?.message || "Could not create the token")
    } finally {
      setBusy(false)
    }
  }

  const revoke = async (id: string) => {
    if (!confirm("Revoke this token? Any assistant using it stops working straight away.")) return
    const res = await fetch(`/api/settings/api-tokens?id=${id}`, { method: "DELETE" })
    const d = await res.json().catch(() => ({}))
    if (!res.ok) return toast.error(d.error || "Could not revoke")
    toast.success("Token revoked")
    load()
  }

  const url = `${origin || "https://your-celra-domain"}/api/mcp`
  const tokenHint = fresh || "celra_pat_..."
  const claudeCode = `claude mcp add --transport http celra ${url} \\\n  --header "Authorization: Bearer ${tokenHint}"`
  const desktopJson = JSON.stringify(
    { mcpServers: { celra: { command: "npx", args: ["-y", "mcp-remote", url, "--header", "Authorization:${CELRA_TOKEN}"], env: { CELRA_TOKEN: `Bearer ${tokenHint}` } } } },
    null,
    2,
  )
  const genericJson = JSON.stringify({ mcpServers: { celra: { type: "http", url, headers: { Authorization: `Bearer ${tokenHint}` } } } }, null, 2)

  return (
    <div className="mx-auto max-w-4xl space-y-6 p-4 sm:p-6">
      <div className="space-y-2">
        <Link href="/dashboard/settings" className="inline-flex items-center gap-1 text-xs font-semibold text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-3.5 w-3.5" /> Settings
        </Link>
        <h1 className="font-display text-2xl font-bold sm:text-3xl">API & MCP</h1>
        <p className="max-w-2xl text-sm text-muted-foreground">
          Connect Claude, ChatGPT or any MCP client to your {BRAND_NAME} account. Ask things like “which Reel brought the most leads this week?” or
          “turn off the price automation”. Assistants can read your data and, with write access, switch automations, create comment automations and tag
          contacts. They can never send a DM or see your Instagram login.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base"><KeyRound className="h-4 w-4 text-brand" /> Create an access token</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
            <div className="space-y-1.5">
              <Label htmlFor="tok-name">Name</Label>
              <Input id="tok-name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="e.g. Claude on my laptop" />
            </div>
            <Button onClick={create} disabled={busy || !name.trim()}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Create token"}</Button>
          </div>
          <fieldset className="space-y-2 text-sm">
            <legend className="mb-1 text-xs font-semibold text-muted-foreground">Access</legend>
            <label className="flex items-start gap-2">
              <input type="radio" name="scope" checked={!write} onChange={() => setWrite(false)} className="mt-1 h-4 w-4 accent-primary" />
              <span><b>Read only</b> — automations, contacts, leads, conversations and analytics.</span>
            </label>
            {canWriteScope && <label className="flex items-start gap-2">
              <input type="radio" name="scope" checked={write} onChange={() => setWrite(true)} className="mt-1 h-4 w-4 accent-primary" />
              <span><b>Read and write</b> — also turn automations on or off, create comment automations (they start switched off) and tag contacts.</span>
            </label>}
          </fieldset>

          {fresh && (
            <div className="space-y-2 rounded-xl border border-primary bg-c-cream p-4">
              <p className="flex items-center gap-2 text-sm font-semibold"><ShieldAlert className="h-4 w-4 text-warn" /> Copy this token now. You will not see it again.</p>
              <CopyBlock label="Your token" text={fresh} />
              <Button size="sm" variant="ghost" onClick={() => setFresh(null)}>I have saved it</Button>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Your tokens</CardTitle></CardHeader>
        <CardContent>
          {error ? (
            <p className="text-sm text-warn">{error}</p>
          ) : !tokens ? (
            <div className="flex h-16 items-center justify-center"><Loader2 className="h-5 w-5 animate-spin" /></div>
          ) : tokens.length === 0 ? (
            <p className="text-sm text-muted-foreground">No tokens yet.</p>
          ) : (
            <ul className="divide-y divide-border">
              {tokens.map((t) => (
                <li key={t.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 space-y-0.5">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                      {t.name}
                      <code className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-normal">{t.prefix}…</code>
                      {t.scopes.includes("write") ? (
                        <span className="rounded-full bg-primary px-2 py-0.5 text-[10px] font-bold text-primary-foreground">read + write</span>
                      ) : (
                        <span className="rounded-full bg-brand-soft px-2 py-0.5 text-[10px] font-bold text-brand">read</span>
                      )}
                      {t.revoked_at && <span className="rounded-full border border-border px-2 py-0.5 text-[10px] font-bold text-muted-foreground">revoked</span>}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Created {fmt(t.created_at)}{t.created_by_username ? ` by @${t.created_by_username}` : ""} · Last used {fmt(t.last_used_at)}
                    </p>
                  </div>
                  {!t.revoked_at && (
                    <Button size="sm" variant="outline" className="self-start text-destructive sm:self-auto" onClick={() => revoke(t.id)}>
                      <Trash2 className="mr-1 h-3.5 w-3.5" /> Revoke
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Connect an assistant</CardTitle></CardHeader>
        <CardContent className="space-y-5 text-sm">
          <CopyBlock label="MCP server URL (Streamable HTTP)" text={url} />
          <p className="text-muted-foreground">
            Every request must send your token as <code className="rounded bg-muted px-1">Authorization: Bearer &lt;token&gt;</code>. Each token can make 60 requests a minute.
          </p>
          <CopyBlock label="Claude Code (terminal)" text={claudeCode} />
          <CopyBlock label="Claude Desktop (claude_desktop_config.json, uses the mcp-remote bridge, needs Node.js)" text={desktopJson} />
          <CopyBlock label="Any MCP client that supports remote HTTP servers with headers" text={genericJson} />
          <p className="text-xs leading-relaxed text-muted-foreground">
            Connectors added in a web chat app by URL only usually expect a sign-in screen (OAuth), which {BRAND_NAME} does not offer yet. If your app has no
            place to add a header, use the desktop or terminal setup above. Keep tokens private: anyone with a token can read this account. See the full
            guide in docs/MCP.md.
          </p>
        </CardContent>
      </Card>
    </div>
  )
}
