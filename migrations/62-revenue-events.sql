-- Revenue attribution: one row per payment, with what produced it. Idempotent: safe to run more than once.
-- Written by lib/revenue/record.ts (recordAttributedRevenue): from the payment-links branch on `payment.paid`, and
-- from "Mark as paid" on a contact. payment_id is UNIQUE so a retried webhook can never count a payment twice.
-- Money is integer paise (bigint); currency is ISO 4217, INR by default. Never floats.
CREATE TABLE IF NOT EXISTS revenue_events (
  id            bigserial PRIMARY KEY,
  user_id       bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  contact_id    uuid,
  igsid         text,
  payment_id    text NOT NULL UNIQUE,
  amount_paise  bigint NOT NULL CHECK (amount_paise > 0 AND amount_paise <= 100000000000),
  currency      text NOT NULL DEFAULT 'INR' CHECK (currency ~ '^[A-Z]{3}$'),
  automation_id uuid,
  media_id      text,
  source        text,                       -- first-touch source, e.g. "ref:diwali" (contacts.custom_fields.source)
  source_kind   text NOT NULL DEFAULT 'direct' CHECK (source_kind IN ('ad','ref','comment','ai_agent','dm','direct')),
  method        text NOT NULL DEFAULT 'razorpay' CHECK (method IN ('razorpay','manual','other')),
  note          text,
  created_by    bigint,
  paid_at       timestamptz NOT NULL DEFAULT now(),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS revenue_events_user_paid_idx ON revenue_events (user_id, paid_at DESC);
CREATE INDEX IF NOT EXISTS revenue_events_user_auto_idx ON revenue_events (user_id, automation_id) WHERE automation_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS revenue_events_user_media_idx ON revenue_events (user_id, media_id) WHERE media_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS revenue_events_contact_idx ON revenue_events (user_id, contact_id) WHERE contact_id IS NOT NULL;
