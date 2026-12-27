-- Payment links in DMs with the OWNER's own Razorpay account. Idempotent: safe to run more than once.
-- Used by lib/payments/store.ts (every query filters on user_id). Secrets are stored encrypted by lib/token-crypto
-- (enc:v1:...) and are never returned to the browser. Feature switch: PAYMENT_LINKS_ENABLED=1 (off by default).

-- The owner's Razorpay API key id + secret (to create links) and the webhook secret (to verify payment_link.paid).
CREATE TABLE IF NOT EXISTS payment_settings (
  user_id                     BIGINT PRIMARY KEY,
  razorpay_key_id             TEXT,                 -- rzp_live_... / rzp_test_... (not secret; shown masked)
  razorpay_key_secret_enc     TEXT,                 -- encrypted
  razorpay_webhook_secret_enc TEXT,                 -- encrypted
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Products the owner sells. A payment link can only be created from one of these (the amount always comes from here).
CREATE TABLE IF NOT EXISTS payment_products (
  id           BIGSERIAL PRIMARY KEY,
  user_id      BIGINT NOT NULL,
  product_key  TEXT NOT NULL,                       -- derived from the name, e.g. "hair-care-course"
  name         TEXT NOT NULL,
  amount_paise INT NOT NULL CHECK (amount_paise >= 100 AND amount_paise <= 50000000),
  description  TEXT NOT NULL DEFAULT '',
  active       BOOLEAN NOT NULL DEFAULT TRUE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, product_key)
);

-- One row per link sent to one person. reference_id (sent to Razorpay) ties the payment back to the contact (igsid) and
-- the automation / flow / agent conversation that sent it.
CREATE TABLE IF NOT EXISTS payment_links (
  id                  BIGSERIAL PRIMARY KEY,
  user_id             BIGINT NOT NULL,
  igsid               TEXT NOT NULL,
  product_key         TEXT NOT NULL,
  product_name        TEXT NOT NULL DEFAULT '',
  amount_paise        INT NOT NULL,
  source              TEXT NOT NULL DEFAULT 'rule',     -- rule | flow | agent
  automation_id       TEXT,
  media_id            TEXT,
  block_id            TEXT,
  reference_id        TEXT NOT NULL,
  razorpay_link_id    TEXT,
  short_url           TEXT,
  status              TEXT NOT NULL DEFAULT 'creating', -- creating | created | failed | paid
  razorpay_payment_id TEXT,
  amount_paid_paise   INT,
  error               TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  paid_at             TIMESTAMPTZ,
  UNIQUE (user_id, reference_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS payment_links_rzp_uniq ON payment_links (user_id, razorpay_link_id) WHERE razorpay_link_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS payment_links_user_idx ON payment_links (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS payment_links_contact_idx ON payment_links (user_id, igsid);
