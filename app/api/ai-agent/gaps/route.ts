/**
 * /api/ai-agent/gaps: "Unanswered questions" (Knowledge tab).
 *  GET  -> { gaps: [{ id, mediaId, reelTitle, question, count, lastSeen }], reels: [{ mediaId, title }] }
 *  POST -> { id, answer, mediaId? }  Add answer: appends an FAQ (the stored, PII-scrubbed question + the owner's answer) to
 *          that Reel's knowledge and re-indexes it through the RAG ingest. A gap without a Reel needs mediaId.
 *  PUT  -> { id, action: "dismiss" }
 * Who calls it: components/ai-agent/UnansweredQuestions.tsx. Every query is scoped to the session user.
 */
import { type NextRequest, NextResponse } from "next/server"
import { rawQuery } from "@/lib/supabase-server"
import { agentUser, failure, rateAllowed, tooManyResponse } from "@/lib/agent/api"
import { createAgentStore } from "@/lib/agent/store"
import { createGapsStore } from "@/lib/agent/gaps-store"
import { reindexReel } from "@/lib/agent/rag/service"
import { requireRole } from "@/lib/roles/require-role"

const notSetup = () => NextResponse.json({ error: "Unanswered questions are not set up yet (run migration 53)." }, { status: 500 })

export async function GET(request: NextRequest) {
  const u = agentUser(request)
  if (!u.ok) return u.res
  try {
    const [rows, knowledge] = await Promise.all([createGapsStore(rawQuery).listOpen(u.userId, 50), createAgentStore(rawQuery).listKnowledge(u.userId)])
    const titles = new Map(knowledge.map((k) => [k.mediaId, k.title || k.mediaId]))
    return NextResponse.json({
      gaps: rows.map((r: any) => ({ id: Number(r.id), mediaId: r.media_id || null, reelTitle: r.media_id ? titles.get(r.media_id) ?? null : null, question: r.question, count: Number(r.count) || 1, lastSeen: r.last_seen })),
      reels: knowledge.map((k) => ({ mediaId: k.mediaId, title: k.title || k.mediaId })),
    })
  } catch (e) {
    if (/agent_knowledge_gaps/.test((e as Error)?.message || "")) return notSetup()
    return failure("gaps GET", e)
  }
}

export async function POST(request: NextRequest) {
  const role = await requireRole(request, "ai_agent.write") // agency roles (lib/roles/matrix.ts)
  if (!role.ok) return role.res
  const body = await request.json().catch(() => ({}))
  const u = agentUser(request, body?.userId)
  if (!u.ok) return u.res
  if (!rateAllowed(u.userId, "gap-answer", 20)) return tooManyResponse()
  const id = Number(body?.id)
  const answer = typeof body?.answer === "string" ? body.answer.replace(/\s+/g, " ").trim().slice(0, 800) : ""
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "Unknown question" }, { status: 400 })
  if (!answer) return NextResponse.json({ error: "Write the answer first." }, { status: 400 })
  try {
    const gaps = createGapsStore(rawQuery)
    const gap = await gaps.get(u.userId, id)
    if (!gap) return NextResponse.json({ error: "Unknown question" }, { status: 404 })
    const mediaId = gap.media_id || (typeof body?.mediaId === "string" && /^\d{5,40}$/.test(body.mediaId) ? body.mediaId : "")
    if (!mediaId) return NextResponse.json({ error: "Choose the Reel this answer belongs to." }, { status: 400 })
    const store = createAgentStore(rawQuery)
    const k = (await store.listKnowledge(u.userId)).find((x) => x.mediaId === mediaId)
    if (!k) return NextResponse.json({ error: "Add knowledge for that Reel first (Setup, step 2)." }, { status: 400 })
    if (k.faqs.length >= 20) return NextResponse.json({ error: "This Reel already has 20 FAQs. Edit one in Setup instead." }, { status: 400 })
    const question = String(gap.question || "").slice(0, 300)
    const faqs = [...k.faqs, { q: question, a: answer }]
    const next = { mediaId: k.mediaId, title: k.title, caption: k.caption, offer: k.offer, faqs }
    await store.upsertKnowledge(u.userId, next, k.active)
    let indexed = false
    try {
      const results = await reindexReel(u.userId, next)
      indexed = results.every((r) => r.status === "ready")
    } catch { /* the FAQ is saved; the agent still reads it from the whole knowledge */ }
    await gaps.setStatus(u.userId, id, "answered")
    return NextResponse.json({ ok: true, indexed })
  } catch (e) {
    if (/agent_knowledge_gaps/.test((e as Error)?.message || "")) return notSetup()
    return failure("gaps POST", e)
  }
}

export async function PUT(request: NextRequest) {
  const role = await requireRole(request, "ai_agent.write") // agency roles (lib/roles/matrix.ts)
  if (!role.ok) return role.res
  const body = await request.json().catch(() => ({}))
  const u = agentUser(request, body?.userId)
  if (!u.ok) return u.res
  const id = Number(body?.id)
  if (!Number.isInteger(id) || id <= 0 || body?.action !== "dismiss") return NextResponse.json({ error: "Unknown request" }, { status: 400 })
  try {
    const ok = await createGapsStore(rawQuery).setStatus(u.userId, id, "dismissed")
    return ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Unknown question" }, { status: 404 })
  } catch (e) {
    if (/agent_knowledge_gaps/.test((e as Error)?.message || "")) return notSetup()
    return failure("gaps PUT", e)
  }
}
