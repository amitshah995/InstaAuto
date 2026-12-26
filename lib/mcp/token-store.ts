/**
 * Database side of personal access tokens (table api_tokens, migration 60).
 *
 * Who calls this:
 *  - app/api/mcp/route.ts: authenticateToken() + consumeRateLimit() on every MCP request.
 *  - app/api/settings/api-tokens/route.ts: createApiToken(), listApiTokens(), revokeApiToken() for Settings > API & MCP.
 *  - tests/mcp-tokens.test.ts with a fake query function.
 * Why the query function is a parameter: it keeps this module free of the pg pool, so tests can check the exact SQL and
 * that every statement is scoped by account first.
 * Rules: the plain token is never stored, returned by a list, or logged. The lookup is by hash (unique index) and the
 * stored hash is then compared again in constant time.
 */
import { generateToken, hashToken, hashesEqual, looksLikeToken, normalizeScopes, type Scope } from "./tokens.ts"

export type QueryFn = <T = any>(text: string, values?: any[]) => Promise<T[]>

/** Requests per token per minute. Small on purpose: an assistant loop should never hammer the database. */
export const RATE_LIMIT_PER_MINUTE = 60
export const MAX_ACTIVE_TOKENS_PER_PERSON = 20

export interface TokenAuth {
  tokenId: string
  /** Workspace whose data the token reads (always the first SQL parameter of every tool query). */
  accountId: string
  /** Person who created the token. */
  createdBy: string
  scopes: Scope[]
  /** "owner" when created_by is the account itself, else the teammate's role (feature: agency mode). */
  memberRole: string
}

export interface TokenRow {
  id: string
  name: string
  prefix: string
  scopes: string[]
  created_by: string
  created_by_username?: string | null
  created_at: string
  last_used_at: string | null
  revoked_at: string | null
}

/** Role of `memberId` in `accountId`'s team, or null when they are not on it. Tolerates migration 61 not being run yet. */
export async function memberRoleOf(q: QueryFn, accountId: string, memberId: string): Promise<string | null> {
  if (String(accountId) === String(memberId)) return "owner"
  try {
    const r = await q<{ role: string | null }>(`SELECT role FROM team_members WHERE owner_id=$1 AND member_id=$2`, [accountId, memberId])
    if (!r.length) return null
    return r[0].role || "admin"
  } catch (e) {
    if (!/column .*role/i.test((e as Error)?.message || "")) throw e
    // Before migration 61 every teammate had full access, which is what "admin" means after it.
    const r = await q(`SELECT 1 FROM team_members WHERE owner_id=$1 AND member_id=$2`, [accountId, memberId])
    return r.length ? "admin" : null
  }
}

/** Checks a presented token. Returns null for anything that is not a live, matching token (never says why to the caller). */
export async function authenticateToken(q: QueryFn, presented: string, nowMs = Date.now()): Promise<TokenAuth | null> {
  if (!looksLikeToken(presented)) return null
  const hash = hashToken(presented)
  const rows = await q<{ id: string; account_id: string; created_by: string; scopes: string[]; token_hash: string; revoked_at: string | null; expires_at: string | null }>(
    `SELECT id::text AS id, account_id::text AS account_id, created_by::text AS created_by, scopes, token_hash, revoked_at, expires_at
       FROM api_tokens WHERE token_hash=$1`,
    [hash],
  )
  const row = rows[0]
  if (!row || !hashesEqual(row.token_hash, hash)) return null
  if (row.revoked_at) return null
  if (row.expires_at && new Date(row.expires_at).getTime() <= nowMs) return null
  const memberRole = await memberRoleOf(q, row.account_id, row.created_by)
  if (!memberRole) return null // teammate was removed from the workspace: their tokens die with their access
  return { tokenId: row.id, accountId: row.account_id, createdBy: row.created_by, scopes: normalizeScopes(row.scopes), memberRole }
}

/**
 * One atomic statement: starts a new one-minute window when the old one is over, counts this request and stamps
 * last_used_at. Allowed when the count is within the limit. Works across serverless instances (state is in Postgres).
 */
export async function consumeRateLimit(q: QueryFn, tokenId: string, limit = RATE_LIMIT_PER_MINUTE): Promise<{ allowed: boolean; count: number }> {
  const r = await q<{ rate_count: number }>(
    `UPDATE api_tokens
        SET rate_count = CASE WHEN rate_window_start <= now() - interval '1 minute' THEN 1 ELSE rate_count + 1 END,
            rate_window_start = CASE WHEN rate_window_start <= now() - interval '1 minute' THEN now() ELSE rate_window_start END,
            last_used_at = now()
      WHERE id=$1 AND revoked_at IS NULL
      RETURNING rate_count`,
    [tokenId],
  )
  const count = Number(r[0]?.rate_count ?? Number.MAX_SAFE_INTEGER)
  return { allowed: count <= limit, count }
}

/** Creates a token. The returned `token` must be shown once and then forgotten. */
export async function createApiToken(
  q: QueryFn,
  input: { accountId: string; createdBy: string; name: string; scopes: unknown },
): Promise<{ ok: true; token: string; row: TokenRow } | { ok: false; error: string }> {
  const name = String(input.name ?? "").replace(/\s+/g, " ").trim().slice(0, 60)
  if (!name) return { ok: false, error: "Give the token a name so you can recognise it later." }
  const scopes = normalizeScopes(input.scopes)
  const [{ n }] = await q<{ n: number }>(
    `SELECT COUNT(*)::int AS n FROM api_tokens WHERE account_id=$1 AND created_by=$2 AND revoked_at IS NULL`,
    [input.accountId, input.createdBy],
  )
  if (Number(n) >= MAX_ACTIVE_TOKENS_PER_PERSON) return { ok: false, error: `You can have up to ${MAX_ACTIVE_TOKENS_PER_PERSON} active tokens. Revoke one first.` }
  const t = generateToken()
  const rows = await q<TokenRow>(
    `INSERT INTO api_tokens (account_id, created_by, name, prefix, token_hash, scopes) VALUES ($1,$2,$3,$4,$5,$6)
     RETURNING id::text AS id, name, prefix, scopes, created_by::text AS created_by, created_at, last_used_at, revoked_at`,
    [input.accountId, input.createdBy, name, t.prefix, t.hash, scopes],
  )
  return { ok: true, token: t.token, row: rows[0] }
}

/** Tokens of one workspace (never the hash). */
export async function listApiTokens(q: QueryFn, accountId: string): Promise<TokenRow[]> {
  return q<TokenRow>(
    `SELECT t.id::text AS id, t.name, t.prefix, t.scopes, t.created_by::text AS created_by, u.username AS created_by_username,
            t.created_at, t.last_used_at, t.revoked_at
       FROM api_tokens t LEFT JOIN users u ON u.id = t.created_by
      WHERE t.account_id=$1
      ORDER BY t.revoked_at IS NOT NULL, t.created_at DESC
      LIMIT 100`,
    [accountId],
  )
}

/**
 * Revokes a token of this workspace. `onlyCreatedBy` limits it to the caller's own tokens (teammates without
 * team-management rights). Returns true when a live token was revoked.
 */
export async function revokeApiToken(q: QueryFn, accountId: string, tokenId: string, onlyCreatedBy?: string): Promise<boolean> {
  const rows = await q(
    `UPDATE api_tokens SET revoked_at=now()
      WHERE account_id=$1 AND id::text=$2 AND revoked_at IS NULL AND ($3::bigint IS NULL OR created_by=$3::bigint)
      RETURNING id`,
    [accountId, tokenId, onlyCreatedBy ?? null],
  )
  return rows.length > 0
}
