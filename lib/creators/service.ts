/**
 * Server glue for Celra Creators: the store bound to the real database, stats read from the creator's own
 * Instagram account, post checks, UPI encryption and the storage path for drafts.
 * Who calls this: app/api/creators/* and app/c/[code]/route.ts.
 */
import crypto from "node:crypto"
import { type NextRequest, NextResponse } from "next/server"
import { rawQuery } from "@/lib/supabase-server"
import { authorizeUser } from "@/lib/auth"
import { decryptToken, encryptToken } from "@/lib/token-crypto"
import { getProvider, LookupError } from "@/lib/audit/lookup"
import { createCreatorsStore } from "./store.ts"
import { computeStats, type CreatorStats } from "./scoring.ts"
import { newTrackingCode, postShortcode } from "./model.ts"

export const creatorsStore = () => createCreatorsStore(rawQuery)

/** Who is calling (read routes). Mutating routes call requireRole first, then this for the id. */
export function sessionUser(request: NextRequest): { ok: true; userId: string } | { ok: false; res: NextResponse } {
  const auth = authorizeUser(request, request.nextUrl.searchParams.get("userId"))
  if (!auth.ok) return { ok: false, res: NextResponse.json({ error: auth.error }, { status: auth.status }) }
  if (!/^\d+$/.test(auth.userId)) return { ok: false, res: NextResponse.json({ error: "Please sign in again." }, { status: 401 }) }
  return { ok: true, userId: auth.userId }
}

/** Missing tables become a setup message; other errors are logged without request data. */
export function creatorsFailure(tag: string, e: unknown) {
  const msg = (e as Error)?.message || ""
  console.error(`[creators] ${tag}:`, msg.slice(0, 200))
  const missing = /creator_(profiles|campaigns|collabs|submissions|payouts|clicks)/.test(msg) && /does not exist/.test(msg)
  return NextResponse.json({ error: missing ? "Celra Creators is not set up yet (run migration 70)." : "Something went wrong. Please try again." }, { status: missing ? 503 : 500 })
}

export const encryptUpi = (upi: string) => encryptToken(upi)
export function decryptUpi(enc: string | null): string | null {
  if (!enc) return null
  try {
    return decryptToken(enc)
  } catch {
    return null
  }
}

export const trackingCode = () => newTrackingCode((n) => crypto.randomBytes(n))

/** Reads the creator's own profile and recent posts with their own token. */
export async function readOwnStats(userId: string): Promise<{ ok: true; stats: CreatorStats; username: string; pictureUrl: string | null; media: { permalink?: string }[] } | { ok: false; error: string }> {
  try {
    const snap = await getProvider().fetchOwnProfile(userId)
    const stats = computeStats(snap.followersCount, snap.mediaCount, snap.media)
    return { ok: true, stats, username: snap.username, pictureUrl: snap.profilePictureUrl ?? null, media: snap.media }
  } catch (e) {
    if (e instanceof LookupError) {
      if (e.code === "reconnect_required") return { ok: false, error: "Reconnect your Instagram account, then try again." }
      if (e.code === "rate_limited") return { ok: false, error: "Instagram asked us to slow down. Try again in a few minutes." }
    }
    console.error("[creators] stats:", ((e as Error)?.message || "").slice(0, 200))
    return { ok: false, error: "Could not read your Instagram stats right now. Try again later." }
  }
}

/** True when the post link is one of the creator's own recent posts. */
export async function verifyOwnPost(userId: string, postUrl: string): Promise<boolean> {
  const code = postShortcode(postUrl)
  if (!code) return false
  const r = await readOwnStats(userId)
  return r.ok && r.media.some((m) => postShortcode(m.permalink) === code)
}

/** Storage path for one draft: inside the creator's own folder. */
export const draftPath = (creatorId: string, collabId: string, ext: string) => `${creatorId}/${collabId.replace(/[^a-f0-9-]/gi, "")}/${crypto.randomUUID()}.${ext}`
