/**
 * GET /api/payments/links: the 50 most recent payment links of the session user (product, amount, status, when), for the
 * "Recent payment links" list in Settings > Products & payments. No Instagram ids, no Razorpay ids, no URLs are returned.
 * Who calls it: components/payments/ProductsPaymentsPanel.tsx.
 */
import { type NextRequest, NextResponse } from "next/server"
import { paymentsFailure, paymentsUser } from "@/lib/payments/api"
import { paymentsStore } from "@/lib/payments/service"

export async function GET(request: NextRequest) {
  const u = paymentsUser(request)
  if (!u.ok) return u.res
  try {
    const rows = await paymentsStore().listLinks(u.userId, 50)
    return NextResponse.json({
      links: rows.map((r: any) => ({ id: Number(r.id), product: r.product_name || r.product_key, amountPaise: Number(r.amount_paise) || 0, source: r.source, status: r.status, createdAt: r.created_at, paidAt: r.paid_at })),
    })
  } catch (e) {
    return paymentsFailure("links GET", e)
  }
}
