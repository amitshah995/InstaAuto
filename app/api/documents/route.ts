/**
 * /api/documents: the owner's PDFs for "Document" DM blocks (rules, sequences, flow nodes, the AI agent's send_document).
 *  GET    -> { documents: [{ key, title, size, status }] }   (no storage paths or URLs are returned)
 *  POST   -> { fileName, size, contentType, title? } -> { key, uploadUrl }  start: a pending row + a one-time signed upload URL
 *  PUT    -> { key }  confirm: the server reads the uploaded bytes (%PDF-, <= 25 MB); otherwise the file is deleted
 *  DELETE -> ?key=
 * Who calls it: components/documents/DocumentsPanel.tsx and components/blocks/DmBlocksField.tsx (read only).
 * Every query is scoped to the session user; storage paths are always "<userId>/<uuid>.pdf" (lib/documents/validate.ts).
 */
import crypto from "crypto"
import { type NextRequest, NextResponse } from "next/server"
import { paymentsFailure, paymentsUser } from "@/lib/payments/api"
import { rateAllowed, tooManyResponse } from "@/lib/agent/api"
import { createSignedUpload, deleteStoredDoc, documentsStore, verifyUploadedPdf } from "@/lib/documents/service"
import { MAX_DOCS_PER_USER, checkUploadRequest, docKeyFrom, docStoragePath, isDocKey } from "@/lib/documents/validate"
import { requireRole } from "@/lib/roles/require-role"

export async function GET(request: NextRequest) {
  const u = paymentsUser(request)
  if (!u.ok) return u.res
  try {
    const store = documentsStore()
    // Abandoned uploads (never confirmed within a day) are cleaned up here.
    for (const d of await store.stalePending(u.userId).catch(() => [])) {
      await deleteStoredDoc(u.userId, d.path)
      await store.remove(u.userId, d.key).catch(() => {})
    }
    const docs = await store.list(u.userId)
    return NextResponse.json({ documents: docs.map((d) => ({ key: d.key, title: d.title, size: d.size, status: d.status })) })
  } catch (e) {
    return paymentsFailure("documents GET", e)
  }
}

export async function POST(request: NextRequest) {
  const role = await requireRole(request, "content.write") // agency roles (lib/roles/matrix.ts)
  if (!role.ok) return role.res
  const body = await request.json().catch(() => ({}))
  const u = paymentsUser(request, { claimed: body?.userId })
  if (!u.ok) return u.res
  if (!rateAllowed(u.userId, "doc-upload", 10)) return tooManyResponse()
  const c = checkUploadRequest(body)
  if (!c.ok) return NextResponse.json({ error: c.error }, { status: 400 })
  try {
    const store = documentsStore()
    const existing = await store.list(u.userId)
    if (existing.length >= MAX_DOCS_PER_USER) return NextResponse.json({ error: `You can keep up to ${MAX_DOCS_PER_USER} documents. Delete one first.` }, { status: 400 })
    const key = docKeyFrom(c.title, existing.map((d) => d.key))
    const path = docStoragePath(u.userId, crypto.randomUUID())
    const signed = await createSignedUpload(path)
    if ("error" in signed) return NextResponse.json({ error: signed.error }, { status: 503 })
    await store.insertPending(u.userId, { key, title: c.title, path, size: c.size })
    return NextResponse.json({ key, uploadUrl: signed.uploadUrl })
  } catch (e) {
    return paymentsFailure("documents POST", e)
  }
}

export async function PUT(request: NextRequest) {
  const role = await requireRole(request, "content.write") // agency roles (lib/roles/matrix.ts)
  if (!role.ok) return role.res
  const body = await request.json().catch(() => ({}))
  const u = paymentsUser(request, { claimed: body?.userId })
  if (!u.ok) return u.res
  if (!isDocKey(body?.key)) return NextResponse.json({ error: "Unknown document" }, { status: 400 })
  try {
    const store = documentsStore()
    const doc = await store.get(u.userId, body.key)
    if (!doc) return NextResponse.json({ error: "Unknown document" }, { status: 404 })
    if (doc.status === "ready") return NextResponse.json({ ok: true })
    const v = await verifyUploadedPdf(doc.path)
    if (!v.ok) {
      await deleteStoredDoc(u.userId, doc.path)
      await store.remove(u.userId, doc.key)
      return NextResponse.json({ error: v.error }, { status: 400 })
    }
    await store.markReady(u.userId, doc.key, v.size)
    return NextResponse.json({ ok: true })
  } catch (e) {
    return paymentsFailure("documents PUT", e)
  }
}

export async function DELETE(request: NextRequest) {
  const role = await requireRole(request, "content.write") // agency roles (lib/roles/matrix.ts)
  if (!role.ok) return role.res
  const u = paymentsUser(request)
  if (!u.ok) return u.res
  const key = request.nextUrl.searchParams.get("key")
  if (!isDocKey(key)) return NextResponse.json({ error: "Unknown document" }, { status: 400 })
  try {
    const store = documentsStore()
    const doc = await store.get(u.userId, key)
    if (doc) {
      await deleteStoredDoc(u.userId, doc.path)
      await store.remove(u.userId, key)
    }
    return NextResponse.json({ ok: true })
  } catch (e) {
    return paymentsFailure("documents DELETE", e)
  }
}
