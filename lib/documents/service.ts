/**
 * Owner-uploaded PDFs for "Document" DM blocks: Supabase Storage (public bucket "dm-documents", files under the owner's own
 * folder), upload by signed URL, server-side check of the uploaded bytes, and the DM message.
 *
 * Who calls this:
 *  - app/api/documents (start upload -> signed URL, confirm -> verify bytes, list, delete)
 *  - lib/messaging/blocks.ts buildDocumentBlock (rules, sequences, flow nodes, the agent's send_document tool)
 * Why a signed upload: PDFs can be up to 25 MB, far above the hosting request-body limit, so the browser uploads straight to
 * Storage with a one-time signed URL for ONE path the server chose. The bucket itself only accepts application/pdf up to
 * 25 MB, and the server then reads the first bytes ("%PDF-") and the real size before the document can be used; anything
 * else is deleted. Same storage setup and keys as the shop image upload (lib/shop/media.ts).
 * Supabase signed upload API (storage-js createSignedUploadUrl / uploadToSignedUrl): POST /object/upload/sign/<bucket>/<path>
 * returns { url: "/object/upload/sign/...?token=..." } (valid 2 hours); the file is PUT to that URL.
 */
import { rawQuery } from "@/lib/supabase-server"
import { storageBase, storageHeaders } from "@/lib/shop/media"
import { createDocumentsStore } from "./store.ts"
import { DOC_BUCKET, DOC_MIME, MAX_DOC_BYTES, documentLinkFallback, fileAttachmentMessage, isDocKey, isOwnDocPath, isPdfMagic } from "./validate.ts"

export const documentsStore = () => createDocumentsStore(rawQuery)

export function publicDocUrl(path: string): string | null {
  const base = storageBase()
  return base ? `${base}/storage/v1/object/public/${DOC_BUCKET}/${path}` : null
}

let bucketTriedAt = 0
/** Creates the PDF bucket (public, 25 MB, application/pdf only). 409 / "already exists" counts as success. Throttled. */
async function ensureDocBucket(): Promise<boolean> {
  const base = storageBase()
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!base || !key || Date.now() - bucketTriedAt < 60_000) return false
  bucketTriedAt = Date.now()
  try {
    const res = await fetch(`${base}/storage/v1/bucket`, {
      method: "POST",
      headers: storageHeaders(key, { "content-type": "application/json" }),
      body: JSON.stringify({ id: DOC_BUCKET, name: DOC_BUCKET, public: true, file_size_limit: MAX_DOC_BYTES, allowed_mime_types: [DOC_MIME] }),
      signal: AbortSignal.timeout(10_000),
    })
    const text = (await res.text().catch(() => "")).slice(0, 200)
    return res.ok || res.status === 409 || /already exists|duplicate/i.test(text)
  } catch {
    return false
  }
}

/** One-time signed upload URL for exactly this path. Null when storage is not configured or refused. */
export async function createSignedUpload(path: string): Promise<{ uploadUrl: string } | { error: string }> {
  const base = storageBase()
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!base || !key) return { error: "File storage is not set up on this server yet." }
  const sign = () => fetch(`${base}/storage/v1/object/upload/sign/${DOC_BUCKET}/${path}`, { method: "POST", headers: storageHeaders(key, { "content-type": "application/json" }), body: "{}", signal: AbortSignal.timeout(10_000) })
  try {
    let res = await sign()
    if (!res.ok && (await ensureDocBucket())) res = await sign()
    const json: any = await res.json().catch(() => ({}))
    if (!res.ok || typeof json?.url !== "string" || !json.url.includes("token=")) {
      console.error("[documents] signed upload refused:", res.status)
      return { error: "Storage did not accept the upload. Check Settings > storage health, then try again." }
    }
    return { uploadUrl: `${base}/storage/v1${json.url}` }
  } catch {
    return { error: "Could not reach file storage. Try again in a minute." }
  }
}

/** Reads the real size and the first bytes of the uploaded file. ok only for a real PDF within the limit. */
export async function verifyUploadedPdf(path: string): Promise<{ ok: true; size: number } | { ok: false; error: string }> {
  const url = publicDocUrl(path)
  if (!url) return { ok: false, error: "File storage is not set up on this server yet." }
  try {
    const res = await fetch(url, { headers: { Range: "bytes=0-7" }, signal: AbortSignal.timeout(10_000) })
    if (!res.ok) return { ok: false, error: "The upload did not finish. Please try again." }
    const head = new Uint8Array(await res.arrayBuffer()).slice(0, 8)
    // Content-Range: bytes 0-7/<total>; without range support Content-Length is the full size.
    const total = Number(/\/(\d+)$/.exec(res.headers.get("content-range") || "")?.[1] ?? res.headers.get("content-length"))
    if (!isPdfMagic(head)) return { ok: false, error: "That file is not a real PDF." }
    if (!Number.isFinite(total) || total <= 0 || total > MAX_DOC_BYTES) return { ok: false, error: "PDFs can be at most 25 MB." }
    return { ok: true, size: total }
  } catch {
    return { ok: false, error: "Could not check the uploaded file. Please try again." }
  }
}

/** Deletes one object of this owner. Never throws. */
export async function deleteStoredDoc(userId: string | number, path: string): Promise<void> {
  const base = storageBase()
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!base || !key || !isOwnDocPath(userId, path)) return
  await fetch(`${base}/storage/v1/object/${DOC_BUCKET}/${path}`, { method: "DELETE", headers: storageHeaders(key), signal: AbortSignal.timeout(10_000) }).catch(() => {})
}

/** The DM for one ready document of this owner (+ the link-button fallback). */
export async function buildDocumentBlock(userId: string | number, docKey: unknown): Promise<{ ok: true; title: string; message: Record<string, unknown>; fallback: Record<string, unknown> } | { ok: false; error: string }> {
  if (!isDocKey(docKey)) return { ok: false, error: "Unknown document" }
  let doc
  try {
    doc = await documentsStore().get(userId, docKey)
  } catch {
    return { ok: false, error: "Documents are not set up yet (run migration 51)" }
  }
  if (!doc || doc.status !== "ready" || !isOwnDocPath(userId, doc.path)) return { ok: false, error: "That document was deleted or is not ready" }
  const url = publicDocUrl(doc.path)
  if (!url || !url.startsWith("https://")) return { ok: false, error: "File storage is not set up on this server" }
  return { ok: true, title: doc.title, message: fileAttachmentMessage(url), fallback: documentLinkFallback(doc.title, url) }
}
