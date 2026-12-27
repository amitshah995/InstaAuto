/**
 * SQL used by the outbound queue, kept in one import-free file so tests/growth-sql-pglite.test.ts can run the exact same
 * statements against a real Postgres. Who calls this: lib/outbound/queue.ts and lib/outbound/worker.ts.
 */

/**
 * Spends $5 tokens from bucket ($1 user, $2 kind) atomically. $3 capacity, $4 refill per second. Same math as tryTake()
 * in lib/outbound/pacing.ts. Returns one row when the tokens were taken, none when the bucket is short.
 */
export const TAKE_TOKEN_SQL = `INSERT INTO outbound_buckets (user_id, bucket, tokens, updated_at) VALUES ($1, $2, $3::float8 - $5::float8, now())
ON CONFLICT (user_id, bucket) DO UPDATE
  SET tokens = LEAST($3::float8, outbound_buckets.tokens + GREATEST(0, EXTRACT(EPOCH FROM now() - outbound_buckets.updated_at)) * $4::float8) - $5::float8,
      updated_at = now()
  WHERE LEAST($3::float8, outbound_buckets.tokens + GREATEST(0, EXTRACT(EPOCH FROM now() - outbound_buckets.updated_at)) * $4::float8) >= $5::float8
RETURNING tokens`

/** Claims up to $1 due jobs (or ones stuck in processing for 5 minutes) without blocking other workers. */
export const CLAIM_JOBS_SQL = `UPDATE outbound_queue SET status='processing', locked_at=now(), attempts=attempts+1, updated_at=now()
 WHERE id IN (
   SELECT id FROM outbound_queue
    WHERE (status='queued' AND run_after <= now())
       OR (status='processing' AND locked_at < now() - interval '5 minutes')
    ORDER BY run_after, id LIMIT $1 FOR UPDATE SKIP LOCKED)
 RETURNING id, user_id, kind, psid, comment_id, payload, attempts, expires_at, automation_id, rewind_run_id`

/** Inserts one job unless its idempotency key exists. Returns the id when inserted. */
export const ENQUEUE_SQL = `INSERT INTO outbound_queue (user_id, kind, idempotency_key, psid, comment_id, payload, expires_at, run_after, automation_id, rewind_run_id)
VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
ON CONFLICT (idempotency_key) DO NOTHING RETURNING id`
