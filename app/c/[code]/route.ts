/**
 * GET /c/<code>: a creator's tracked link. Counts the click (no IP stored) and sends the visitor to the brand's page
 * with UTM tags (utm_source=instagram, utm_medium=creator, utm_content=<code>). Unknown or inactive codes go home.
 */
import { type NextRequest, NextResponse } from "next/server"
import { isTrackingCode, trackedDestination } from "@/lib/creators/model"
import { creatorsStore } from "@/lib/creators/service"

export async function GET(request: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params
  const home = new URL("/", request.url)
  if (!isTrackingCode(code)) return NextResponse.redirect(home, 302)
  try {
    const store = creatorsStore()
    const d = await store.destinationForCode(code)
    const to = d ? trackedDestination(d.landingUrl, d.title, code) : null
    if (!d || !to) return NextResponse.redirect(home, 302)
    // Link previews and bots should not count as clicks.
    const ua = request.headers.get("user-agent") || ""
    if (!/bot|crawler|spider|preview|facebookexternalhit|whatsapp|slackbot|telegram/i.test(ua)) await store.addClick(d.collabId).catch(() => {})
    return NextResponse.redirect(to, { status: 302, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer-when-downgrade" } })
  } catch {
    return NextResponse.redirect(home, 302)
  }
}
