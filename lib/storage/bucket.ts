/**
 * Small helpers for Supabase Storage buckets used by Celra Creators (creator drafts) and AI Studio (outputs and
 * source images). Same keys and calls as lib/documents/service.ts and lib/shop/media.ts.
 *
 * Why signed uploads: videos are far above the hosting request-body limit, so the browser uploads straight to Storage
 * with a one-time signed URL for ONE path the server chose. The server then checks the real size and type.
 * Paths always start with the owner's user id, and every caller checks that before signing or deleting.
 */
import { storageBase, storageHeaders } from "@/lib/shop/media"

export interface BucketSpec { id: string; maxBytes: number; mimeTypes: string[] }

export const CREATOR_BUCKET: BucketSpec = {
  id: "creator-media",
  maxBytes: 200 * 1024 * 1024,
  mimeTypes: ["video/mp4", "video/quicktime", "video/webm", "image/jpeg", "image/png", "image/webp"],
}
export const STUDIO_BUCKET: BucketSpec = {
  id: "studio-media",
  maxBytes: 100 * 1024 * 1024,
  mimeTypes: ["video/mp4", "video/webm", "image/jpeg", "image/png", "image/webp"],
}

export const EXT_FOR_MIME: Record<string, string> = {
  "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp",
}
export const mediaKindOf = (mime: string): "video" | "image" | null => (mime.startsWith("video/") ? "video" : mime.startsWith("image/") ? "image" : null)

/** Owner check: the path must sit inside this user's folder and contain no tricks. */
export function isOwnPath(userId: string | number, path: unknown): path is string {
  return typeof path === "string" && /^[0-9]+\/[A-Za-z0-9/_-]+\.[a-z0-9]{2,5}$/.test(path) && path.startsWith(`${userId}/`) && !path.includes("..")
}

export function publicUrl(bucket: BucketSpec, path: string): string | null {
  const base = storageBase()
  return base ? `${base}/storage/v1/object/public/${bucket.id}/${path}` : null
}

const triedAt: Record<string, number> = {}
async function ensureBucket(bucket: BucketSpec): Promise<boolean> {
  const base = storageBase()
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!base || !key || Date.now() - (triedAt[bucket.id] ?? 0) < 60_000) return false
  triedAt[bucket.id] = Date.now()
  try {
    const res = await fetch(`${base}/storage/v1/bucket`, {
      method: "POST",
      headers: storageHeaders(key, { "content-type": "application/json" }),
      body: JSON.stringify({ id: bucket.id, name: bucket.id, public: true, file_size_limit: bucket.maxBytes, allowed_mime_types: bucket.mimeTypes }),
      signal: AbortSignal.timeout(10_000),
    })
    const text = (await res.text().catch(() => "")).slice(0, 200)
    return res.ok || res.status === 409 || /already exists|duplicate/i.test(text)
  } catch {
    return false
  }
}

/** One-time signed upload URL for exactly this path. */
export async function signedUpload(bucket: BucketSpec, path: string): Promise<{ uploadUrl: string } | { error: string }> {
  const base = storageBase()
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!base || !key) return { error: "File storage is not set up on this server yet." }
  const sign = () => fetch(`${base}/storage/v1/object/upload/sign/${bucket.id}/${path}`, { method: "POST", headers: storageHeaders(key, { "content-type": "application/json" }), body: "{}", signal: AbortSignal.timeout(10_000) })
  try {
    let res = await sign()
    if (!res.ok && (await ensureBucket(bucket))) res = await sign()
    const json: any = await res.json().catch(() => ({}))
    if (!res.ok || typeof json?.url !== "string" || !json.url.includes("token=")) {
      console.error(`[storage] ${bucket.id} signed upload refused:`, res.status)
      return { error: "Storage did not accept the upload. Please try again." }
    }
    return { uploadUrl: `${base}/storage/v1${json.url}` }
  } catch {
    return { error: "Could not reach file storage. Try again in a minute." }
  }
}

/** Real size of an uploaded object, read from the public URL. Null when it is missing or over the limit. */
export async function uploadedSize(bucket: BucketSpec, path: string): Promise<number | null> {
  const url = publicUrl(bucket, path)
  if (!url) return null
  try {
    const res = await fetch(url, { method: "GET", headers: { Range: "bytes=0-0" }, signal: AbortSignal.timeout(10_000) })
    if (!res.ok) return null
    const total = Number(/\/(\d+)$/.exec(res.headers.get("content-range") || "")?.[1] ?? res.headers.get("content-length"))
    await res.body?.cancel().catch(() => {})
    return Number.isFinite(total) && total > 0 && total <= bucket.maxBytes ? total : null
  } catch {
    return null
  }
}

/** Server-side upload of bytes the server already has (AI Studio outputs). */
export async function putObject(bucket: BucketSpec, path: string, bytes: ArrayBuffer, mime: string): Promise<boolean> {
  const base = storageBase()
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!base || !key || bytes.byteLength > bucket.maxBytes || !bucket.mimeTypes.includes(mime)) return false
  const put = () => fetch(`${base}/storage/v1/object/${bucket.id}/${path}`, {
    method: "POST",
    headers: storageHeaders(key, { "content-type": mime, "x-upsert": "true" }),
    body: bytes,
    signal: AbortSignal.timeout(60_000),
  })
  try {
    let res = await put()
    if (!res.ok && (await ensureBucket(bucket))) res = await put()
    return res.ok
  } catch {
    return false
  }
}

export async function deleteObject(bucket: BucketSpec, userId: string | number, path: string): Promise<void> {
  const base = storageBase()
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!base || !key || !isOwnPath(userId, path)) return
  await fetch(`${base}/storage/v1/object/${bucket.id}/${path}`, { method: "DELETE", headers: storageHeaders(key), signal: AbortSignal.timeout(10_000) }).catch(() => {})
}
