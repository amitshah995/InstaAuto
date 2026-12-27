"use client"

/**
 * Settings > "Products & payments": the owner connects their OWN Razorpay account (Key Id + Key Secret + webhook secret)
 * and defines the products a "Payment link" DM block (rules, sequences, flows, AI agent) can sell.
 * Who renders it: app/dashboard/settings/page.tsx. Talks to /api/payments/settings, /api/payments/products, /api/payments/links.
 * The secrets are typed here once and sent to the server; they are never loaded back into the page.
 */
import { useState } from "react"
import { Check, Copy, CreditCard, Loader2, Pencil, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { ErrorNote, HEADING, apiJson, card, field, ghostBtn, primaryBtn, useApi } from "@/components/ai-agent/shared"

interface Product { key: string; name: string; amountPaise: number; description: string; active: boolean }
const inr = (p: number) => `₹${(p / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`
const emptyDraft = { key: "", name: "", amountInr: "", description: "", active: true }

export function ProductsPaymentsPanel() {
  const settings = useApi<any>("/api/payments/settings")
  const products = useApi<{ products: Product[] }>("/api/payments/products")
  const links = useApi<{ links: any[] }>("/api/payments/links")
  const [keyId, setKeyId] = useState("")
  const [keySecret, setKeySecret] = useState("")
  const [webhookSecret, setWebhookSecret] = useState("")
  const [draft, setDraft] = useState(emptyDraft)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const s = settings.data

  const saveKeys = async () => {
    setBusy("keys"); setError(null)
    const r = await apiJson("/api/payments/settings", { method: "PUT", body: JSON.stringify({ keyId, keySecret, webhookSecret }) })
    setBusy(null)
    if (!r.ok) return setError(r.error || "Could not save")
    setKeyId(""); setKeySecret(""); setWebhookSecret("") // secrets never stay in the page
    toast.success("Razorpay connected"); settings.reload()
  }
  const removeKeys = async () => {
    if (!confirm("Remove your Razorpay keys? Payment link blocks will stop sending until you add them again.")) return
    const r = await apiJson("/api/payments/settings", { method: "DELETE" })
    if (!r.ok) return setError(r.error || "Could not remove")
    toast.success("Keys removed"); settings.reload()
  }
  const saveProduct = async () => {
    setBusy("product"); setError(null)
    const r = await apiJson("/api/payments/products", { method: draft.key ? "PUT" : "POST", body: JSON.stringify({ ...draft, amountInr: draft.amountInr }) })
    setBusy(null)
    if (!r.ok) return setError(r.error || "Could not save")
    toast.success(draft.key ? "Product updated" : "Product added"); setDraft(emptyDraft); products.reload(); settings.reload()
  }
  const deleteProduct = async (p: Product) => {
    if (!confirm(`Delete "${p.name}"? Blocks that use it will stop sending it.`)) return
    const r = await apiJson(`/api/payments/products?key=${encodeURIComponent(p.key)}`, { method: "DELETE" })
    if (!r.ok) return setError(r.error || "Could not delete")
    products.reload(); settings.reload()
  }
  const copy = async () => {
    try { await navigator.clipboard.writeText(s?.webhookUrl || ""); setCopied(true); setTimeout(() => setCopied(false), 1500) } catch { /* clipboard blocked */ }
  }

  return (
    <section className={`${card} space-y-4`} aria-labelledby="products-payments-heading">
      <div className="flex items-center gap-2">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand text-brand-foreground"><CreditCard className="h-4 w-4" /></span>
        <h2 id="products-payments-heading" className={`${HEADING} text-lg font-semibold text-foreground`}>Products &amp; payments</h2>
      </div>
      <p className="text-sm text-muted-foreground">Send a payment button in DMs. People pay on Razorpay&apos;s secure page and the money goes straight to your own Razorpay account. Celra never sees card or UPI details.</p>
      {settings.loading && !s && <p className="text-sm text-muted-foreground"><Loader2 className="mr-1 inline h-4 w-4 animate-spin" />Loading...</p>}
      <ErrorNote message={settings.error || products.error || error} />
      {s && !s.enabled && <p role="status" className="rounded-lg border border-border bg-[#FFF6F1] px-3 py-2 text-sm text-foreground">Payment links are switched off on this server. You can prepare products now; ask the Celra admin to switch payment links on.</p>}

      {s && (
        <div className="space-y-3 rounded-xl border border-border p-3">
          <p className="text-sm font-semibold text-foreground">1. Connect Razorpay {s.keysSet && <span className="ml-1 rounded-full bg-accent px-2 py-0.5 text-xs text-accent-foreground">Connected {s.keyIdMasked}</span>}</p>
          {!s.encryptionReady && <p className="text-xs text-destructive">Secure key storage is not configured on this server yet, so keys cannot be saved.</p>}
          <p className="text-xs text-muted-foreground">Razorpay Dashboard &gt; Account &amp; Settings &gt; API keys. {s.keysSet ? "Leave the fields empty to keep the saved keys." : ""}</p>
          <div className="grid gap-2 md:grid-cols-2">
            <input className={field} value={keyId} onChange={(e) => setKeyId(e.target.value)} placeholder="Key Id (rzp_live_...)" aria-label="Razorpay Key Id" autoComplete="off" />
            <input className={field} type="password" value={keySecret} onChange={(e) => setKeySecret(e.target.value)} placeholder="Key Secret" aria-label="Razorpay Key Secret" autoComplete="new-password" />
          </div>
          <p className="pt-1 text-sm font-semibold text-foreground">2. Tell Celra when someone pays {s.webhookSecretSet && <span className="ml-1 rounded-full bg-accent px-2 py-0.5 text-xs text-accent-foreground">Secret saved</span>}</p>
          <p className="text-xs text-muted-foreground">In Razorpay &gt; Webhooks, add this URL, tick the event <strong className="text-foreground">payment_link.paid</strong>, choose a secret and paste the same secret here.</p>
          <div className="flex min-w-0 items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-lg bg-secondary px-3 py-2 text-xs text-foreground">{s.webhookUrl}</code>
            <button type="button" className={ghostBtn} onClick={copy} aria-label="Copy webhook URL">{copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}</button>
          </div>
          <input className={field} type="password" value={webhookSecret} onChange={(e) => setWebhookSecret(e.target.value)} placeholder="Webhook secret" aria-label="Razorpay webhook secret" autoComplete="new-password" />
          <div className="flex flex-wrap gap-2">
            <button type="button" className={primaryBtn} onClick={saveKeys} disabled={busy === "keys" || !s.encryptionReady || (!keyId && !keySecret && !webhookSecret)}>{busy === "keys" && <Loader2 className="h-4 w-4 animate-spin" />}Save</button>
            {(s.keysSet || s.webhookSecretSet) && <button type="button" className={ghostBtn} onClick={removeKeys}>Remove keys</button>}
          </div>
        </div>
      )}

      <div className="space-y-3 rounded-xl border border-border p-3">
        <p className="text-sm font-semibold text-foreground">3. Products</p>
        {products.data && products.data.products.length === 0 && <p className="text-sm text-muted-foreground">No products yet. Add what you sell, with its price.</p>}
        {products.data && products.data.products.length > 0 && (
          <ul className="divide-y divide-border">
            {products.data.products.map((p) => (
              <li key={p.key} className="flex flex-col gap-2 py-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-foreground">{p.name} <span className="text-muted-foreground">· {inr(p.amountPaise)}</span>{!p.active && <span className="ml-1 text-xs text-muted-foreground">(off)</span>}</p>
                  {p.description && <p className="truncate text-xs text-muted-foreground">{p.description}</p>}
                </div>
                <div className="flex shrink-0 gap-2">
                  <button type="button" className={ghostBtn} aria-label={`Edit ${p.name}`} onClick={() => setDraft({ key: p.key, name: p.name, amountInr: String(p.amountPaise / 100), description: p.description, active: p.active })}><Pencil className="h-4 w-4" />Edit</button>
                  <button type="button" className={ghostBtn} aria-label={`Delete ${p.name}`} onClick={() => deleteProduct(p)}><Trash2 className="h-4 w-4" /></button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <div className="grid gap-2 md:grid-cols-3">
          <input className={`${field} md:col-span-2`} value={draft.name} maxLength={80} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="Product name, e.g. Hair care course" aria-label="Product name" />
          <input className={field} value={draft.amountInr} inputMode="decimal" onChange={(e) => setDraft({ ...draft, amountInr: e.target.value })} placeholder="Price in ₹" aria-label="Price in rupees" />
          <input className={`${field} md:col-span-3`} value={draft.description} maxLength={300} onChange={(e) => setDraft({ ...draft, description: e.target.value })} placeholder="Short description shown on the card (optional)" aria-label="Product description" />
        </div>
        <label className="flex items-center gap-2 text-sm text-foreground"><input type="checkbox" checked={draft.active} onChange={(e) => setDraft({ ...draft, active: e.target.checked })} /> Available to send</label>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={primaryBtn} onClick={saveProduct} disabled={busy === "product" || !draft.name.trim() || !draft.amountInr.trim()}>{busy === "product" && <Loader2 className="h-4 w-4 animate-spin" />}{draft.key ? "Save product" : "Add product"}</button>
          {draft.key && <button type="button" className={ghostBtn} onClick={() => setDraft(emptyDraft)}>Cancel</button>}
        </div>
      </div>

      {links.data && links.data.links.length > 0 && (
        <div className="rounded-xl border border-border p-3">
          <p className="mb-2 text-sm font-semibold text-foreground">Recent payment links</p>
          <ul className="space-y-1 text-xs text-muted-foreground">
            {links.data.links.slice(0, 10).map((l) => (
              <li key={l.id} className="flex justify-between gap-2"><span className="truncate">{l.product} · {inr(l.amountPaise)} · {l.source}</span><span className={l.status === "paid" ? "font-semibold text-brand" : ""}>{l.status === "paid" ? "Paid" : l.status === "failed" ? "Failed" : "Sent"}</span></li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
