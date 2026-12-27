# Growth release: setup checklist

This release adds RAG for the AI Sales Agent and 12 features: Meta AI handover, sending queue and pacing,
Rewind, Click-to-Direct ad trigger, payment links, PDF documents, AI agent goals and follow-up, unanswered
questions, MCP server, agency roles and audit log, revenue attribution.

Nothing here has been tested against live Instagram, Razorpay or OpenAI. Merge with the feature flags off,
then turn features on one at a time.

## 1. Supabase migrations (run in this order, each is safe to re-run)

1. `migrations/32-agent-rag.sql` (needs the `vector` extension, which the file creates)
2. `migrations/40-thread-control.sql`
3. `migrations/41-outbound-queue.sql`
4. `migrations/42-rewind.sql`
5. `migrations/43-ads.sql`
6. `migrations/50-payment-links.sql`
7. `migrations/51-dm-documents.sql`
8. `migrations/52-agent-goals-followups.sql`
9. `migrations/53-agent-knowledge-gaps.sql`
10. `migrations/60-api-tokens.sql`
11. `migrations/61-team-roles-audit.sql` (existing teammates become admin, owner stays owner)
12. `migrations/62-revenue-events.sql`

Migrations 30 and 31 must already be applied.

## 2. Vercel environment variables (set them yourself, never paste keys in chat)

Required for the new features:

- `OPENAI_API_KEY`: embeddings for RAG. Without it the agent falls back to keyword search.
- `CRON_SECRET`: already used; the new cron routes require it.
- `TOKEN_ENCRYPTION_KEY`: already set; payments refuse to save Razorpay keys without it.

Optional:

- `PAYMENT_LINKS_ENABLED=1`: turns on payment links (off by default).
- `OUTBOUND_DM_PER_HOUR` (default 200), `OUTBOUND_PRIVATE_REPLY_PER_HOUR` (default 500, hard cap 700),
  `OUTBOUND_PUBLIC_REPLY_PER_HOUR` (default 60).
- `META_APP_ID`: falls back to `INSTAGRAM_APP_ID`.
- `AGENT_RAG=0` turns retrieval off; `AGENT_RAG_MIN_SIMILARITY` (default 0.28).

Redeploy after changing variables.

## 3. External pinger (Vercel Hobby runs crons only once a day)

Use a free cron service and call these with `Authorization: Bearer <CRON_SECRET>`:

| URL | How often |
|---|---|
| `/api/cron/outbound` | every minute (drains the sending queue and Rewind) |
| `/api/cron/agent-followups` | every 5 to 15 minutes |

Without the pinger, queued DMs can wait up to a day, and any whose 24-hour window closes are dropped.

## 4. Meta app dashboard

- Subscribe the webhook fields `messaging_handover` and `standby`.
- `live_comments` and the referral field, if not done yet.

## 5. Supabase storage

- Public bucket `dm-documents` for PDFs (the code tries to create it). PDFs are public at unguessable URLs.

## 6. Owner setup inside Celra

- AI Sales Agent > Knowledge: press Re-index on existing Reels, try Search test.
- Settings > Products & payments: own Razorpay keys, webhook URL `/api/payments/webhook/<userId>` in Razorpay.
- Settings > API & MCP: create a token to connect Claude Desktop or Claude Code.

## Open decisions before enabling for customers

- Payment links: a queue retry can create a second Razorpay link; revenue is not re-recorded if recording fails
  after the link is marked paid; "Mark as paid" can double count with a webhook payment.
- Read-only routes (payment links, products, documents) are visible to inbox-only teammates.
- A viewer's MCP token can read one contact's email and phone at a time.
- Only rule replies, story replies and Rewind are paced; flows and AI replies are not yet.
- Rewind and the 7-day ad window should be tried on a real account with a small batch first.
