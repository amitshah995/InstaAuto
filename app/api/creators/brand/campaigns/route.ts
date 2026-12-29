/**
 * /api/creators/brand/campaigns (brand side of Celra Creators)
 *  GET  -> { campaigns } this account's campaigns with collaboration counts by status
 *  POST -> create a campaign (starts as a draft). Body: see sanitizeCampaign in lib/creators/model.ts.
 */
import { type NextRequest, NextResponse } from "next/server"
import { requireRole } from "@/lib/roles/require-role"
import { sanitizeCampaign } from "@/lib/creators/model"
import { creatorsFailure, creatorsStore, sessionUser } from "@/lib/creators/service"

export async function GET(request: NextRequest) {
  const u = sessionUser(request)
  if (!u.ok) return u.res
  try {
    return NextResponse.json({ campaigns: await creatorsStore().listBrandCampaigns(u.userId) })
  } catch (e) {
    return creatorsFailure("brand campaigns GET", e)
  }
}

export async function POST(request: NextRequest) {
  const role = await requireRole(request, "content.write")
  if (!role.ok) return role.res
  const u = sessionUser(request)
  if (!u.ok) return u.res
  const c = sanitizeCampaign(await request.json().catch(() => ({})))
  if (!c.ok) return NextResponse.json({ error: c.error }, { status: 400 })
  try {
    const store = creatorsStore()
    if ((await store.listBrandCampaigns(u.userId)).length >= 100) return NextResponse.json({ error: "You can have up to 100 campaigns." }, { status: 400 })
    return NextResponse.json({ ok: true, id: await store.createCampaign(u.userId, c.value) })
  } catch (e) {
    return creatorsFailure("brand campaigns POST", e)
  }
}
