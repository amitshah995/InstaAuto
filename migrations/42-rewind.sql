-- Growth A / feature 3: Rewind (DM people who commented in the last 7 days, before the automation existed).
-- Used by lib/rewind/runner.ts. Jobs it creates live in outbound_queue (migration 41) with rewind_run_id set.
-- Idempotent: safe to run more than once.
CREATE TABLE IF NOT EXISTS rewind_runs (
  id                   BIGSERIAL PRIMARY KEY,
  user_id              BIGINT NOT NULL,
  automation_id        TEXT NOT NULL,
  status               TEXT NOT NULL DEFAULT 'running',   -- running | done | cancelled | failed
  media_ids            JSONB NOT NULL DEFAULT '[]',       -- posts to scan, newest first
  media_index          INT NOT NULL DEFAULT 0,
  cursor               TEXT,                              -- Graph paging cursor for the current post
  include_public_reply BOOLEAN NOT NULL DEFAULT FALSE,
  cap                  INT NOT NULL DEFAULT 500,
  scanned              INT NOT NULL DEFAULT 0,
  queued               INT NOT NULL DEFAULT 0,
  skipped              INT NOT NULL DEFAULT 0,
  skip_reasons         JSONB NOT NULL DEFAULT '{}',
  since                TIMESTAMPTZ NOT NULL,              -- oldest comment time considered
  note                 TEXT,
  locked_at            TIMESTAMPTZ,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at          TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS rewind_runs_user_idx ON rewind_runs (user_id, automation_id, created_at DESC);
-- At most one running Rewind per automation.
CREATE UNIQUE INDEX IF NOT EXISTS rewind_runs_one_running_idx ON rewind_runs (automation_id) WHERE status = 'running';
