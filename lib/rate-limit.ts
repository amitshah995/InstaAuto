/**
 * Best-effort in-memory limiter (per server instance), for costly calls such as AI drafts and media jobs.
 * Not a security boundary: monthly limits for paid work live in the database (lib/studio/store.ts).
 */
const buckets = new Map<string, number[]>()

export function overLimit(key: string, max: number, windowMs: number, now = Date.now()): boolean {
  const recent = (buckets.get(key) ?? []).filter((t) => now - t < windowMs)
  if (recent.length >= max) {
    buckets.set(key, recent)
    return true
  }
  recent.push(now)
  buckets.set(key, recent)
  if (buckets.size > 10_000) for (const [k, v] of buckets) if (!v.some((t) => now - t < windowMs)) buckets.delete(k)
  return false
}
