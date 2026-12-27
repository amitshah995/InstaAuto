-- Growth A / feature 2: outbound queue with per-account pacing.
-- Used by lib/outbound/queue.ts (enqueue, token bucket) and lib/outbound/worker.ts (/api/cron/outbound).
-- Idempotent: safe to run more than once. Until it runs, every send goes out inline exactly as before.
CREATE TABLE IF NOT EXISTS outbound_queue (
  id               BIGSERIAL PRIMARY KEY,
  user_id          BIGINT NOT NULL,
  kind             TEXT NOT NULL,                       -- dm | private_reply | public_reply (also the pacing bucket)
  idempotency_key  TEXT NOT NULL,                       -- one per (account, recipient, trigger event)
  psid             TEXT,
  comment_id       TEXT,
  payload          JSONB NOT NULL,                      -- content to send + logging hints, never a token
  status           TEXT NOT NULL DEFAULT 'queued',      -- queued | processing | sent | failed | expired | cancelled
  attempts         INT NOT NULL DEFAULT 0,
  run_after        TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at       TIMESTAMPTZ NOT NULL,                -- Meta window: 24h / ad window for DMs, 7 days (minus margin) for private replies
  locked_at        TIMESTAMPTZ,
  last_error       TEXT,
  drop_reason      TEXT,                                -- why it was not sent (expired, cancelled, Meta refused...)
  automation_id    TEXT,
  rewind_run_id    BIGINT,                              -- set for jobs created by Rewind (migration 42)
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at          TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS outbound_queue_idem_idx ON outbound_queue (idempotency_key);
CREATE INDEX IF NOT EXISTS outbound_queue_due_idx ON outbound_queue (run_after, id) WHERE status IN ('queued','processing');
CREATE INDEX IF NOT EXISTS outbound_queue_user_idx ON outbound_queue (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS outbound_queue_rewind_idx ON outbound_queue (rewind_run_id) WHERE rewind_run_id IS NOT NULL;

-- One token bucket per account and kind of send. tokens may be negative: a pause after a Meta rate-limit error.
CREATE TABLE IF NOT EXISTS outbound_buckets (
  user_id     BIGINT NOT NULL,
  bucket      TEXT NOT NULL,
  tokens      DOUBLE PRECISION NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, bucket)
);
