/**
 * /api/payments/products: the owner's products for "Payment link" DM blocks and the AI agent's send_payment_link tool.
 *  GET    -> { products }
 *  POST   -> { name, amountInr, description?, active? } create (the key is derived from the name)
 *  PUT    -> { key, name, amountInr, description?, active? } update
 *  DELETE -> ?key=
 * Who calls it: components/payments/ProductsPaymentsPanel.tsx and components/blocks/BlockPicker.tsx (read only).
 * Every query is scoped to the session user (lib/payments/store.ts).
 */
import { type NextRequest, NextResponse } from "next/server"
import { paymentsFailure, paymentsUser } from "@/lib/payments/api"
import { paymentsStore } from "@/lib/payments/service"
import { MAX_PRODUCTS_PER_USER, isProductKey, sanitizeProductInput, uniqueProductKey } from "@/lib/payments/products"
import { requireRole } from "@/lib/roles/require-role"

export async function GET(request: NextRequest) {
  const u = paymentsUser(request)
  if (!u.ok) return u.res
  try {
    return NextResponse.json({ products: await paymentsStore().listProducts(u.userId) })
  } catch (e) {
    return paymentsFailure("products GET", e)
  }
}

export async function POST(request: NextRequest) {
  const role = await requireRole(request, "settings.manage") // agency roles (lib/roles/matrix.ts)
  if (!role.ok) return role.res
  const body = await request.json().catch(() => ({}))
  const u = paymentsUser(request, { claimed: body?.userId })
  if (!u.ok) return u.res
  const p = sanitizeProductInput(body)
  if (!p.ok) return NextResponse.json({ error: p.error }, { status: 400 })
  try {
    const store = paymentsStore()
    const existing = await store.listProducts(u.userId)
    if (existing.length >= MAX_PRODUCTS_PER_USER) return NextResponse.json({ error: `You can add up to ${MAX_PRODUCTS_PER_USER} products.` }, { status: 400 })
    const key = uniqueProductKey(p.name, existing.map((x) => x.key))
    await store.insertProduct(u.userId, { key, name: p.name, amountPaise: p.amountPaise, description: p.description, active: p.active })
    return NextResponse.json({ ok: true, key })
  } catch (e) {
    return paymentsFailure("products POST", e)
  }
}

export async function PUT(request: NextRequest) {
  const role = await requireRole(request, "settings.manage") // agency roles (lib/roles/matrix.ts)
  if (!role.ok) return role.res
  const body = await request.json().catch(() => ({}))
  const u = paymentsUser(request, { claimed: body?.userId })
  if (!u.ok) return u.res
  if (!isProductKey(body?.key)) return NextResponse.json({ error: "Unknown product" }, { status: 400 })
  const p = sanitizeProductInput(body)
  if (!p.ok) return NextResponse.json({ error: p.error }, { status: 400 })
  try {
    const ok = await paymentsStore().updateProduct(u.userId, { key: body.key, name: p.name, amountPaise: p.amountPaise, description: p.description, active: p.active })
    return ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Unknown product" }, { status: 404 })
  } catch (e) {
    return paymentsFailure("products PUT", e)
  }
}

export async function DELETE(request: NextRequest) {
  const role = await requireRole(request, "settings.manage") // agency roles (lib/roles/matrix.ts)
  if (!role.ok) return role.res
  const u = paymentsUser(request)
  if (!u.ok) return u.res
  const key = request.nextUrl.searchParams.get("key")
  if (!isProductKey(key)) return NextResponse.json({ error: "Unknown product" }, { status: 400 })
  try {
    await paymentsStore().deleteProduct(u.userId, key)
    return NextResponse.json({ ok: true })
  } catch (e) {
    return paymentsFailure("products DELETE", e)
  }
}
