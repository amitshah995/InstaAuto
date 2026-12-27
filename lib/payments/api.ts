/**
 * Shared helpers for the app/api/payments/* routes (Settings > Products & payments).
 * Who calls this: those routes. Why: one place that decides who is calling, so no route forgets to scope by the session user.
 * strict=true accepts ONLY a signed session (never the legacy unsigned cookie): used for anything that writes Razorpay keys.
 */
import { type NextRequest, NextResponse } from "next/server"
import { authorizeUser, getVerifiedSessionUserId } from "@/lib/auth"

export function paymentsUser(request: NextRequest, opts: { strict?: boolean; claimed?: string | null } = {}): { ok: true; userId: string } | { ok: false; res: NextResponse } {
  if (opts.strict) {
    const uid = getVerifiedSessionUserId(request)
    return uid ? { ok: true, userId: uid } : { ok: false, res: NextResponse.json({ error: "Please sign in again to change payment keys." }, { status: 401 }) }
  }
  const auth = authorizeUser(request, opts.claimed ?? request.nextUrl.searchParams.get("userId"))
  return auth.ok ? { ok: true, userId: auth.userId } : { ok: false, res: NextResponse.json({ error: auth.error }, { status: auth.status }) }
}

/** Missing-table errors become a setup message; anything else is logged WITHOUT request data (bodies can hold keys). */
export function paymentsFailure(tag: string, e: unknown) {
  const msg = (e as Error)?.message || ""
  console.error(`[payments] ${tag}:`, msg.slice(0, 160))
  const missing = /payment_settings|payment_products|payment_links|dm_documents/.test(msg)
  return NextResponse.json({ error: missing ? "Products & payments is not set up yet (run migrations 50 and 51)." : "Something went wrong. Please try again." }, { status: 500 })
}
