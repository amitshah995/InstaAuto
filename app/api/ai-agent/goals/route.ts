/**
 * /api/ai-agent/goals: the agent's goal (account default + per-Reel override), booking page and the one follow-up.
 *  GET -> { settings: { goal, bookingUrl, followupEnabled, followupDelayMin, followupText }, reels: [...], products: [...], paymentsReady }
 *  PUT -> { goal?, bookingUrl?, followupEnabled?, followupDelayMin?, followupText?, reels?: [{ mediaId, goal|null, productKey|null }] }
 * Who calls it: components/ai-agent/GoalSettings.tsx (Setup > step 3). Scoped to the session user (lib/agent/goals-store.ts).
 */
import { type NextRequest, NextResponse } from "next/server"
import { rawQuery } from "@/lib/supabase-server"
import { agentUser } from "@/lib/agent/api"
import { createGoalsStore } from "@/lib/agent/goals-store"
import { FOLLOWUP_TEXT_MAX, clampFollowupDelay, cleanBookingUrl, isGoal } from "@/lib/agent/goals"
import { paymentSetupState } from "@/lib/payments/service"
import { isProductKey } from "@/lib/payments/products"
import { requireRole } from "@/lib/roles/require-role"

const notSetup = () => NextResponse.json({ error: "Agent goals are not set up yet (run migration 52)." }, { status: 500 })

export async function GET(request: NextRequest) {
  const u = agentUser(request)
  if (!u.ok) return u.res
  try {
    const gs = createGoalsStore(rawQuery)
    const [settings, reels, pay] = await Promise.all([gs.getSettings(u.userId), gs.listReelGoals(u.userId), paymentSetupState(u.userId).catch(() => null)])
    return NextResponse.json({ settings, reels, products: pay?.products ?? [], paymentsReady: !!pay?.ready })
  } catch (e) {
    console.error("[ai-agent] goals GET:", (e as Error)?.message?.slice(0, 160))
    return notSetup()
  }
}

export async function PUT(request: NextRequest) {
  const role = await requireRole(request, "ai_agent.write") // agency roles (lib/roles/matrix.ts)
  if (!role.ok) return role.res
  const body = await request.json().catch(() => ({}))
  const u = agentUser(request, body?.userId)
  if (!u.ok) return u.res
  try {
    const gs = createGoalsStore(rawQuery)
    const cur = await gs.getSettings(u.userId)
    const next = { ...cur }
    if (body.goal !== undefined) {
      if (!isGoal(body.goal)) return NextResponse.json({ error: "Unknown goal" }, { status: 400 })
      next.goal = body.goal
    }
    if (body.bookingUrl !== undefined) {
      const raw = typeof body.bookingUrl === "string" ? body.bookingUrl.trim() : ""
      const url = raw ? cleanBookingUrl(raw) : null
      if (raw && !url) return NextResponse.json({ error: "Use a full https:// booking page address." }, { status: 400 })
      next.bookingUrl = url
    }
    if (typeof body.followupEnabled === "boolean") next.followupEnabled = body.followupEnabled
    if (body.followupDelayMin !== undefined) next.followupDelayMin = clampFollowupDelay(body.followupDelayMin)
    if (typeof body.followupText === "string") next.followupText = body.followupText.replace(/\s+/g, " ").trim().slice(0, FOLLOWUP_TEXT_MAX)
    if (next.goal === "book_appointment" && !next.bookingUrl) return NextResponse.json({ error: "Add your booking page address for the Book appointment goal." }, { status: 400 })
    await gs.saveSettings(u.userId, next)
    if (Array.isArray(body.reels)) {
      for (const r of body.reels.slice(0, 100)) {
        if (typeof r?.mediaId !== "string" || !/^\d{5,40}$/.test(r.mediaId)) continue
        const goal = r.goal === null || r.goal === "" ? null : isGoal(r.goal) ? r.goal : null
        const productKey = goal === "sell_product" && isProductKey(r.productKey) ? r.productKey : null
        if (goal === "book_appointment" && !next.bookingUrl) return NextResponse.json({ error: "Add your booking page address first." }, { status: 400 })
        await gs.setReelGoal(u.userId, r.mediaId, goal, productKey)
      }
    }
    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error("[ai-agent] goals PUT:", (e as Error)?.message?.slice(0, 160))
    return notSetup()
  }
}
