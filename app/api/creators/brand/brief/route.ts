/**
 * POST /api/creators/brand/brief: AI draft of a campaign brief from the brand's own words.
 * Body: { brandName, product, goal, audience, tone, mustSay }. The brand edits the result before saving.
 */
import { type NextRequest, NextResponse } from "next/server"
import { requireRole } from "@/lib/roles/require-role"
import { cleanText } from "@/lib/creators/model"
import { draftBrief } from "@/lib/creators/ai"
import { AiJsonError } from "@/lib/ai/claude-json"
import { overLimit } from "@/lib/rate-limit"
import { sessionUser } from "@/lib/creators/service"

export const maxDuration = 60

export async function POST(request: NextRequest) {
  const role = await requireRole(request, "content.write")
  if (!role.ok) return role.res
  const u = sessionUser(request)
  if (!u.ok) return u.res
  if (!process.env.ANTHROPIC_API_KEY) return NextResponse.json({ error: "AI drafts are not set up on this server (ANTHROPIC_API_KEY)." }, { status: 503 })
  if (overLimit(`brief:${u.userId}`, 15, 60 * 60_000)) return NextResponse.json({ error: "You have drafted a lot of briefs this hour. Try again later." }, { status: 429 })
  const b = await request.json().catch(() => ({}))
  const product = cleanText(b?.product, 600)
  if (product.length < 10) return NextResponse.json({ error: "Describe the product in a sentence or two first." }, { status: 400 })
  try {
    const brief = await draftBrief({
      brandName: cleanText(b?.brandName, 80), product, goal: cleanText(b?.goal, 40),
      audience: cleanText(b?.audience, 300), tone: cleanText(b?.tone, 100), mustSay: cleanText(b?.mustSay, 600),
    })
    return NextResponse.json({ brief })
  } catch (e) {
    console.error("[creators] brief:", e instanceof AiJsonError ? `${e.kind} ${e.message}` : "unknown")
    return NextResponse.json({ error: "Could not draft the brief right now. Please try again." }, { status: 502 })
  }
}
