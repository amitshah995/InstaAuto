/**
 * Database access for products, the owner's Razorpay keys and payment links. Every statement is scoped by user_id ($1),
 * and the query function is injected so tests check that rule without a database (tests/payments-owner.test.ts).
 *
 * Who calls this: lib/payments/service.ts and the app/api/payments/* routes (each builds it with rawQuery).
 * Secrets: key_secret and webhook_secret are stored encrypted (lib/token-crypto, done by the caller) and are only read
 * by getSecrets(), which the server uses to call Razorpay or verify a webhook. No method returns them to a route that
 * answers the browser: getPublicSettings() returns booleans and a masked key id.
 */
import type { Product } from "./products.ts"
import { maskKeyId } from "./owner-link.ts"

export type QueryFn = <T = any>(text: string, values?: any[]) => Promise<T[]>

const rowToProduct = (r: any): Product => ({
  key: String(r.product_key),
  name: String(r.name ?? ""),
  amountPaise: Number(r.amount_paise) || 0,
  description: String(r.description ?? ""),
  active: r.active !== false,
})

export function createPaymentsStore(q: QueryFn) {
  return {
    async listProducts(userId: string | number, activeOnly = false): Promise<Product[]> {
      const rows = await q(
        `SELECT product_key, name, amount_paise, description, active FROM payment_products WHERE user_id = $1 AND ($2::boolean = FALSE OR active = TRUE) ORDER BY created_at ASC LIMIT 100`,
        [userId, activeOnly],
      )
      return rows.map(rowToProduct)
    },
    async getProduct(userId: string | number, key: string): Promise<Product | null> {
      const rows = await q(`SELECT product_key, name, amount_paise, description, active FROM payment_products WHERE user_id = $1 AND product_key = $2`, [userId, key])
      return rows[0] ? rowToProduct(rows[0]) : null
    },
    async countProducts(userId: string | number): Promise<number> {
      const rows = await q<{ n: string }>(`SELECT count(*)::text AS n FROM payment_products WHERE user_id = $1`, [userId])
      return Number(rows[0]?.n) || 0
    },
    async insertProduct(userId: string | number, p: Product) {
      await q(
        `INSERT INTO payment_products (user_id, product_key, name, amount_paise, description, active) VALUES ($1,$2,$3,$4,$5,$6)`,
        [userId, p.key, p.name, p.amountPaise, p.description, p.active],
      )
    },
    async updateProduct(userId: string | number, p: Product): Promise<boolean> {
      const rows = await q(
        `UPDATE payment_products SET name=$3, amount_paise=$4, description=$5, active=$6, updated_at=now() WHERE user_id = $1 AND product_key = $2 RETURNING id`,
        [userId, p.key, p.name, p.amountPaise, p.description, p.active],
      )
      return rows.length > 0
    },
    async deleteProduct(userId: string | number, key: string) {
      await q(`DELETE FROM payment_products WHERE user_id = $1 AND product_key = $2`, [userId, key])
    },

    /** For the dashboard: never the secrets, only whether they are set and a masked key id. */
    async getPublicSettings(userId: string | number) {
      const rows = await q(`SELECT razorpay_key_id, razorpay_key_secret_enc IS NOT NULL AS has_secret, razorpay_webhook_secret_enc IS NOT NULL AS has_webhook FROM payment_settings WHERE user_id = $1`, [userId])
      const r = rows[0]
      return { keyIdMasked: maskKeyId(r?.razorpay_key_id), keysSet: !!r?.razorpay_key_id && r?.has_secret === true, webhookSecretSet: r?.has_webhook === true }
    },
    /** Server-only: encrypted values as stored. The caller decrypts them for one Razorpay call and drops them. */
    async getSecrets(userId: string | number): Promise<{ keyId: string | null; keySecretEnc: string | null; webhookSecretEnc: string | null }> {
      const rows = await q(`SELECT razorpay_key_id, razorpay_key_secret_enc, razorpay_webhook_secret_enc FROM payment_settings WHERE user_id = $1`, [userId])
      const r = rows[0]
      return { keyId: r?.razorpay_key_id ?? null, keySecretEnc: r?.razorpay_key_secret_enc ?? null, webhookSecretEnc: r?.razorpay_webhook_secret_enc ?? null }
    },
    /** null leaves a value as it is (so the owner can update one secret without retyping the other). */
    async saveSecrets(userId: string | number, p: { keyId: string | null; keySecretEnc: string | null; webhookSecretEnc: string | null }) {
      await q(
        `INSERT INTO payment_settings (user_id, razorpay_key_id, razorpay_key_secret_enc, razorpay_webhook_secret_enc) VALUES ($1,$2,$3,$4)
         ON CONFLICT (user_id) DO UPDATE SET
           razorpay_key_id = COALESCE($2, payment_settings.razorpay_key_id),
           razorpay_key_secret_enc = COALESCE($3, payment_settings.razorpay_key_secret_enc),
           razorpay_webhook_secret_enc = COALESCE($4, payment_settings.razorpay_webhook_secret_enc),
           updated_at = now()`,
        [userId, p.keyId, p.keySecretEnc, p.webhookSecretEnc],
      )
    },
    async clearSecrets(userId: string | number) {
      await q(`DELETE FROM payment_settings WHERE user_id = $1`, [userId])
    },

    /** Step 1 of a send: the row exists before Razorpay is called, so a paid webhook can always find it. */
    async insertLink(
      userId: string | number,
      p: { igsid: string; product: Product; source: string; automationId: string | null; mediaId: string | null; blockId: string | null; referenceId: string },
    ): Promise<number> {
      const rows = await q<{ id: number }>(
        `INSERT INTO payment_links (user_id, igsid, product_key, product_name, amount_paise, source, automation_id, media_id, block_id, reference_id, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'creating') RETURNING id`,
        [userId, p.igsid, p.product.key, p.product.name, p.product.amountPaise, p.source, p.automationId, p.mediaId, p.blockId, p.referenceId],
      )
      return Number(rows[0].id)
    },
    async setLinkCreated(userId: string | number, id: number, razorpayLinkId: string, shortUrl: string) {
      await q(`UPDATE payment_links SET status='created', razorpay_link_id=$3, short_url=$4 WHERE user_id = $1 AND id = $2 AND status = 'creating'`, [userId, id, razorpayLinkId, shortUrl])
    },
    async setLinkFailed(userId: string | number, id: number, error: string) {
      await q(`UPDATE payment_links SET status='failed', error=$3 WHERE user_id = $1 AND id = $2 AND status = 'creating'`, [userId, id, error.slice(0, 300)])
    },
    /**
     * Idempotent "paid": only the FIRST delivery of a webhook changes the row and gets it back; every retry or duplicate
     * gets nothing, so tags, lead status and the outbound event happen exactly once per link.
     */
    async markPaid(userId: string | number, p: { linkId: string; referenceId: string | null; paymentId: string | null; amountPaid: number | null }) {
      const rows = await q(
        `UPDATE payment_links SET status='paid', paid_at=now(), razorpay_payment_id=$4, amount_paid_paise=$5
          WHERE user_id = $1 AND (razorpay_link_id = $2 OR ($3::text IS NOT NULL AND reference_id = $3)) AND status <> 'paid'
          RETURNING id, igsid, product_key, product_name, amount_paise, source, automation_id, media_id`,
        [userId, p.linkId, p.referenceId, p.paymentId, p.amountPaid],
      )
      return rows[0] ?? null
    },
    async linkExists(userId: string | number, linkId: string, referenceId: string | null): Promise<boolean> {
      const rows = await q(`SELECT id FROM payment_links WHERE user_id = $1 AND (razorpay_link_id = $2 OR ($3::text IS NOT NULL AND reference_id = $3)) LIMIT 1`, [userId, linkId, referenceId])
      return rows.length > 0
    },
    async listLinks(userId: string | number, limit = 50) {
      return q(
        `SELECT id, igsid, product_key, product_name, amount_paise, source, status, created_at, paid_at FROM payment_links WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2`,
        [userId, Math.min(Math.max(1, limit), 200)],
      )
    },
    /** Lead status "customer" (score 100) on the contact. Creates the contact row if needed. */
    async markContactCustomer(userId: string | number, igsid: string) {
      await q(
        `INSERT INTO contacts (user_id, igsid, lead_status, lead_score, lead_updated_at) VALUES ($1,$2,'customer',100,now())
         ON CONFLICT (user_id, igsid) DO UPDATE SET lead_status='customer', lead_score=GREATEST(contacts.lead_score,100), lead_updated_at=now(), updated_at=now()`,
        [userId, igsid],
      )
    },
    /** Which rule a block belongs to (the rule editor cannot know the automation id before it is saved). */
    async findAutomationForBlock(userId: string | number, blockId: string): Promise<string | null> {
      const rows = await q(
        `SELECT id::text AS id FROM automations WHERE user_id = $1 AND (response_content::jsonb -> 'steps') @> $2::jsonb LIMIT 1`,
        [userId, JSON.stringify([{ block_id: blockId }])],
      )
      return rows[0]?.id ?? null
    },
  }
}

export type PaymentsStore = ReturnType<typeof createPaymentsStore>
