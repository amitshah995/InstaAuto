-- Document (PDF) blocks in DMs. Idempotent: safe to run more than once. Used by lib/documents/store.ts (every query filters on
-- user_id). Files live in the public Supabase Storage bucket "dm-documents" under "<user_id>/<uuid>.pdf" (created by the app
-- with a 25 MB limit and application/pdf only). A row is 'pending' until the server has checked the uploaded bytes.
CREATE TABLE IF NOT EXISTS dm_documents (
  id           BIGSERIAL PRIMARY KEY,
  user_id      BIGINT NOT NULL,
  doc_key      TEXT NOT NULL,
  title        TEXT NOT NULL,
  storage_path TEXT NOT NULL,
  size_bytes   BIGINT NOT NULL DEFAULT 0,
  status       TEXT NOT NULL DEFAULT 'pending',   -- pending | ready
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, doc_key),
  UNIQUE (user_id, storage_path)
);
CREATE INDEX IF NOT EXISTS dm_documents_user_idx ON dm_documents (user_id, created_at DESC);
