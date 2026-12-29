// Real-SQL checks for Celra AI Studio (lib/studio/store.ts) on a throwaway Postgres with migration 71 applied.
// Skipped unless QA_PG_HOST is set (same convention as tests/creators-store-pg.test.ts).
import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { createStudioStore } from "../lib/studio/store.ts"

const host = process.env.QA_PG_HOST
const skip = host ? false : "set QA_PG_HOST (and QA_PG_PORT) to run the real-SQL tests"

test("studio store on real Postgres: tenant scoping, finish once, monthly counts", { skip }, async () => {
  const require = createRequire(import.meta.url)
  const { Pool } = require("pg")
  const pool = new Pool({ host, port: Number(process.env.QA_PG_PORT || 5432), user: process.env.QA_PG_USER || "postgres", database: process.env.QA_PG_DB || "postgres" })
  const q = async (text: string, values: any[] = []) => (await pool.query(text, values)).rows
  const s = createStudioStore(q as any)
  const A = 930001, B = 930002
  try {
    for (const id of [A, B]) await q(`INSERT INTO users (id) VALUES ($1) ON CONFLICT DO NOTHING`, [id])
    await q(`DELETE FROM studio_jobs WHERE user_id IN ($1,$2)`, [A, B])
    await q(`DELETE FROM studio_scripts WHERE user_id IN ($1,$2)`, [A, B])
    const id = await s.create(A, { kind: "image", model: "fal-ai/nano-banana-2", prompt: "a cup of chai", input: { aspect_ratio: "4:5" } })
    assert.equal(await s.get(B, id), null)
    assert.equal(await s.pollInfo(B, id), null)
    await s.setSubmitted(A, id, { requestId: "r1", statusUrl: "https://queue.fal.run/x/requests/r1/status", responseUrl: "https://queue.fal.run/x/requests/r1" })
    assert.deepEqual((await s.openJobs(A)), [id])
    assert.equal(await s.finish(B, id, { ok: true, paths: ["x"] }), false)
    assert.ok(await s.finish(A, id, { ok: true, paths: [`${A}/${id}/1.png`] }))
    assert.equal(await s.finish(A, id, { ok: false, error: "late" }), false, "a finished job stays finished")
    const j = await s.get(A, id)
    assert.equal(j?.status, "done")
    assert.equal(JSON.stringify(j).includes("queue.fal.run"), false, "provider URLs are not part of the job sent to the browser")
    assert.equal(await s.countThisMonth(A, "image"), 1)
    const failed = await s.create(A, { kind: "image", model: "m/x", prompt: "another one", input: {} })
    await s.finish(A, failed, { ok: false, error: "x" })
    assert.equal(await s.countThisMonth(A, "image"), 1, "failed jobs do not use the monthly limit")
    assert.equal(await s.update(B, id, { saved: true }), false)
    assert.ok(await s.update(A, id, { saved: true, caption: "Chai time" }))
    assert.equal((await s.list(A, { savedOnly: true })).length, 1)
    assert.equal((await s.list(B)).length, 0)
    assert.equal(await s.remove(B, id), null)
    assert.deepEqual(await s.remove(A, id), [`${A}/${id}/1.png`])
    const sid = await s.saveScript(A, "chai", "hinglish", { hook: "x" })
    assert.equal(await s.deleteScript(B, sid), false)
    assert.equal((await s.listScripts(A)).length, 1)
    assert.ok(await s.deleteScript(A, sid))
  } finally {
    await q(`DELETE FROM studio_jobs WHERE user_id IN ($1,$2)`, [A, B]).catch(() => {})
    await pool.end()
  }
})
