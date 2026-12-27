/**
 * Database access for agent_knowledge_gaps (migration 53). Every statement has user_id = $1 as its first parameter; the query
 * function is injected so tests/agent-gaps.test.ts checks it without a database.
 * Who calls this: lib/agent/gaps-db.ts (record after a live turn) and app/api/ai-agent/gaps (list, add answer, dismiss).
 */
export type QueryFn = <T = any>(text: string, values?: any[]) => Promise<T[]>

export const MAX_OPEN_GAPS_PER_USER = 500

export function createGapsStore(q: QueryFn) {
  return {
    /** Upsert by (account, Reel, normalized question): count + 1, last_seen = now, newest sample. A dismissed gap stays dismissed. */
    async record(userId: string | number, p: { mediaId: string | null; key: string; question: string; reason: string }) {
      await q(
        `INSERT INTO agent_knowledge_gaps (user_id, media_id, norm_key, question, reason)
         SELECT $1, $2, $3, $4, $5 WHERE (SELECT count(*) FROM agent_knowledge_gaps WHERE user_id = $1 AND status = 'open') < ${MAX_OPEN_GAPS_PER_USER}
         ON CONFLICT (user_id, media_id, norm_key) DO UPDATE SET count = agent_knowledge_gaps.count + 1, last_seen = now(), question = EXCLUDED.question, reason = EXCLUDED.reason,
           status = CASE WHEN agent_knowledge_gaps.status = 'answered' THEN 'open' ELSE agent_knowledge_gaps.status END`,
        [userId, p.mediaId ?? "", p.key, p.question, p.reason],
      )
    },
    async listOpen(userId: string | number, limit = 50) {
      return q(
        `SELECT id, media_id, question, reason, count, first_seen, last_seen FROM agent_knowledge_gaps WHERE user_id = $1 AND status = 'open' ORDER BY count DESC, last_seen DESC LIMIT $2`,
        [userId, Math.min(Math.max(1, limit), 200)],
      )
    },
    async get(userId: string | number, id: number) {
      const rows = await q(`SELECT id, media_id, question, status FROM agent_knowledge_gaps WHERE user_id = $1 AND id = $2`, [userId, id])
      return rows[0] ?? null
    },
    async setStatus(userId: string | number, id: number, status: "answered" | "dismissed"): Promise<boolean> {
      const rows = await q(`UPDATE agent_knowledge_gaps SET status = $3 WHERE user_id = $1 AND id = $2 RETURNING id`, [userId, id, status])
      return rows.length > 0
    },
  }
}
