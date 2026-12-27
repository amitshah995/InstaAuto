/**
 * Personal access tokens (PATs) for the Celra API and the remote MCP server.
 *
 * Who calls this:
 *  - lib/mcp/token-store.ts (creates tokens, verifies a Bearer token against the stored hash)
 *  - app/api/mcp/route.ts (parses the Authorization header)
 *  - app/api/settings/api-tokens/route.ts (validates requested scopes)
 *  - tests/mcp-tokens.test.ts
 * Why: a person connects Claude, ChatGPT or another MCP client to their account by pasting a token. The token is shown
 * once; only its SHA-256 hash and a short display prefix are stored, so a database leak does not leak usable tokens.
 * Pure (node:crypto only) so it is unit-tested without a database.
 *
 * Never log a token or its hash. Comparisons of hashes use crypto.timingSafeEqual.
 */
import crypto from "node:crypto"

/** Every token starts with this so it is recognisable in a leak scan and never confused with a session token. */
export const TOKEN_PREFIX = "celra_pat_"
/** Characters of the token shown in the UI ("celra_pat_AbCd…") so people can tell their tokens apart. */
export const DISPLAY_PREFIX_LEN = TOKEN_PREFIX.length + 6
const SECRET_BYTES = 32

export const SCOPES = ["read", "write"] as const
export type Scope = (typeof SCOPES)[number]

/** SHA-256 hex of the full token string. */
export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token, "utf8").digest("hex")
}

/** Makes a new random token. `token` is returned to the person exactly once; store only `hash` and `prefix`. */
export function generateToken(randomBytes: (n: number) => Buffer = crypto.randomBytes): { token: string; hash: string; prefix: string } {
  const token = TOKEN_PREFIX + randomBytes(SECRET_BYTES).toString("base64url")
  return { token, hash: hashToken(token), prefix: token.slice(0, DISPLAY_PREFIX_LEN) }
}

/** Cheap shape check before any database lookup: right prefix, base64url body of the expected length. */
export function looksLikeToken(raw: unknown): raw is string {
  if (typeof raw !== "string") return false
  if (!raw.startsWith(TOKEN_PREFIX)) return false
  const body = raw.slice(TOKEN_PREFIX.length)
  return body.length === 43 && /^[A-Za-z0-9_-]+$/.test(body)
}

/** Returns the token from "Authorization: Bearer <token>", or null. Only celra_pat_ tokens are accepted here. */
export function parseBearer(header: string | null | undefined): string | null {
  if (!header) return null
  const m = /^Bearer\s+(\S+)\s*$/i.exec(header)
  if (!m) return null
  return looksLikeToken(m[1]) ? m[1] : null
}

/** Constant-time comparison of two hex hashes (false for different lengths, never throws). */
export function hashesEqual(a: string, b: string): boolean {
  const x = Buffer.from(String(a), "utf8")
  const y = Buffer.from(String(b), "utf8")
  if (x.length !== y.length) return false
  return crypto.timingSafeEqual(x, y)
}

/** True when the presented token matches the stored hash. */
export function verifyToken(presented: string, storedHash: string): boolean {
  if (!looksLikeToken(presented)) return false
  return hashesEqual(hashToken(presented), storedHash)
}

/** Cleans requested scopes: known values only, de-duplicated, "write" implies "read". Empty input -> ["read"]. */
export function normalizeScopes(input: unknown): Scope[] {
  const list = Array.isArray(input) ? input : []
  const set = new Set<Scope>()
  for (const s of list) if ((SCOPES as readonly string[]).includes(s)) set.add(s as Scope)
  if (set.has("write")) set.add("read")
  if (set.size === 0) set.add("read")
  return SCOPES.filter((s) => set.has(s))
}

/** Scope check used by every MCP tool before it runs. */
export function hasScope(granted: readonly string[] | null | undefined, needed: Scope): boolean {
  if (!granted) return false
  if (needed === "read") return granted.includes("read") || granted.includes("write")
  return granted.includes(needed)
}
