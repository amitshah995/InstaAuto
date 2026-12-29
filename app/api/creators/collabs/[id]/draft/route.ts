/**
 * /api/creators/collabs/[id]/draft: the creator sends a draft (video or image + caption) for the brand to review.
 *  POST -> { mime, caption } returns { submissionId, uploadUrl } (one-time signed upload into the creator's own folder)
 *  PUT  -> { submissionId } after the upload: checks the real file, runs the caption checks, moves the collaboration
 *          to "Draft in review". Blocking checks (missing disclosure or required tags) are shown to the brand, not hidden.
 */
import { type NextRequest, NextResponse } from "next/server"
import { requireRole } from "@/lib/roles/require-role"
import { cleanText, nextStatus } from "@/lib/creators/model"
import { checkDraft } from "@/lib/creators/scoring"
import { CREATOR_BUCKET, EXT_FOR_MIME, isOwnPath, mediaKindOf, signedUpload, uploadedSize } from "@/lib/storage/bucket"
import { creatorsFailure, creatorsStore, draftPath, sessionUser } from "@/lib/creators/service"

async function own(request: NextRequest, id: string) {
  const u = sessionUser(request)
  if (!u.ok) return { error: u.res }
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { error: NextResponse.json({ error: "Unknown collaboration" }, { status: 404 }) }
  const c = await creatorsStore().getCollab(id)
  if (!c || c.creatorUserId !== u.userId) return { error: NextResponse.json({ error: "Unknown collaboration" }, { status: 404 }) }
  return { userId: u.userId, collab: c }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const role = await requireRole(request, "content.write")
  if (!role.ok) return role.res
  const { id } = await params
  const body = await request.json().catch(() => ({}))
  try {
    const o = await own(request, id)
    if ("error" in o) return o.error
    const step = nextStatus("submit_draft", "creator", o.collab.status)
    if (!step.ok) return NextResponse.json({ error: step.error }, { status: 409 })
    const mime = String(body?.mime || "")
    const ext = EXT_FOR_MIME[mime]
    const kind = mediaKindOf(mime)
    if (!ext || !kind || !CREATOR_BUCKET.mimeTypes.includes(mime)) return NextResponse.json({ error: "Send an MP4, MOV or WebM video, or a JPG, PNG or WebP image." }, { status: 400 })
    const size = Number(body?.size)
    if (Number.isFinite(size) && size > CREATOR_BUCKET.maxBytes) return NextResponse.json({ error: "Files can be at most 200 MB." }, { status: 400 })
    const path = draftPath(o.userId, id, ext)
    // Sign first, so a storage problem never leaves an empty draft row behind.
    const signed = await signedUpload(CREATOR_BUCKET, path)
    if ("error" in signed) return NextResponse.json({ error: signed.error }, { status: 503 })
    const sub = await creatorsStore().createSubmission(o.userId, id, path, kind, cleanText(body?.caption, 2200))
    if (!sub) return NextResponse.json({ error: "You cannot send a draft right now." }, { status: 409 })
    return NextResponse.json({ submissionId: sub.id, version: sub.version, uploadUrl: signed.uploadUrl })
  } catch (e) {
    return creatorsFailure("draft POST", e)
  }
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const role = await requireRole(request, "content.write")
  if (!role.ok) return role.res
  const { id } = await params
  const body = await request.json().catch(() => ({}))
  if (typeof body?.submissionId !== "string" || !/^[0-9a-f-]{36}$/i.test(body.submissionId)) return NextResponse.json({ error: "Unknown draft" }, { status: 400 })
  try {
    const o = await own(request, id)
    if ("error" in o) return o.error
    const store = creatorsStore()
    const sub = await store.getSubmissionForCreator(o.userId, body.submissionId)
    if (!sub || sub.collabId !== id || sub.status !== "uploading" || !isOwnPath(o.userId, sub.mediaPath)) return NextResponse.json({ error: "Unknown draft" }, { status: 404 })
    const bytes = await uploadedSize(CREATOR_BUCKET, sub.mediaPath)
    if (!bytes) return NextResponse.json({ error: "The upload did not finish. Please try again." }, { status: 400 })
    const checks = checkDraft(sub.caption, o.collab.campaign)
    await store.confirmSubmission(sub.id, bytes, checks)
    const step = nextStatus("submit_draft", "creator", o.collab.status)
    if (!step.ok) return NextResponse.json({ error: step.error }, { status: 409 })
    const moved = await store.transition(id, o.collab.status, step.to)
    if (!moved) return NextResponse.json({ error: "This collaboration changed. Refresh and try again." }, { status: 409 })
    return NextResponse.json({ ok: true, checks })
  } catch (e) {
    return creatorsFailure("draft PUT", e)
  }
}
