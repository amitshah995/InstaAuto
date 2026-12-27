-- Growth A / feature 1: who owns each Instagram conversation (Meta Business AI, another app, or Celra).
-- Read by lib/handover/store.ts. Idempotent: safe to run more than once. Run in the Supabase SQL editor.
-- Until this runs, Celra behaves exactly as before (the helpers fail open and log nothing).
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS thread_owner        TEXT;        -- us | other | idle | NULL (unknown)
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS thread_owner_app_id TEXT;        -- app id from the handover event, if any
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS thread_owner_source TEXT;        -- pass | take | release | standby | messaging | admin_handoff | send_error
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS thread_owner_at     TIMESTAMPTZ;
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS handoff_reason      TEXT;        -- purchase_intent | payment_received | human_requested | other

CREATE INDEX IF NOT EXISTS conversations_thread_owner_idx ON conversations (user_id) WHERE thread_owner = 'other';
