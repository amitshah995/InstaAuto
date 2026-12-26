// Unit tests for personal access tokens (lib/mcp/tokens.ts) and the token store SQL (lib/mcp/token-store.ts) with a fake query fn.
import test from "node:test"
import assert from "node:assert/strict"
import {
  generateToken, hashToken, hashesEqual, hasScope, looksLikeToken, normalizeScopes, parseBearer, verifyToken, TOKEN_PREFIX,
} from "../lib/mcp/tokens.ts"
import { authenticateToken, consumeRateLimit, createApiToken, revokeApiToken, listApiTokens } from "../lib/mcp/token-store.ts"

test("generateToken: prefix, length, hash and display prefix", () => {
  const t = generateToken()
  assert.ok(t.token.startsWith(TOKEN_PREFIX))
  assert.equal(t.token.length, TOKEN_PREFIX.length + 43)
  assert.equal(t.hash, hashToken(t.token))
  assert.match(t.hash, /^[0-9a-f]{64}$/)
  assert.ok(t.token.startsWith(t.prefix))
  assert.ok(t.prefix.length < t.token.length - 30, "prefix must not reveal most of the secret")
  assert.notEqual(generateToken().token, t.token)
})

test("generateToken is deterministic given the random source", () => {
  const t = generateToken(() => Buffer.alloc(32, 7))
  assert.equal(t.token, TOKEN_PREFIX + Buffer.alloc(32, 7).toString("base64url"))
})

test("verifyToken / hashesEqual", () => {
  const t = generateToken()
  assert.equal(verifyToken(t.token, t.hash), true)
  assert.equal(verifyToken(t.token + "x", t.hash), false)
  assert.equal(verifyToken(generateToken().token, t.hash), false)
  assert.equal(verifyToken("not-a-token", t.hash), false)
  assert.equal(hashesEqual("abc", "abcd"), false)
  assert.equal(hashesEqual("abc", "abc"), true)
})

test("looksLikeToken / parseBearer", () => {
  const t = generateToken().token
  assert.equal(looksLikeToken(t), true)
  assert.equal(looksLikeToken("celra_pat_short"), false)
  assert.equal(looksLikeToken(t.replace(TOKEN_PREFIX, "other_")), false)
  assert.equal(looksLikeToken(123), false)
  assert.equal(parseBearer(`Bearer ${t}`), t)
  assert.equal(parseBearer(`bearer ${t}  `), t)
  assert.equal(parseBearer(`Basic ${t}`), null)
  assert.equal(parseBearer("Bearer v1.session.token"), null, "session tokens are not PATs")
  assert.equal(parseBearer(null), null)
})

test("scopes: normalize and check", () => {
  assert.deepEqual(normalizeScopes(undefined), ["read"])
  assert.deepEqual(normalizeScopes(["write"]), ["read", "write"])
  assert.deepEqual(normalizeScopes(["admin", "read", "read"]), ["read"])
  assert.equal(hasScope(["read"], "read"), true)
  assert.equal(hasScope(["read"], "write"), false)
  assert.equal(hasScope(["read", "write"], "write"), true)
  assert.equal(hasScope(null, "read"), false)
})

/** Fake query fn: records SQL and answers from a handler. */
function fakeQ(handler: (sql: string, v: any[]) => any[]) {
  const calls: { sql: string; v: any[] }[] = []
  const q = (async (sql: string, v: any[] = []) => {
    calls.push({ sql, v })
    return handler(sql, v)
  }) as any
  return { q, calls }
}

test("authenticateToken: looks up by hash, rejects revoked, expired, removed teammate", async () => {
  const t = generateToken()
  const base = { id: "tok1", account_id: "100", created_by: "100", scopes: ["read"], token_hash: t.hash, revoked_at: null, expires_at: null }
  let row: any = base
  let member: any[] = [{ role: "editor" }]
  const { q, calls } = fakeQ((sql) => (sql.includes("FROM api_tokens") ? (row ? [row] : []) : sql.includes("team_members") ? member : []))

  const ok = await authenticateToken(q, t.token)
  assert.deepEqual(ok, { tokenId: "tok1", accountId: "100", createdBy: "100", scopes: ["read"], memberRole: "owner" })
  assert.deepEqual(calls[0].v, [t.hash], "lookup is by hash only, never by the plain token")
  assert.ok(!JSON.stringify(calls).includes(t.token), "plain token never reaches SQL")

  // The fake returns the row for ANY hash; a different token must still fail the constant-time re-check.
  assert.equal(await authenticateToken(q, generateToken().token), null)
  row = { ...base, token_hash: "0".repeat(64) }
  assert.equal(await authenticateToken(q, t.token), null, "hash mismatch")
  row = { ...base, revoked_at: new Date().toISOString() }
  assert.equal(await authenticateToken(q, t.token), null, "revoked")
  row = { ...base, expires_at: new Date(Date.now() - 1000).toISOString() }
  assert.equal(await authenticateToken(q, t.token), null, "expired")
  row = { ...base, created_by: "200" }
  assert.equal((await authenticateToken(q, t.token))?.memberRole, "editor", "teammate keeps their role")
  member = []
  assert.equal(await authenticateToken(q, t.token), null, "teammate removed -> token dead")
  row = null
  assert.equal(await authenticateToken(q, t.token), null)
  assert.equal(await authenticateToken(q, "garbage"), null)
})

test("authenticateToken tolerates migration 61 not run (no role column)", async () => {
  const t = generateToken()
  const { q } = fakeQ((sql) => {
    if (sql.includes("FROM api_tokens")) return [{ id: "x", account_id: "1", created_by: "2", scopes: ["read", "write"], token_hash: t.hash, revoked_at: null, expires_at: null }]
    if (sql.includes("SELECT role")) throw new Error('column "role" does not exist')
    return [{ "?column?": 1 }]
  })
  const r = await authenticateToken(q, t.token)
  assert.equal(r?.memberRole, "admin")
})

test("consumeRateLimit: allowed within limit, denied above, denied when row missing", async () => {
  let count = 1
  const { q, calls } = fakeQ(() => [{ rate_count: count }])
  assert.deepEqual(await consumeRateLimit(q, "tok", 3), { allowed: true, count: 1 })
  count = 4
  assert.equal((await consumeRateLimit(q, "tok", 3)).allowed, false)
  assert.match(calls[0].sql, /UPDATE api_tokens[\s\S]*WHERE id=\$1 AND revoked_at IS NULL/)
  const none = fakeQ(() => [])
  assert.equal((await consumeRateLimit(none.q, "tok")).allowed, false)
})

test("createApiToken stores hash + prefix only and enforces name/limit", async () => {
  const { q, calls } = fakeQ((sql, v) => (sql.startsWith("SELECT COUNT") ? [{ n: 0 }] : [{ id: "new", name: v[2], prefix: v[3], scopes: v[5] }]))
  const r = await createApiToken(q, { accountId: "100", createdBy: "200", name: "  My   Claude ", scopes: ["write"] })
  assert.ok(r.ok)
  if (!r.ok) return
  const insert = calls.find((c) => c.sql.startsWith("INSERT"))!
  assert.deepEqual(insert.v.slice(0, 3), ["100", "200", "My Claude"])
  assert.equal(insert.v[4], hashToken(r.token))
  assert.ok(!insert.v.includes(r.token), "plain token is not stored")
  assert.deepEqual(insert.v[5], ["read", "write"])

  assert.equal((await createApiToken(q, { accountId: "1", createdBy: "1", name: "  ", scopes: [] })).ok, false)
  const full = fakeQ(() => [{ n: 20 }])
  assert.equal((await createApiToken(full.q, { accountId: "1", createdBy: "1", name: "x", scopes: [] })).ok, false)
})

test("list/revoke are scoped by account first; list never selects the hash", async () => {
  const { q, calls } = fakeQ(() => [{ id: "t" }])
  await listApiTokens(q, "100")
  assert.equal(calls[0].v[0], "100")
  assert.ok(!/token_hash/.test(calls[0].sql))
  await revokeApiToken(q, "100", "abc", "200")
  assert.deepEqual(calls[1].v, ["100", "abc", "200"])
  assert.match(calls[1].sql, /account_id=\$1/)
})
