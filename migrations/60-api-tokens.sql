-- Personal access tokens for the Celra API / remote MCP server (Settings > API & MCP).
-- Idempotent: safe to run more than once.
-- Only the SHA-256 hash of a token is stored; the token itself is shown to the person once and never again.
-- account_id = the workspace whose data the token can read; created_by = the person who made it (a teammate inside an
-- agency client's workspace, or the owner). A teammate's token stops working when they are removed from the team.
CREATE TABLE IF NOT EXISTS api_tokens (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id        bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_by        bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name              text NOT NULL,
  prefix            text NOT NULL,
  token_hash        text NOT NULL UNIQUE,
  scopes            text[] NOT NULL DEFAULT ARRAY['read']::text[],
  created_at        timestamptz NOT NULL DEFAULT now(),
  last_used_at      timestamptz,
  revoked_at        timestamptz,
  expires_at        timestamptz,
  -- Fixed one-minute rate-limit window, updated atomically on every MCP request.
  rate_window_start timestamptz NOT NULL DEFAULT now(),
  rate_count        integer NOT NULL DEFAULT 0,
  CHECK (scopes <@ ARRAY['read','write']::text[])
);
CREATE INDEX IF NOT EXISTS api_tokens_account_idx ON api_tokens (account_id, created_at DESC);
