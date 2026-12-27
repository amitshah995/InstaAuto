-- AI Sales Agent goals + one automatic follow-up. Idempotent: safe to run more than once. Run after migration 31.
-- Used by lib/agent/goals-store.ts (every per-account query filters on user_id; the cron's due-list is the one documented
-- cross-account read, bounded by LIMIT, and each row is then handled with user_id first).

-- Account defaults (Settings): goal, booking page, follow-up on/off, delay and text.
ALTER TABLE agent_settings ADD COLUMN IF NOT EXISTS goal               TEXT NOT NULL DEFAULT 'collect_whatsapp';
ALTER TABLE agent_settings ADD COLUMN IF NOT EXISTS booking_url        TEXT;
ALTER TABLE agent_settings ADD COLUMN IF NOT EXISTS followup_enabled   BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE agent_settings ADD COLUMN IF NOT EXISTS followup_delay_min INT NOT NULL DEFAULT 180;
ALTER TABLE agent_settings ADD COLUMN IF NOT EXISTS followup_text      TEXT NOT NULL DEFAULT '';

-- Per-Reel override (null = use the account default).
ALTER TABLE media_knowledge ADD COLUMN IF NOT EXISTS goal             TEXT;
ALTER TABLE media_knowledge ADD COLUMN IF NOT EXISTS goal_product_key TEXT;

-- Per conversation: which goal it pursued and how far it got (started | link_sent | reached), plus the follow-up schedule.
ALTER TABLE agent_conversations ADD COLUMN IF NOT EXISTS goal             TEXT;
ALTER TABLE agent_conversations ADD COLUMN IF NOT EXISTS goal_status      TEXT NOT NULL DEFAULT 'started';
ALTER TABLE agent_conversations ADD COLUMN IF NOT EXISTS goal_reached_at  TIMESTAMPTZ;
ALTER TABLE agent_conversations ADD COLUMN IF NOT EXISTS followup_due_at  TIMESTAMPTZ;
ALTER TABLE agent_conversations ADD COLUMN IF NOT EXISTS followup_set_at  TIMESTAMPTZ;
ALTER TABLE agent_conversations ADD COLUMN IF NOT EXISTS followup_sent_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS agent_conversations_followup_due_idx ON agent_conversations (followup_due_at) WHERE followup_due_at IS NOT NULL AND followup_sent_at IS NULL;
CREATE INDEX IF NOT EXISTS agent_conversations_goal_idx ON agent_conversations (user_id, goal, goal_status);
