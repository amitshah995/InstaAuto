"use client"

/**
 * Settings > "Documents": PDFs (up to 25 MB) the owner can send in DMs with a Document block (rules, sequences, flow nodes,
 * the AI agent). Upload = ask /api/documents for a one-time signed URL, PUT the file straight to storage, then ask the server
 * to check it (real PDF bytes, real size). Who renders it: app/dashboard/settings/page.tsx.
 */
import { useRef, useState } from "react"
import { FileText, Loader2, Trash2, Upload } from "lucide-react"
import { toast } from "sonner"
import { ErrorNote, HEADING, apiJson, card, ghostBtn, primaryBtn, useApi } from "@/components/ai-agent/shared"

const MAX = 25 * 1024 * 1024
const mb = (n: number) => `${(n / 1024 / 1024).toFixed(n < 1024 * 1024 ? 2 : 1)} MB`

export function DocumentsPanel() {
  const { data, error, loading, reload } = useApi<{ documents: { key: string; title: string; size: number; status: string }[] }>("/api/documents")
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)

  const upload = async (file: File) => {
    setErr(null)
    if (file.type !== "application/pdf" || !/\.pdf$/i.test(file.name)) return setErr("Only PDF files can be sent as documents.")
    if (file.size > MAX) return setErr("PDFs can be at most 25 MB.")
    setBusy(true)
    const start = await apiJson<{ key: string; uploadUrl: string }>("/api/documents", { method: "POST", body: JSON.stringify({ fileName: file.name, size: file.size, contentType: file.type }) })
    if (!start.ok) { setBusy(false); return setErr(start.error || "Could not start the upload") }
    try {
      const put = await fetch(start.data.uploadUrl, { method: "PUT", headers: { "content-type": "application/pdf", "x-upsert": "false" }, body: file })
      if (!put.ok) throw new Error("upload")
    } catch {
      await apiJson(`/api/documents?key=${encodeURIComponent(start.data.key)}`, { method: "DELETE" })
      setBusy(false)
      return setErr("The upload failed. Please try again.")
    }
    const done = await apiJson("/api/documents", { method: "PUT", body: JSON.stringify({ key: start.data.key }) })
    setBusy(false)
    if (!done.ok) return setErr(done.error || "The file could not be checked")
    toast.success("PDF ready to send"); reload()
  }
  const remove = async (key: string, title: string) => {
    if (!confirm(`Delete "${title}"? Blocks that send it will skip it.`)) return
    const r = await apiJson(`/api/documents?key=${encodeURIComponent(key)}`, { method: "DELETE" })
    if (!r.ok) return setErr(r.error || "Could not delete")
    reload()
  }

  return (
    <section className={`${card} space-y-3`} aria-labelledby="documents-heading">
      <div className="flex items-center gap-2">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand text-brand-foreground"><FileText className="h-4 w-4" /></span>
        <h2 id="documents-heading" className={`${HEADING} text-lg font-semibold text-foreground`}>Documents</h2>
      </div>
      <p className="text-sm text-muted-foreground">Upload a brochure, price list or guide (PDF, up to 25 MB) and send it in DMs. Anyone with the file link can open it, so do not upload private information.</p>
      <ErrorNote message={error || err} />
      {loading && !data && <p className="text-sm text-muted-foreground"><Loader2 className="mr-1 inline h-4 w-4 animate-spin" />Loading...</p>}
      {data && data.documents.length === 0 && <p className="text-sm text-muted-foreground">No PDFs yet.</p>}
      {data && data.documents.length > 0 && (
        <ul className="divide-y divide-border">
          {data.documents.map((d) => (
            <li key={d.key} className="flex items-center justify-between gap-2 py-2">
              <span className="min-w-0 truncate text-sm text-foreground">{d.title} <span className="text-xs text-muted-foreground">· {mb(d.size)}{d.status !== "ready" ? " · not finished" : ""}</span></span>
              <button type="button" className={ghostBtn} aria-label={`Delete ${d.title}`} onClick={() => remove(d.key, d.title)}><Trash2 className="h-4 w-4" /></button>
            </li>
          ))}
        </ul>
      )}
      <input ref={input} type="file" accept="application/pdf,.pdf" className="hidden" aria-label="Choose a PDF" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) upload(f) }} />
      <button type="button" className={primaryBtn} disabled={busy} onClick={() => input.current?.click()}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}Upload PDF</button>
    </section>
  )
}
