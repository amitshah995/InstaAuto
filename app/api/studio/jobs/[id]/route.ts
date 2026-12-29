/**
 * /api/studio/jobs/[id]
 *  GET    -> the job (checked with the provider first if still running)
 *  PATCH  -> { saved?, caption? } keep it in the library, edit the caption (the "AI-generated" label is added on copy)
 *  DELETE -> remove the job and its files
 */
import { type NextRequest, NextResponse } from "next/server"
import { requireRole } from "@/lib/roles/require-role"
import { sessionUser } from "@/lib/creators/service"
import { STUDIO_BUCKET, deleteObject } from "@/lib/storage/bucket"
import { publicJob, refreshJob, studioStore } from "@/lib/studio/service"

export const maxDuration = 60
const isUuid = (s: string) => /^[0-9a-f-]{36}$/i.test(s)

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const u = sessionUser(request)
  if (!u.ok) return u.res
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: "Unknown job" }, { status: 404 })
  try {
    await refreshJob(u.userId, id)
    const job = await studioStore().get(u.userId, id)
    return job ? NextResponse.json({ job: publicJob(job) }) : NextResponse.json({ error: "Unknown job" }, { status: 404 })
  } catch (e) {
    console.error("[studio] job GET:", ((e as Error)?.message || "").slice(0, 200))
    return NextResponse.json({ error: "Something went wrong." }, { status: 500 })
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const role = await requireRole(request, "content.write")
  if (!role.ok) return role.res
  const u = sessionUser(request)
  if (!u.ok) return u.res
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: "Unknown job" }, { status: 404 })
  const b = await request.json().catch(() => ({}))
  const patch = { saved: typeof b?.saved === "boolean" ? b.saved : undefined, caption: typeof b?.caption === "string" ? b.caption.slice(0, 2200) : undefined }
  try {
    return (await studioStore().update(u.userId, id, patch)) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Unknown job" }, { status: 404 })
  } catch {
    return NextResponse.json({ error: "Something went wrong." }, { status: 500 })
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const role = await requireRole(request, "content.write")
  if (!role.ok) return role.res
  const u = sessionUser(request)
  if (!u.ok) return u.res
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: "Unknown job" }, { status: 404 })
  try {
    const paths = await studioStore().remove(u.userId, id)
    if (!paths) return NextResponse.json({ error: "Unknown job" }, { status: 404 })
    await Promise.all(paths.map((p) => deleteObject(STUDIO_BUCKET, u.userId, p)))
    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ error: "Something went wrong." }, { status: 500 })
  }
}
