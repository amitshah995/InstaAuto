/**
 * /api/creators/me: the signed-in account's creator profile (Celra Creators, creator side).
 *  GET  -> { profile | null, username }
 *  PUT  -> save the profile (niches, city, rates, UPI id). The UPI id is stored encrypted and never returned.
 *  POST -> { op: "refresh" } reads stats from the creator's OWN Instagram account; { op: "terms" } accepts the creator terms.
 * Who calls it: components/creators/CreatorPortal.tsx.
 */
import { type NextRequest, NextResponse } from "next/server"
import { requireRole } from "@/lib/roles/require-role"
import { getVerifiedSessionPayload } from "@/lib/auth"
import { sanitizeProfile } from "@/lib/creators/model"
import { creatorsFailure, creatorsStore, encryptUpi, readOwnStats, sessionUser } from "@/lib/creators/service"

export async function GET(request: NextRequest) {
  const u = sessionUser(request)
  if (!u.ok) return u.res
  try {
    const profile = await creatorsStore().getProfile(u.userId)
    return NextResponse.json({ profile, username: getVerifiedSessionPayload(request)?.u ?? null })
  } catch (e) {
    return creatorsFailure("me GET", e)
  }
}

export async function PUT(request: NextRequest) {
  const role = await requireRole(request, "content.write")
  if (!role.ok) return role.res
  const u = sessionUser(request)
  if (!u.ok) return u.res
  const body = await request.json().catch(() => ({}))
  const p = sanitizeProfile(body)
  if (!p.ok) return NextResponse.json({ error: p.error }, { status: 400 })
  try {
    const store = creatorsStore()
    const existing = await store.getProfile(u.userId)
    const username = existing?.username || getVerifiedSessionPayload(request)?.u || ""
    const upiEnc = p.value.payoutUpi === undefined ? undefined : p.value.payoutUpi === null ? null : encryptUpi(p.value.payoutUpi)
    await store.upsertProfile(u.userId, p.value, upiEnc, { username, pictureUrl: existing?.profilePictureUrl ?? null })
    // First save: read real stats once so brands never see an empty card. Failure here does not block saving.
    if (!existing?.statsUpdatedAt) {
      const r = await readOwnStats(u.userId)
      if (r.ok) await store.updateStats(u.userId, r.stats, { username: r.username || username, pictureUrl: r.pictureUrl })
    }
    return NextResponse.json({ ok: true, profile: await store.getProfile(u.userId) })
  } catch (e) {
    return creatorsFailure("me PUT", e)
  }
}

export async function POST(request: NextRequest) {
  const role = await requireRole(request, "content.write")
  if (!role.ok) return role.res
  const u = sessionUser(request)
  if (!u.ok) return u.res
  const body = await request.json().catch(() => ({}))
  try {
    const store = creatorsStore()
    const existing = await store.getProfile(u.userId)
    if (!existing) return NextResponse.json({ error: "Save your creator profile first." }, { status: 400 })
    if (body?.op === "terms") {
      await store.acceptTerms(u.userId)
      return NextResponse.json({ ok: true, profile: await store.getProfile(u.userId) })
    }
    if (body?.op === "refresh") {
      if (existing.statsUpdatedAt && Date.now() - +new Date(existing.statsUpdatedAt) < 10 * 60_000) {
        return NextResponse.json({ error: "Stats were updated in the last 10 minutes. Try again later." }, { status: 429 })
      }
      const r = await readOwnStats(u.userId)
      if (!r.ok) return NextResponse.json({ error: r.error }, { status: 502 })
      await store.updateStats(u.userId, r.stats, { username: r.username || existing.username, pictureUrl: r.pictureUrl })
      return NextResponse.json({ ok: true, profile: await store.getProfile(u.userId) })
    }
    return NextResponse.json({ error: "Unknown action" }, { status: 400 })
  } catch (e) {
    return creatorsFailure("me POST", e)
  }
}
