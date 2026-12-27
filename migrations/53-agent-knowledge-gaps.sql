-- AI Sales Agent "Unanswered questions": questions the agent could not answer from the owner's knowledge, grouped by a
-- normalized question per account and Reel, with a count and last seen. Idempotent. Used by lib/agent/gaps-store.ts (every
-- query filters on user_id). Questions are stored only after phone numbers, emails and links were replaced (lib/agent/gaps.ts).
CREATE TABLE IF NOT EXISTS agent_knowledge_gaps (
  id          BIGSERIAL PRIMARY KEY,
  user_id     BIGINT NOT NULL,
  media_id    TEXT NOT NULL DEFAULT '',            -- '' = no Reel (business-wide)
  norm_key    TEXT NOT NULL,                       -- grouping key (normalized, PII-scrubbed)
  question    TEXT NOT NULL,                       -- latest scrubbed sample shown to the owner
  reason      TEXT NOT NULL DEFAULT '',            -- handoff_unknown | no_relevant_passage | model_lacks_info
  count       INT NOT NULL DEFAULT 1,
  status      TEXT NOT NULL DEFAULT 'open',        -- open | answered | dismissed
  first_seen  TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, media_id, norm_key)
);
CREATE INDEX IF NOT EXISTS agent_knowledge_gaps_open_idx ON agent_knowledge_gaps (user_id, status, last_seen DESC);
