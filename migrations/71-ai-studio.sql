-- Celra AI Studio: AI scripts, and image / video jobs run on fal.ai. Idempotent: safe to run more than once.
-- Who writes it: lib/studio/store.ts (every query scoped by user_id). Outputs are copied into the public
-- "studio-media" storage bucket under the owner's folder, so they do not depend on the provider's links.
-- RLS on with no policies, as in 70-creators.sql.

CREATE TABLE IF NOT EXISTS studio_jobs (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind               text NOT NULL CHECK (kind IN ('image','video')),
  model              text NOT NULL,
  prompt             text NOT NULL CHECK (char_length(prompt) BETWEEN 3 AND 2000),
  input              jsonb NOT NULL DEFAULT '{}'::jsonb,       -- aspect ratio, source image, duration
  status             text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed')),
  provider_request_id text,
  status_url         text,
  response_url       text,
  output_paths       text[] NOT NULL DEFAULT '{}',             -- inside the studio-media bucket: <userId>/<jobId>/<n>.<ext>
  error              text,
  saved              boolean NOT NULL DEFAULT false,           -- kept in the library
  caption            text NOT NULL DEFAULT '' CHECK (char_length(caption) <= 2200),
  created_at         timestamptz NOT NULL DEFAULT now(),
  finished_at        timestamptz
);
CREATE INDEX IF NOT EXISTS studio_jobs_user_idx ON studio_jobs (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS studio_jobs_open_idx ON studio_jobs (status) WHERE status IN ('queued','running');
ALTER TABLE studio_jobs ENABLE ROW LEVEL SECURITY;

-- Saved AI scripts (hook, script, shot list, caption).
CREATE TABLE IF NOT EXISTS studio_scripts (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  topic              text NOT NULL CHECK (char_length(topic) BETWEEN 3 AND 300),
  language           text NOT NULL DEFAULT 'en' CHECK (language IN ('en','hinglish','hi')),
  body               jsonb NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS studio_scripts_user_idx ON studio_scripts (user_id, created_at DESC);
ALTER TABLE studio_scripts ENABLE ROW LEVEL SECURITY;
