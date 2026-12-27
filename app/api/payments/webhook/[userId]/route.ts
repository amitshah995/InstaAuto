/**
 * POST /api/payments/webhook/<userId>  (the OWNER's Razorpay account -> Celra)
 * The owner adds this URL in their Razorpay dashboard (Webhooks, event payment_link.paid) with a secret they also save in
 * Settings > Products & payments. Verification and idempotency are in lib/payments/service.ts handlePaidWebhook:
 * HMAC-SHA256 over the RAW body with that owner's secret (constant time), then the link is marked paid at most once.
 * Docs: https://razorpay.com/docs/webhooks/payment-links/ and https://razorpay.com/docs/webhooks/validate-test/
 * Who calls it: Razorpay only. No session; the signature is the authentication.
 */
import { type NextRequest, NextResponse } from "next/server"
import { handlePaidWebhook } from "@/lib/payments/service"

export const dynamic = "force-dynamic"

export async function POST(request: NextRequest, { params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params
  // Raw text first: the signature covers the exact bytes. 256 KB is far above any Razorpay event.
  const raw = await request.text().catch(() => "")
  if (!raw || raw.length > 262_144) return NextResponse.json({ error: "Bad request" }, { status: 400 })
  try {
    const out = await handlePaidWebhook(String(userId || ""), raw, request.headers.get("x-razorpay-signature"))
    return NextResponse.json(out.body, { status: out.status })
  } catch (e) {
    // 500 lets Razorpay retry; the paid mark is idempotent so a retry cannot double-count.
    console.error("[payments] webhook failed:", (e as Error)?.message?.slice(0, 120))
    return NextResponse.json({ error: "Processing failed" }, { status: 500 })
  }
}
