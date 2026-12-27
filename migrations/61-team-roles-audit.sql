-- Agency mode: teammate roles + audit log. Idempotent: safe to run more than once.
-- Roles: owner (the account itself, never stored here), admin, editor, viewer, agent (inbox only).
-- Safe default for EXISTING teammates: before this migration every teammate had full access except team management,
-- so they become 'admin' (ADD COLUMN ... DEFAULT backfills existing rows). New teammates then default to 'editor'.
ALTER TABLE team_members ADD COLUMN IF NOT EXISTS role text NOT NULL DEFAULT 'admin';
ALTER TABLE team_members ALTER COLUMN role SET DEFAULT 'editor';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'team_members_role_check') THEN
    ALTER TABLE team_members ADD CONSTRAINT team_members_role_check CHECK (role IN ('admin','editor','viewer','agent'));
  END IF;
END $$;

-- The role an invite link grants when it is accepted.
ALTER TABLE team_invites ADD COLUMN IF NOT EXISTS role text NOT NULL DEFAULT 'editor';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'team_invites_role_check') THEN
    ALTER TABLE team_invites ADD CONSTRAINT team_invites_role_check CHECK (role IN ('admin','editor','viewer','agent'));
  END IF;
END $$;

-- Who did what inside an account: role changes, invites, removals, API token creation/revocation, automation toggles.
CREATE TABLE IF NOT EXISTS audit_events (
  id         bigserial PRIMARY KEY,
  account_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  actor_id   bigint,
  action     text NOT NULL,
  target     text,
  meta       jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_events_account_idx ON audit_events (account_id, created_at DESC);
