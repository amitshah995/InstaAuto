/**
 * Server glue for Celra AI Studio: starting fal.ai jobs, polling them, and copying finished files into the
 * studio-media bucket (so outputs do not depend on the provider's links). Who calls it: app/api/studio/*.
 */
import crypto from "node:crypto"
import { rawQuery } from "@/lib/supabase-server"
import { STUDIO_BUCKET, isOwnPath, publicUrl, putObject } from "@/lib/storage/bucket"
import { createStudioStore, type StudioJob } from "./store.ts"
import { extractOutputs, isProviderFileUrl, queueState } from "./model.ts"
import { FalError, result, status } from "./fal.ts"

export const studioStore = () => createStudioStore(rawQuery)

const STALE_MS = 30 * 60_000
const MIME_EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "video/mp4": "mp4", "video/webm": "webm" }

/** Job as the browser sees it: public file URLs, never the provider's polling URLs. */
export function publicJob(j: StudioJob) {
  return { ...j, files: j.outputPaths.map((p) => ({ path: p, url: publicUrl(STUDIO_BUCKET, p), kind: /\.(mp4|webm)$/.test(p) ? "video" : "image" })) }
}

async function copyOutput(userId: string, jobId: string, n: number, url: string): Promise<string | null> {
  if (!isProviderFileUrl(url)) return null
  const res = await fetch(url, { signal: AbortSignal.timeout(60_000) })
  if (!res.ok) return null
  const mime = (res.headers.get("content-type") || "").split(";")[0].trim()
  const ext = MIME_EXT[mime]
  if (!ext) return null
  const len = Number(res.headers.get("content-length"))
  if (Number.isFinite(len) && len > STUDIO_BUCKET.maxBytes) return null
  const bytes = await res.arrayBuffer()
  const path = `${userId}/${jobId}/${n}.${ext}`
  return (await putObject(STUDIO_BUCKET, path, bytes, mime)) ? path : null
}

/** Checks one open job with the provider and finishes it when ready. Safe to call from two places at once. */
export async function refreshJob(userId: string, jobId: string): Promise<void> {
  const store = studioStore()
  const info = await store.pollInfo(userId, jobId)
  if (!info || (info.status !== "queued" && info.status !== "running")) return
  if (!info.statusUrl || !info.responseUrl) {
    if (Date.now() - +new Date(info.createdAt) > 5 * 60_000) await store.finish(userId, jobId, { ok: false, error: "The job never started. Please try again." })
    return
  }
  try {
    const st = await status(info.statusUrl)
    const state = queueState(st)
    if (state !== "COMPLETED") {
      if (Date.now() - +new Date(info.createdAt) > STALE_MS) await store.finish(userId, jobId, { ok: false, error: "This took too long and was stopped. Please try again." })
      return
    }
    if (st?.error) {
      await store.finish(userId, jobId, { ok: false, error: "The AI service could not make this. Try a different description." })
      return
    }
    const files = extractOutputs(await result(info.responseUrl))
    const paths: string[] = []
    for (const [i, f] of files.entries()) {
      const p = await copyOutput(userId, jobId, i + 1, f.url)
      if (p) paths.push(p)
    }
    await store.finish(userId, jobId, paths.length ? { ok: true, paths } : { ok: false, error: "The result could not be saved. Please try again." })
  } catch (e) {
    if (e instanceof FalError && e.kind === "failed") {
      await store.finish(userId, jobId, { ok: false, error: "The AI service could not make this. Try a different description." })
      return
    }
    console.error("[studio] refresh:", ((e as Error)?.message || "").slice(0, 200))
  }
}

export const sourceUploadPath = (userId: string, ext: string) => `${userId}/uploads/${crypto.randomUUID()}.${ext}`

/** Public URL of a source image the user owns: one of their finished Studio images or their own upload. */
export async function ownedSourceUrl(userId: string, src: { jobId?: unknown; path?: unknown }): Promise<string | null> {
  if (typeof src.jobId === "string" && /^[0-9a-f-]{36}$/i.test(src.jobId)) {
    const j = await studioStore().get(userId, src.jobId)
    const p = j?.status === "done" && j.kind === "image" ? j.outputPaths[0] : null
    return p ? publicUrl(STUDIO_BUCKET, p) : null
  }
  if (isOwnPath(userId, src.path) && /\/uploads\//.test(src.path) && /\.(png|jpg|webp)$/.test(src.path)) return publicUrl(STUDIO_BUCKET, src.path)
  return null
}
