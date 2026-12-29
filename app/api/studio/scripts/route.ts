/**
 * /api/studio/scripts
 *  POST   -> { topic, business?, audience?, offer?, seconds?, language?, keyword? } writes and saves an AI Reel script
 *  DELETE -> ?id= removes a saved script
 */
import { type NextRequest, NextResponse } from "next/server"
import { requireRole } from "@/lib/roles/require-role"
import { cleanText } from "@/lib/creators/model"
import { sessionUser } from "@/lib/creators/service"
import { AiJsonError } from "@/lib/ai/claude-json"
import { writeScript, type ScriptLanguage } from "@/lib/studio/ai"
import { overLimit } from "@/lib/rate-limit"
import { studioStore } from "@/lib/studio/service"

export const maxDuration = 60

export async function POST(request: NextRequest) {
  const role = await requireRole(request, "content.write")
  if (!role.ok) return role.res
  const u = sessionUser(request)
  if (!u.ok) return u.res
  if (!process.env.ANTHROPIC_API_KEY) return NextResponse.json({ error: "AI scripts are not set up on this server (ANTHROPIC_API_KEY)." }, { status: 503 })
  if (overLimit(`script:${u.userId}`, 20, 60 * 60_000)) return NextResponse.json({ error: "You have written a lot of scripts this hour. Try again later." }, { status: 429 })
  const b = await request.json().catch(() => ({}))
  const topic = cleanText(b?.topic, 300)
  if (topic.length < 3) return NextResponse.json({ error: "Write the Reel topic first." }, { status: 400 })
  const language: ScriptLanguage = b?.language === "hi" || b?.language === "hinglish" ? b.language : "en"
  const seconds = [15, 30, 45, 60].includes(Number(b?.seconds)) ? Number(b.seconds) : 30
  try {
    const script = await writeScript({
      topic, business: cleanText(b?.business, 300), audience: cleanText(b?.audience, 200), offer: cleanText(b?.offer, 300),
      seconds, language, keyword: cleanText(b?.keyword, 15).toUpperCase(),
    })
    const id = await studioStore().saveScript(u.userId, topic, language, script)
    return NextResponse.json({ id, script })
  } catch (e) {
    console.error("[studio] script:", e instanceof AiJsonError ? `${e.kind} ${e.message}` : ((e as Error)?.message || "").slice(0, 160))
    return NextResponse.json({ error: "Could not write the script right now. Please try again." }, { status: 502 })
  }
}

export async function DELETE(request: NextRequest) {
  const role = await requireRole(request, "content.write")
  if (!role.ok) return role.res
  const u = sessionUser(request)
  if (!u.ok) return u.res
  const id = request.nextUrl.searchParams.get("id") || ""
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Unknown script" }, { status: 400 })
  try {
    return (await studioStore().deleteScript(u.userId, id)) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Unknown script" }, { status: 404 })
  } catch {
    return NextResponse.json({ error: "Something went wrong." }, { status: 500 })
  }
}
