/**
 * POST /api/studio/upload { mime, size }: one-time signed upload for a source picture (to turn into a video).
 * The file goes into the user's own folder in studio-media. Returns { path, uploadUrl }.
 */
import { type NextRequest, NextResponse } from "next/server"
import { requireRole } from "@/lib/roles/require-role"
import { sessionUser } from "@/lib/creators/service"
import { STUDIO_BUCKET, signedUpload } from "@/lib/storage/bucket"
import { overLimit } from "@/lib/rate-limit"
import { sourceUploadPath } from "@/lib/studio/service"

const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" }

export async function POST(request: NextRequest) {
  const role = await requireRole(request, "content.write")
  if (!role.ok) return role.res
  const u = sessionUser(request)
  if (!u.ok) return u.res
  const b = await request.json().catch(() => ({}))
  const ext = EXT[String(b?.mime)]
  if (!ext) return NextResponse.json({ error: "Upload a JPG, PNG or WebP picture." }, { status: 400 })
  if (Number(b?.size) > 10 * 1024 * 1024) return NextResponse.json({ error: "Pictures can be at most 10 MB." }, { status: 400 })
  if (overLimit(`studio-upload:${u.userId}`, 30, 60 * 60_000)) return NextResponse.json({ error: "Too many uploads. Try again later." }, { status: 429 })
  const path = sourceUploadPath(u.userId, ext)
  const s = await signedUpload(STUDIO_BUCKET, path)
  return "error" in s ? NextResponse.json({ error: s.error }, { status: 503 }) : NextResponse.json({ path, uploadUrl: s.uploadUrl })
}
