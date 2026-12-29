/**
 * POST /api/creators/collabs/[id]: one step on a collaboration, by the brand or the creator.
 * Body: { action, agreedInr?, note?, postUrl? }. The state machine is lib/creators/model.ts (nextStatus), and the store
 * changes the row only if it is still in the status we read (no double steps). Sending a draft uses ./draft.
 *  brand:   accept_application, reject_application, approve_draft, request_changes, complete, cancel
 *  creator: accept_invite, decline_invite, withdraw, submit_post
 */
import { type NextRequest, NextResponse } from "next/server"
import { requireRole } from "@/lib/roles/require-role"
import { cleanPostUrl, cleanText, inrToPaise, isCollabAction, nextStatus, type Actor } from "@/lib/creators/model"
import { creatorsFailure, creatorsStore, sessionUser, trackingCode, verifyOwnPost } from "@/lib/creators/service"

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const role = await requireRole(request, "content.write")
  if (!role.ok) return role.res
  const u = sessionUser(request)
  if (!u.ok) return u.res
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Unknown collaboration" }, { status: 404 })
  const body = await request.json().catch(() => ({}))
  const action = body?.action
  if (!isCollabAction(action) || action === "submit_draft") return NextResponse.json({ error: "Unknown action" }, { status: 400 })
  try {
    const store = creatorsStore()
    const c = await store.getCollab(id)
    const actor: Actor | null = !c ? null : c.brandUserId === u.userId ? "brand" : c.creatorUserId === u.userId ? "creator" : null
    if (!c || !actor) return NextResponse.json({ error: "Unknown collaboration" }, { status: 404 })
    const step = nextStatus(action, actor, c.status)
    if (!step.ok) return NextResponse.json({ error: step.error }, { status: 409 })

    const patch: Parameters<typeof store.transition>[3] = {}
    if (action === "accept_application" || action === "accept_invite") {
      const agreed = inrToPaise(body?.agreedInr)
      if (!agreed.ok) return NextResponse.json({ error: agreed.error }, { status: 400 })
      patch.agreedPaise = actor === "brand" ? agreed.paise ?? c.quotePaise ?? c.campaign.payPaise : c.agreedPaise ?? c.campaign.payPaise
      patch.trackingCode = trackingCode()
    }
    if (action === "approve_draft" || action === "request_changes" || action === "reject_application" || action === "cancel") {
      const note = cleanText(body?.note, 1000)
      if (action === "request_changes" && !note) return NextResponse.json({ error: "Tell the creator what to change." }, { status: 400 })
      if (note) patch.brandNote = note
    }
    if (action === "submit_post") {
      const url = cleanPostUrl(body?.postUrl)
      if (!url) return NextResponse.json({ error: "Paste the link of your Instagram post or Reel (instagram.com/p/... or /reel/...)." }, { status: 400 })
      patch.postUrl = url
      patch.postVerified = await verifyOwnPost(u.userId, url)
    }

    let moved = await store.transition(id, c.status, step.to, patch)
    if (!moved && patch.trackingCode) moved = await store.transition(id, c.status, step.to, { ...patch, trackingCode: trackingCode() }) // rare code clash
    if (!moved) return NextResponse.json({ error: "This collaboration changed. Refresh and try again." }, { status: 409 })
    if (action === "approve_draft" || action === "request_changes") await store.reviewLatestSubmission(id, action === "approve_draft" ? "approved" : "changes_requested", patch.brandNote ?? "")
    return NextResponse.json({ ok: true, status: step.to, postVerified: patch.postVerified })
  } catch (e) {
    return creatorsFailure("collab action", e)
  }
}
