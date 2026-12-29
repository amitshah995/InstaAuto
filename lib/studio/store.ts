/**
 * Database access for Celra AI Studio (migrations/71-ai-studio.sql). Every statement is scoped by user_id.
 * The query function is injected for tests.
 */
export type QueryFn = <T = any>(text: string, values?: any[]) => Promise<T[]>

export interface StudioJob {
  id: string; kind: "image" | "video"; model: string; prompt: string; input: Record<string, unknown>
  status: "queued" | "running" | "done" | "failed"; outputPaths: string[]; error: string | null; saved: boolean; caption: string
  createdAt: string; finishedAt: string | null
}
const rowToJob = (r: any): StudioJob => ({
  id: String(r.id), kind: r.kind, model: r.model, prompt: r.prompt, input: r.input ?? {}, status: r.status, outputPaths: r.output_paths ?? [],
  error: r.error ?? null, saved: !!r.saved, caption: r.caption ?? "", createdAt: new Date(r.created_at).toISOString(),
  finishedAt: r.finished_at ? new Date(r.finished_at).toISOString() : null,
})

export function createStudioStore(q: QueryFn) {
  return {
    async countThisMonth(userId: string | number, kind: "image" | "video"): Promise<number> {
      const rows = await q<{ n: string }>(
        `SELECT count(*)::text AS n FROM studio_jobs WHERE user_id = $1 AND kind = $2 AND status <> 'failed' AND created_at >= date_trunc('month', now())`,
        [userId, kind],
      )
      return Number(rows[0]?.n) || 0
    },
    async create(userId: string | number, j: { kind: "image" | "video"; model: string; prompt: string; input: Record<string, unknown> }): Promise<string> {
      const rows = await q<{ id: string }>(`INSERT INTO studio_jobs (user_id, kind, model, prompt, input) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [userId, j.kind, j.model, j.prompt, JSON.stringify(j.input)])
      return String(rows[0].id)
    },
    async setSubmitted(userId: string | number, id: string, r: { requestId: string; statusUrl: string; responseUrl: string }) {
      await q(`UPDATE studio_jobs SET status = 'running', provider_request_id = $3, status_url = $4, response_url = $5 WHERE user_id = $1 AND id = $2`, [userId, id, r.requestId, r.statusUrl, r.responseUrl])
    },
    /** Internal: the provider URLs for polling. Never sent to the browser. */
    async pollInfo(userId: string | number, id: string): Promise<{ status: string; statusUrl: string | null; responseUrl: string | null; kind: string; createdAt: string } | null> {
      const rows = await q(`SELECT status, status_url, response_url, kind, created_at FROM studio_jobs WHERE user_id = $1 AND id = $2`, [userId, id])
      const r = rows[0]
      return r ? { status: r.status, statusUrl: r.status_url, responseUrl: r.response_url, kind: r.kind, createdAt: new Date(r.created_at).toISOString() } : null
    },
    /** Finishes a job once: only from queued/running. */
    async finish(userId: string | number, id: string, f: { ok: true; paths: string[] } | { ok: false; error: string }): Promise<boolean> {
      const rows = await q(
        `UPDATE studio_jobs SET status = $3, output_paths = $4, error = $5, finished_at = now()
          WHERE user_id = $1 AND id = $2 AND status IN ('queued','running') RETURNING id`,
        [userId, id, f.ok ? "done" : "failed", f.ok ? f.paths : [], f.ok ? null : f.error.slice(0, 300)],
      )
      return rows.length > 0
    },
    async list(userId: string | number, opts: { savedOnly?: boolean; limit?: number } = {}): Promise<StudioJob[]> {
      const rows = await q(
        `SELECT id, kind, model, prompt, input, status, output_paths, error, saved, caption, created_at, finished_at FROM studio_jobs
          WHERE user_id = $1 AND ($2::boolean = FALSE OR saved = TRUE) ORDER BY created_at DESC LIMIT $3`,
        [userId, !!opts.savedOnly, Math.min(200, opts.limit ?? 60)],
      )
      return rows.map(rowToJob)
    },
    async get(userId: string | number, id: string): Promise<StudioJob | null> {
      const rows = await q(`SELECT id, kind, model, prompt, input, status, output_paths, error, saved, caption, created_at, finished_at FROM studio_jobs WHERE user_id = $1 AND id = $2`, [userId, id])
      return rows[0] ? rowToJob(rows[0]) : null
    },
    async update(userId: string | number, id: string, patch: { saved?: boolean; caption?: string }): Promise<boolean> {
      const rows = await q(`UPDATE studio_jobs SET saved = COALESCE($3, saved), caption = COALESCE($4, caption) WHERE user_id = $1 AND id = $2 RETURNING id`, [userId, id, patch.saved ?? null, patch.caption ?? null])
      return rows.length > 0
    },
    async remove(userId: string | number, id: string): Promise<string[] | null> {
      const rows = await q<{ output_paths: string[] }>(`DELETE FROM studio_jobs WHERE user_id = $1 AND id = $2 RETURNING output_paths`, [userId, id])
      return rows[0] ? rows[0].output_paths ?? [] : null
    },
    async openJobs(userId: string | number): Promise<string[]> {
      const rows = await q<{ id: string }>(`SELECT id FROM studio_jobs WHERE user_id = $1 AND status IN ('queued','running') ORDER BY created_at LIMIT 10`, [userId])
      return rows.map((r) => String(r.id))
    },
    // scripts
    async saveScript(userId: string | number, topic: string, language: string, body: unknown): Promise<string> {
      const rows = await q<{ id: string }>(`INSERT INTO studio_scripts (user_id, topic, language, body) VALUES ($1,$2,$3,$4) RETURNING id`, [userId, topic, language, JSON.stringify(body)])
      return String(rows[0].id)
    },
    async listScripts(userId: string | number): Promise<{ id: string; topic: string; language: string; body: any; createdAt: string }[]> {
      const rows = await q(`SELECT id, topic, language, body, created_at FROM studio_scripts WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50`, [userId])
      return rows.map((r) => ({ id: String(r.id), topic: r.topic, language: r.language, body: r.body, createdAt: new Date(r.created_at).toISOString() }))
    },
    async deleteScript(userId: string | number, id: string): Promise<boolean> {
      return (await q(`DELETE FROM studio_scripts WHERE user_id = $1 AND id = $2 RETURNING id`, [userId, id])).length > 0
    },
  }
}
export type StudioStore = ReturnType<typeof createStudioStore>
