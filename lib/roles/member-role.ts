/**
 * Looks up a teammate's role in a workspace (team_members.role, migration 61).
 *
 * Who calls this: lib/roles/require-role.ts (every guarded API route while a teammate is acting inside an account) and
 * lib/mcp/token-store.ts (a teammate's API token stops working when they leave the team, and is cut to their role).
 * Why the query function is a parameter: tests pass a fake one. Tolerates migration 61 not being run yet: before it,
 * every teammate had full access, which is what "admin" means after it.
 */
export type QueryFn = <T = any>(text: string, values?: any[]) => Promise<T[]>

/** "owner" when member === account, the stored role for a teammate, or null when they are not on the team. */
export async function memberRoleOf(q: QueryFn, accountId: string, memberId: string): Promise<string | null> {
  if (String(accountId) === String(memberId)) return "owner"
  try {
    const r = await q<{ role: string | null }>(`SELECT role FROM team_members WHERE owner_id=$1 AND member_id=$2`, [accountId, memberId])
    if (!r.length) return null
    return r[0].role || "admin"
  } catch (e) {
    if (!/column .*role/i.test((e as Error)?.message || "")) throw e
    const r = await q(`SELECT 1 FROM team_members WHERE owner_id=$1 AND member_id=$2`, [accountId, memberId])
    return r.length ? "admin" : null
  }
}
