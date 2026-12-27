// Real-Postgres checks (PGlite, WASM) for Growth A migrations 40-43 and the outbound queue SQL.
// Skipped unless QA_PGLITE_DIR points at a folder where `npm i @electric-sql/pglite@0.3.14` was run (outside the repo,
// same convention as tests/qa-rag-pglite.test.ts). Who runs it: developers/QA. Why: the token bucket and job claiming are
// single SQL statements whose correctness cannot be shown by the pure tests alone.
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { CLAIM_JOBS_SQL, ENQUEUE_SQL, TAKE_TOKEN_SQL } from "../lib/outbound/sql.ts"

const dir = process.env.QA_PGLITE_DIR
const skip = dir ? false : "set QA_PGLITE_DIR to a folder with @electric-sql/pglite installed to run the SQL tests"
const mig = (n: string) => fs.readFileSync(path.join(import.meta.dirname, "../migrations", n), "utf8")

async function boot() {
  const { PGlite } = await import(pathToFileURL(path.join(dir!, "node_modules/@electric-sql/pglite/dist/index.js")).href)
  const db = await PGlite.create()
  const q = async (text: string, values: any[] = []) => (await db.query(text, values)).rows as any[]
  // Minimal base tables the migrations alter (shape from scripts/01-create-tables.sql).
  await db.exec(`
    CREATE TABLE users (id BIGINT PRIMARY KEY, username TEXT, access_token TEXT);
    CREATE TABLE conversations (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), user_id BIGINT NOT NULL, recipient_id BIGINT NOT NULL,
      recipient_username TEXT NOT NULL, last_message_at TIMESTAMPTZ DEFAULT now());
    CREATE TABLE automations (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), user_id BIGINT NOT NULL);
  `)
  for (const f of fs.readdirSync(path.join(import.meta.dirname, "../migrations")).filter((n) => /^4\d-/.test(n)).sort()) {
    await db.exec(mig(f))
    await db.exec(mig(f)) // idempotent: running twice must not fail
  }
  return { db, q }
}

test("migrations 40-49 run twice; token bucket spends at most capacity, then refuses", { skip }, async () => {
  const { db, q } = await boot()
  let taken = 0
  for (let i = 0; i < 25; i++) taken += (await q(TAKE_TOKEN_SQL, [1, "dm", 17, 200 / 3600, 1])).length
  assert.equal(taken, 17)
  // Another account and another bucket are independent.
  assert.equal((await q(TAKE_TOKEN_SQL, [2, "dm", 17, 200 / 3600, 1])).length, 1)
  assert.equal((await q(TAKE_TOKEN_SQL, [1, "private_reply", 42, 500 / 3600, 1])).length, 1)
  // Refill: pretend the last update was 60s ago at 1 token/s.
  await q(`UPDATE outbound_buckets SET tokens = 0, updated_at = now() - interval '60 seconds' WHERE user_id=1 AND bucket='dm'`)
  let refilled = 0
  for (let i = 0; i < 100; i++) refilled += (await q(TAKE_TOKEN_SQL, [1, "dm", 17, 1, 1])).length
  assert.equal(refilled, 17) // capped at capacity, not 60
  // Debt (pause) blocks.
  await q(`UPDATE outbound_buckets SET tokens = -50, updated_at = now() WHERE user_id=2 AND bucket='dm'`)
  assert.equal((await q(TAKE_TOKEN_SQL, [2, "dm", 17, 1, 1])).length, 0)
  await db.close()
})

test("enqueue is idempotent per key; claim takes only due jobs once", { skip }, async () => {
  const { db, q } = await boot()
  const exp = new Date(Date.now() + 3600_000).toISOString()
  const now = new Date().toISOString()
  const later = new Date(Date.now() + 600_000).toISOString()
  assert.equal((await q(ENQUEUE_SQL, [1, "private_reply", "k1", "p1", "c1", "{}", exp, now, null, null])).length, 1)
  assert.equal((await q(ENQUEUE_SQL, [1, "private_reply", "k1", "p1", "c1", "{}", exp, now, null, null])).length, 0)
  await q(ENQUEUE_SQL, [1, "dm", "k2", "p2", null, "{}", exp, later, null, null])
  const first = await q(CLAIM_JOBS_SQL, [10])
  assert.deepEqual(first.map((r) => r.comment_id), ["c1"])
  assert.equal(first[0].attempts, 1)
  assert.equal((await q(CLAIM_JOBS_SQL, [10])).length, 0) // processing, not stale yet
  await q(`UPDATE outbound_queue SET locked_at = now() - interval '6 minutes' WHERE idempotency_key='k1'`)
  assert.equal((await q(CLAIM_JOBS_SQL, [10])).length, 1) // stale lock is reclaimed
  await db.close()
})

test("thread owner, ad window and rewind columns exist after migrations", { skip }, async () => {
  const { db, q } = await boot()
  const cols = (await q(`SELECT column_name FROM information_schema.columns WHERE table_name='conversations'`)).map((r) => r.column_name)
  for (const c of ["thread_owner", "thread_owner_source", "handoff_reason", "ad_id", "ad_window_expires_at"]) assert.ok(cols.includes(c), c)
  const tables = (await q(`SELECT table_name FROM information_schema.tables WHERE table_schema='public'`)).map((r) => r.table_name)
  for (const t of ["outbound_queue", "outbound_buckets", "rewind_runs"]) assert.ok(tables.includes(t), t)
  // Only one running Rewind per automation.
  const ins = `INSERT INTO rewind_runs (user_id, automation_id, since) VALUES (1, 'a1', now())`
  await q(ins)
  await assert.rejects(q(ins))
  await q(`UPDATE rewind_runs SET status='done'`)
  await q(ins)
  await db.close()
})
