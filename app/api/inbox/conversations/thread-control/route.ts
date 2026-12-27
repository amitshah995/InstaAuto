/**
 * GET  /api/inbox/conversations/thread-control?conversationId=..  -> who owns the chat (Celra, Meta AI, idle) + whether
 *      Celra can call Meta's thread control API for this account.
 * POST /api/inbox/conversations/thread-control { conversationId, action: "take" | "hand_back" }
 *
 * Who calls this: components/inbox/ChatWindow.tsx ("Meta AI is handling this chat" banner, Take over / Hand back).
 * Why: see lib/handover/*. When the API is not available for the account (Instagram Login, the normal case), POST answers
 * 409 with the reason and changes nothing, so the UI never pretends it took a chat over.
 */
import { type NextRequest, NextResponse } from "next/server"
import { getSessionUserId } from "@/lib/auth"
import { getSupabaseServerClient } from "@/lib/supabase-server"
import { describeOwner } from "@/lib/handover/protocol"
import { getThreadState, saveThreadState } from "@/lib/handover/store"
import { callThreadControl, threadControlCapability } from "@/lib/handover/thread-control"
import { requireRole } from "@/lib/roles/require-role"

async function load(request: NextRequest, conversationId: string | null) {
  const userId = getSessionUserId(request)
  if (!userId) return { error: NextResponse.json({ error: "Not authenticated" }, { status: 401 }) }
  if (!conversationId) return { error: NextResponse.json({ error: "Missing conversationId" }, { status: 400 }) }
  const supabase = await getSupabaseServerClient()
  const { data: conv } = await supabase.from("conversations").select("id, recipient_id").eq("id", conversationId).eq("user_id", userId).single()
  if (!conv) return { error: NextResponse.json({ error: "Conversation not found" }, { status: 404 }) }
  const { data: user } = await supabase.from("users").select("*").eq("id", userId).single()
  return { userId, conv, user }
}

export async function GET(request: NextRequest) {
  const r = await load(request, request.nextUrl.searchParams.get("conversationId"))
  if ("error" in r) return r.error
  const state = await getThreadState(r.userId, String(r.conv.recipient_id))
  const cap = threadControlCapability(r.user)
  return NextResponse.json({
    owner: state.owner,
    source: state.source,
    handoffReason: state.handoffReason,
    message: describeOwner(state),
    canControl: cap.available,
    unavailableReason: cap.available ? null : cap.reason,
  })
}

export async function POST(request: NextRequest) {
  const role = await requireRole(request, "inbox.reply") // agency roles (lib/roles/matrix.ts)
  if (!role.ok) return role.res
  const body = await request.json().catch(() => ({}))
  const action = body?.action
  if (action !== "take" && action !== "hand_back") return NextResponse.json({ error: "Unknown action" }, { status: 400 })
  const r = await load(request, typeof body?.conversationId === "string" ? body.conversationId : null)
  if ("error" in r) return r.error
  const cap = threadControlCapability(r.user)
  if (!cap.available) return NextResponse.json({ error: cap.reason, canControl: false }, { status: 409 })
  const igsid = String(r.conv.recipient_id)
  const res = await callThreadControl(cap, igsid, action === "take" ? "take" : "pass_to_default")
  if (!res.ok) return NextResponse.json({ error: res.error || "Meta refused the request" }, { status: 502 })
  const prev = await getThreadState(r.userId, igsid)
  // take: we own it now. hand back: passed to the default app (Meta's own webhook will confirm the new owner).
  await saveThreadState(r.userId, igsid, {
    ...prev,
    owner: action === "take" ? "us" : "other",
    source: action === "take" ? "take" : "release",
    at: Date.now(),
  })
  return NextResponse.json({ ok: true, owner: action === "take" ? "us" : "other" })
}
