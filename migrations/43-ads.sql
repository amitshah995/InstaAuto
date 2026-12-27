-- Growth A / feature 4: Click-to-Instagram-Direct ads.
-- Read and written by lib/ads/store.ts. Idempotent: safe to run more than once.
-- Meta (changelog, Sep 28 2026): a chat started from a Click-to-Direct ad may stay open up to 7 days, counted from the
-- person's first message after clicking. We store that end time per conversation.
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS ad_id                TEXT;
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS ad_title             TEXT;
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS ad_referral_at       TIMESTAMPTZ;
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS ad_window_expires_at TIMESTAMPTZ;
