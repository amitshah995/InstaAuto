/**
 * POST /api/studio/jobs: start an AI image or video.
 *  image: { kind: "image", prompt, aspect }
 *  video: { kind: "video", prompt, seconds, source: { jobId } | { path }, consent: true }
 *         The source must be one of the user's own Studio images or their own upload, and the user confirms they own it
 *         and that anyone shown agreed. Prompts are checked before any money is spent. Monthly limits apply.
 */
import { type NextRequest, NextResponse } from "next/server"
import { requireRole } from "@/lib/roles/require-role"
import { sessionUser } from "@/lib/creators/service"
import { FalError, falConfigured, submit } from "@/lib/studio/fal"
import { ASPECTS, VIDEO_SECONDS, checkPrompt, imageInput, imageModel, monthlyLimits, videoInput, videoModel, type Aspect } from "@/lib/studio/model"
import { overLimit } from "@/lib/rate-limit"
import { ownedSourceUrl, publicJob, studioStore } from "@/lib/studio/service"

export async function POST(request: NextRequest) {
  const role = await requireRole(request, "content.write")
  if (!role.ok) return role.res
  const u = sessionUser(request)
  if (!u.ok) return u.res
  if (!falConfigured()) return NextResponse.json({ error: "AI images and videos are not set up on this server yet (FAL_KEY)." }, { status: 503 })
  const body = await request.json().catch(() => ({}))
  const kind = body?.kind === "video" ? "video" : body?.kind === "image" ? "image" : null
  if (!kind) return NextResponse.json({ error: "Choose image or video." }, { status: 400 })
  const p = checkPrompt(String(body?.prompt ?? ""))
  if (!p.ok) return NextResponse.json({ error: p.error }, { status: 400 })
  if (overLimit(`studio:${u.userId}`, 20, 10 * 60_000)) return NextResponse.json({ error: "Too many requests. Wait a few minutes." }, { status: 429 })
  try {
    const store = studioStore()
    const limit = monthlyLimits()[kind]
    if ((await store.countThisMonth(u.userId, kind)) >= limit) return NextResponse.json({ error: `You have used this month's ${kind} limit (${limit}).` }, { status: 429 })

    let model: string, input: Record<string, unknown>
    if (kind === "image") {
      const aspect: Aspect = (ASPECTS as readonly string[]).includes(body?.aspect) ? body.aspect : "4:5"
      model = imageModel()
      input = imageInput(p.prompt, aspect)
    } else {
      if (body?.consent !== true) return NextResponse.json({ error: "Confirm that you own the picture and anyone in it agreed." }, { status: 400 })
      const src = await ownedSourceUrl(u.userId, body?.source ?? {})
      if (!src) return NextResponse.json({ error: "Pick one of your Studio images or upload your own picture first." }, { status: 400 })
      const seconds = (VIDEO_SECONDS as readonly number[]).includes(Number(body?.seconds)) ? Number(body.seconds) : 5
      model = videoModel()
      input = videoInput(p.prompt, src, seconds)
    }
    const id = await store.create(u.userId, { kind, model, prompt: p.prompt, input })
    try {
      await store.setSubmitted(u.userId, id, await submit(model, input))
    } catch (e) {
      await store.finish(u.userId, id, { ok: false, error: "The AI service did not accept the request. Please try again." })
      console.error("[studio] submit:", e instanceof FalError ? `${e.kind} ${e.message}` : "unknown")
      return NextResponse.json({ error: "The AI service did not accept the request. Please try again." }, { status: 502 })
    }
    const job = await store.get(u.userId, id)
    return NextResponse.json({ ok: true, job: job ? publicJob(job) : null })
  } catch (e) {
    console.error("[studio] jobs POST:", ((e as Error)?.message || "").slice(0, 200))
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 })
  }
}
