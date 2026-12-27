/**
 * /api/payments/settings: the owner's Razorpay connection for "Payment link" DM blocks.
 *  GET    -> { enabled, keysSet, webhookSecretSet, keyIdMasked, products, ready, webhookUrl, encryptionReady }
 *  PUT    -> { keyId?, keySecret?, webhookSecret? }  (signed session only). Keys are checked against Razorpay, then stored
 *            encrypted. A field left empty keeps the stored value.
 *  DELETE -> removes the stored keys (signed session only).
 * Who calls it: components/payments/ProductsPaymentsPanel.tsx and the block pickers (setup prompt).
 * The secret and the webhook secret are NEVER returned, logged or echoed in errors.
 */
import { type NextRequest, NextResponse } from "next/server"
import { encryptToken, isEncrypted } from "@/lib/token-crypto"
import { getSiteUrl } from "@/lib/site"
import { paymentsFailure, paymentsUser } from "@/lib/payments/api"
import { ownerRazorpay, paymentSetupState, paymentsStore } from "@/lib/payments/service"
import { isPlausibleSecret, isRazorpayKeyId } from "@/lib/payments/owner-link"
import { requireRole } from "@/lib/roles/require-role"

/** Secrets may only be stored if TOKEN_ENCRYPTION_KEY is configured (encryptToken is a no-op without it). */
const encryptionReady = () => isEncrypted(encryptToken("probe-value"))

export async function GET(request: NextRequest) {
  const u = paymentsUser(request)
  if (!u.ok) return u.res
  try {
    const state = await paymentSetupState(u.userId)
    return NextResponse.json({ ...state, encryptionReady: encryptionReady(), webhookUrl: `${getSiteUrl().replace(/\/+$/, "")}/api/payments/webhook/${u.userId}` })
  } catch (e) {
    return paymentsFailure("settings GET", e)
  }
}

export async function PUT(request: NextRequest) {
  const role = await requireRole(request, "settings.manage") // agency roles (lib/roles/matrix.ts)
  if (!role.ok) return role.res
  const u = paymentsUser(request, { strict: true })
  if (!u.ok) return u.res
  const body = await request.json().catch(() => ({}))
  if (!encryptionReady()) return NextResponse.json({ error: "Secure key storage is not configured on this server yet. Ask the Celra admin to set it up." }, { status: 503 })
  const keyId = typeof body?.keyId === "string" && body.keyId.trim() ? body.keyId.trim() : null
  const keySecret = typeof body?.keySecret === "string" && body.keySecret.trim() ? body.keySecret.trim() : null
  const webhookSecret = typeof body?.webhookSecret === "string" && body.webhookSecret.trim() ? body.webhookSecret.trim() : null
  if (keyId && !isRazorpayKeyId(keyId)) return NextResponse.json({ error: "The Key Id should look like rzp_live_... or rzp_test_..." }, { status: 400 })
  if (keySecret && !isPlausibleSecret(keySecret)) return NextResponse.json({ error: "That Key Secret does not look right." }, { status: 400 })
  if (webhookSecret && !isPlausibleSecret(webhookSecret)) return NextResponse.json({ error: "Use a webhook secret of 8 to 128 characters without spaces." }, { status: 400 })
  if (!keyId && !keySecret && !webhookSecret) return NextResponse.json({ error: "Nothing to save." }, { status: 400 })
  if ((keyId && !keySecret) || (!keyId && keySecret)) return NextResponse.json({ error: "Enter the Key Id and the Key Secret together." }, { status: 400 })
  try {
    if (keyId && keySecret) {
      // Prove the pair works before storing it (a read-only call that creates nothing).
      const check = await ownerRazorpay({ keyId, keySecret }, "GET", "/payments?count=1")
      if (!check.ok) return NextResponse.json({ error: check.status === 401 ? "Razorpay did not accept these keys." : "Could not check the keys with Razorpay. Try again in a minute." }, { status: 400 })
    }
    await paymentsStore().saveSecrets(u.userId, {
      keyId,
      keySecretEnc: keySecret ? encryptToken(keySecret) : null,
      webhookSecretEnc: webhookSecret ? encryptToken(webhookSecret) : null,
    })
    return NextResponse.json({ ok: true })
  } catch (e) {
    return paymentsFailure("settings PUT", e)
  }
}

export async function DELETE(request: NextRequest) {
  const role = await requireRole(request, "settings.manage") // agency roles (lib/roles/matrix.ts)
  if (!role.ok) return role.res
  const u = paymentsUser(request, { strict: true })
  if (!u.ok) return u.res
  try {
    await paymentsStore().clearSecrets(u.userId)
    return NextResponse.json({ ok: true })
  } catch (e) {
    return paymentsFailure("settings DELETE", e)
  }
}
