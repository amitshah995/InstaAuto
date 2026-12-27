"use client"

/**
 * "Add to this reply" blocks for rules and sequences: a Payment link (one of the owner's products) or a Document (one of
 * the owner's uploaded PDFs), sent after the message. Also exports BlockKeySelect, the same picker for one flow node.
 * Who renders it: components/dashboard/CreateRuleForm.tsx (text and sequence replies) and app/dashboard/flow-builder/page.tsx
 * (inspector of a Payment link / Document node).
 * When the owner has not set things up, the picker shows what is missing with a link to Settings instead of a dead option.
 * Saved shape (lib/messaging/blocks.ts): { type: "payment_link", product_key, block_id } / { type: "document", doc_key, block_id }.
 */
import Link from "next/link"
import { CreditCard, FileText, Plus, Trash2 } from "lucide-react"
import { useApi } from "@/components/ai-agent/shared"

export type BlockKind = "payment_link" | "document"
export interface BlockDraft { id: string; type: BlockKind; key: string }

export const MAX_BLOCKS = 3
const newId = () => `b_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`

/** Blocks -> sequence steps (sent one second apart, after the message steps). Blocks without a choice are dropped. */
export function blocksToSteps(blocks: BlockDraft[]): Record<string, unknown>[] {
  return blocks
    .filter((b) => b.key)
    .slice(0, MAX_BLOCKS)
    .map((b) => (b.type === "payment_link" ? { type: "payment_link", product_key: b.key, block_id: b.id, delay_seconds: 1 } : { type: "document", doc_key: b.key, block_id: b.id, delay_seconds: 1 }))
}

const selectCls = "w-full rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring"

/** One picker: products for a payment link, uploaded PDFs for a document. Shows a setup prompt when nothing can be sent. */
export function BlockKeySelect({ kind, value, onChange }: { kind: BlockKind; value: string; onChange: (key: string) => void }) {
  const pay = useApi<any>(kind === "payment_link" ? "/api/payments/settings" : "/api/documents")
  const d = pay.data
  if (pay.loading && !d) return <p className="text-xs text-muted-foreground">Loading...</p>
  if (pay.error) return <p className="text-xs text-destructive">{pay.error}</p>
  if (kind === "payment_link") {
    const products: { key: string; name: string; amountPaise: number }[] = d?.products || []
    const missing = !d?.enabled ? "Payment links are switched off on this server." : !d?.keysSet ? "Connect your Razorpay account first." : products.length === 0 ? "Add a product first." : null
    return (
      <div className="space-y-1">
        {products.length > 0 && (
          <select className={selectCls} value={value} onChange={(e) => onChange(e.target.value)} aria-label="Product to sell">
            <option value="">Choose a product</option>
            {products.map((p) => <option key={p.key} value={p.key}>{p.name} (₹{(p.amountPaise / 100).toLocaleString("en-IN")})</option>)}
          </select>
        )}
        {missing && <p className="text-xs text-muted-foreground">{missing} <Link href="/dashboard/settings" className="font-semibold text-brand underline">Set up in Settings &gt; Products &amp; payments</Link></p>}
      </div>
    )
  }
  const docs: { key: string; title: string }[] = (d?.documents || []).filter((x: any) => x.status === "ready")
  return (
    <div className="space-y-1">
      {docs.length > 0 && (
        <select className={selectCls} value={value} onChange={(e) => onChange(e.target.value)} aria-label="Document to send">
          <option value="">Choose a PDF</option>
          {docs.map((x) => <option key={x.key} value={x.key}>{x.title}</option>)}
        </select>
      )}
      {docs.length === 0 && <p className="text-xs text-muted-foreground">No PDFs uploaded yet. <Link href="/dashboard/settings" className="font-semibold text-brand underline">Upload one in Settings &gt; Documents</Link></p>}
    </div>
  )
}

export function DmBlocksField({ value, onChange, kinds = ["payment_link", "document"] }: { value: BlockDraft[]; onChange: (v: BlockDraft[]) => void; kinds?: BlockKind[] }) {
  const add = (type: BlockKind) => value.length < MAX_BLOCKS && onChange([...value, { id: newId(), type, key: "" }])
  const set = (id: string, key: string) => onChange(value.map((b) => (b.id === id ? { ...b, key } : b)))
  const remove = (id: string) => onChange(value.filter((b) => b.id !== id))
  return (
    <div className="space-y-2">
      {value.map((b) => (
        <div key={b.id} className="space-y-2 rounded-xl border border-border bg-secondary/20 p-3">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
              {b.type === "payment_link" ? <CreditCard className="h-3.5 w-3.5" /> : <FileText className="h-3.5 w-3.5" />}
              {b.type === "payment_link" ? "Payment link" : "Document (PDF)"}
            </span>
            <button type="button" onClick={() => remove(b.id)} aria-label="Remove block" className="text-muted-foreground hover:text-destructive cursor-pointer"><Trash2 className="h-3.5 w-3.5" /></button>
          </div>
          <BlockKeySelect kind={b.type} value={b.key} onChange={(k) => set(b.id, k)} />
        </div>
      ))}
      {value.length < MAX_BLOCKS && (
        <div className="flex flex-wrap gap-2">
          {kinds.includes("payment_link") && (
            <button type="button" onClick={() => add("payment_link")} className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-border px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-secondary cursor-pointer"><Plus className="h-3.5 w-3.5" />Payment link</button>
          )}
          {kinds.includes("document") && (
            <button type="button" onClick={() => add("document")} className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-border px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-secondary cursor-pointer"><Plus className="h-3.5 w-3.5" />Document (PDF)</button>
          )}
        </div>
      )}
    </div>
  )
}
