/**
 * Owner-defined products for "Payment link" DM blocks. Pure (no I/O), so every rule here is unit-tested.
 *
 * Who calls this:
 *  - app/api/payments/products (validates what the owner types in Settings > Products & payments)
 *  - lib/payments/service.ts (builds the Razorpay request and the DM card at send time)
 *  - lib/agent/goals.ts / lib/agent/tools.ts (the AI agent may only pick a product_key from this list)
 * Why: a product is the ONLY thing a payment link can be made from. Amounts are never typed into a rule, a flow or by the
 * model, so nobody can make Celra ask for an amount the owner did not set.
 */
import { MAX_AMOUNT_INR, MIN_AMOUNT_INR, toPaise } from "./payment-link-request.ts"

export const MAX_PRODUCTS_PER_USER = 50
export const PRODUCT_NAME_MAX = 80
export const PRODUCT_DESC_MAX = 300
export const PRODUCT_KEY_RE = /^[a-z0-9][a-z0-9_-]{1,39}$/

export interface Product {
  key: string
  name: string
  amountPaise: number
  description: string
  active: boolean
}

/** "Hair Care Course (Hindi)" -> "hair-care-course-hindi". Owners never type keys; the API derives one from the name. */
export function productKeyFrom(name: string): string {
  const base = String(name || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32)
    .replace(/-+$/g, "")
  return base.length >= 2 ? base : `product-${base || "x"}`.slice(0, 32)
}

/** Picks a key that is not taken yet ("course", "course-2", ...). */
export function uniqueProductKey(name: string, taken: Iterable<string>): string {
  const used = new Set(taken)
  const base = productKeyFrom(name)
  if (!used.has(base)) return base
  for (let i = 2; i < 1000; i++) {
    const k = `${base.slice(0, 36)}-${i}`
    if (!used.has(k)) return k
  }
  return `${base.slice(0, 28)}-${Date.now().toString(36)}`
}

export type ProductInput = { ok: true; name: string; amountPaise: number; description: string; active: boolean } | { ok: false; error: string }

/** Validates one product from the dashboard. Amount is in rupees (max 2 decimals). */
export function sanitizeProductInput(raw: any): ProductInput {
  const name = typeof raw?.name === "string" ? raw.name.replace(/\s+/g, " ").trim() : ""
  if (!name) return { ok: false, error: "Give the product a name." }
  if (name.length > PRODUCT_NAME_MAX) return { ok: false, error: `Keep the name under ${PRODUCT_NAME_MAX} characters.` }
  const amountPaise = toPaise(raw?.amountInr)
  if (amountPaise === null) return { ok: false, error: `Enter a price between ₹${MIN_AMOUNT_INR} and ₹${MAX_AMOUNT_INR.toLocaleString("en-IN")} (up to 2 decimals).` }
  const description = typeof raw?.description === "string" ? raw.description.replace(/\s+/g, " ").trim().slice(0, PRODUCT_DESC_MAX) : ""
  return { ok: true, name, amountPaise, description, active: raw?.active !== false }
}

export const isProductKey = (v: unknown): v is string => typeof v === "string" && PRODUCT_KEY_RE.test(v)

/** "₹499" / "₹1,299.50" for DMs and the dashboard. */
export function formatInr(paise: number): string {
  const rupees = paise / 100
  return `₹${rupees.toLocaleString("en-IN", { minimumFractionDigits: Number.isInteger(rupees) ? 0 : 2, maximumFractionDigits: 2 })}`
}
