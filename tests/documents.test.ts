// Unit tests for Document (PDF) blocks: upload request checks, magic bytes, own-folder paths, keys, message shapes, store scoping.
import test from "node:test"
import assert from "node:assert/strict"
import { MAX_DOC_BYTES, checkUploadRequest, docKeyFrom, docStoragePath, documentLinkFallback, fileAttachmentMessage, isDocKey, isOwnDocPath, isPdfMagic } from "../lib/documents/validate.ts"
import { createDocumentsStore } from "../lib/documents/store.ts"

test("magic bytes: only %PDF- counts", () => {
  assert.equal(isPdfMagic(new TextEncoder().encode("%PDF-1.7\n")), true)
  assert.equal(isPdfMagic(new TextEncoder().encode("<html>")), false)
  assert.equal(isPdfMagic(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d])), false) // PNG renamed to .pdf
  assert.equal(isPdfMagic(new TextEncoder().encode("%PDF")), false) // too short
  assert.equal(isPdfMagic(null), false)
})

test("upload request: PDF type + .pdf name + size 1..25MB", () => {
  assert.deepEqual(checkUploadRequest({ fileName: "Price_List 2026.pdf", size: 1000, contentType: "application/pdf" }), { ok: true, title: "Price List 2026", size: 1000 })
  assert.equal(checkUploadRequest({ fileName: "a.pdf", size: MAX_DOC_BYTES, contentType: "application/pdf" }).ok, true)
  assert.equal(checkUploadRequest({ fileName: "a.pdf", size: MAX_DOC_BYTES + 1, contentType: "application/pdf" }).ok, false)
  assert.equal(checkUploadRequest({ fileName: "a.pdf", size: 0, contentType: "application/pdf" }).ok, false)
  assert.equal(checkUploadRequest({ fileName: "a.exe", size: 10, contentType: "application/pdf" }).ok, false)
  assert.equal(checkUploadRequest({ fileName: "a.pdf", size: 10, contentType: "image/png" }).ok, false)
  assert.equal(checkUploadRequest({ fileName: "a.pdf", size: 10, contentType: "application/pdf", title: "x".repeat(200) }).ok && true, true)
})

test("paths stay inside the owner's folder; keys are safe", () => {
  const p = docStoragePath(42, "123e4567-e89b-12d3-a456-426614174000")
  assert.equal(p, "42/123e4567-e89b-12d3-a456-426614174000.pdf")
  assert.equal(isOwnDocPath(42, p), true)
  assert.equal(isOwnDocPath(43, p), false)
  assert.equal(isOwnDocPath(42, "42/../43/x.pdf"), false)
  assert.equal(isOwnDocPath("4.*", p), false)
  assert.equal(docKeyFrom("Price List"), "price-list")
  assert.equal(docKeyFrom("Price List", ["price-list"]), "price-list-2")
  assert.equal(isDocKey(docKeyFrom("ब्रोशर")), true)
  assert.equal(isDocKey("../x"), false)
})

test("Instagram shapes: file attachment, and a link-button fallback", () => {
  assert.deepEqual(fileAttachmentMessage("https://x.supabase.co/a.pdf"), { attachment: { type: "file", payload: { url: "https://x.supabase.co/a.pdf" } } })
  const f: any = documentLinkFallback("Brochure", "https://x.supabase.co/a.pdf")
  assert.equal(f.attachment.payload.elements[0].buttons[0].url, "https://x.supabase.co/a.pdf")
  assert.equal(f.attachment.payload.elements[0].buttons[0].type, "web_url")
})

test("documents store: every statement scoped by user_id = $1 (first parameter)", async () => {
  const calls: { text: string; values: any[] }[] = []
  const s = createDocumentsStore((async (text: string, values: any[] = []) => { calls.push({ text, values }); return [] }) as any)
  await s.list(7); await s.get(7, "a"); await s.insertPending(7, { key: "a", title: "A", path: "7/x.pdf", size: 1 }); await s.markReady(7, "a", 1); await s.remove(7, "a"); await s.stalePending(7)
  assert.equal(calls.length, 6)
  for (const c of calls) { assert.equal(c.values[0], 7); assert.ok(/user_id = \$1|VALUES \(\$1/.test(c.text), c.text) }
})
