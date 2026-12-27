/**
 * Database access for owner-uploaded PDFs (dm_documents). Every statement is scoped by user_id ($1); the query function is
 * injected so tests/documents.test.ts checks that without a database.
 * Who calls this: lib/documents/service.ts and app/api/documents.
 */
export type QueryFn = <T = any>(text: string, values?: any[]) => Promise<T[]>

export interface DocRow { key: string; title: string; path: string; size: number; status: "pending" | "ready"; createdAt: string }
const toDoc = (r: any): DocRow => ({ key: r.doc_key, title: r.title, path: r.storage_path, size: Number(r.size_bytes) || 0, status: r.status === "ready" ? "ready" : "pending", createdAt: r.created_at })

export function createDocumentsStore(q: QueryFn) {
  return {
    async list(userId: string | number, readyOnly = false): Promise<DocRow[]> {
      const rows = await q(`SELECT doc_key, title, storage_path, size_bytes, status, created_at FROM dm_documents WHERE user_id = $1 AND ($2::boolean = FALSE OR status = 'ready') ORDER BY created_at DESC LIMIT 100`, [userId, readyOnly])
      return rows.map(toDoc)
    },
    async get(userId: string | number, key: string): Promise<DocRow | null> {
      const rows = await q(`SELECT doc_key, title, storage_path, size_bytes, status, created_at FROM dm_documents WHERE user_id = $1 AND doc_key = $2`, [userId, key])
      return rows[0] ? toDoc(rows[0]) : null
    },
    async insertPending(userId: string | number, p: { key: string; title: string; path: string; size: number }) {
      await q(`INSERT INTO dm_documents (user_id, doc_key, title, storage_path, size_bytes, status) VALUES ($1,$2,$3,$4,$5,'pending')`, [userId, p.key, p.title, p.path, p.size])
    },
    async markReady(userId: string | number, key: string, size: number) {
      await q(`UPDATE dm_documents SET status='ready', size_bytes=$3 WHERE user_id = $1 AND doc_key = $2`, [userId, key, size])
    },
    async remove(userId: string | number, key: string) {
      await q(`DELETE FROM dm_documents WHERE user_id = $1 AND doc_key = $2`, [userId, key])
    },
    /** Pending rows older than a day were never confirmed (upload abandoned): cleaned up on the next list. */
    async stalePending(userId: string | number): Promise<DocRow[]> {
      const rows = await q(`SELECT doc_key, title, storage_path, size_bytes, status, created_at FROM dm_documents WHERE user_id = $1 AND status = 'pending' AND created_at < now() - interval '1 day' LIMIT 20`, [userId])
      return rows.map(toDoc)
    },
  }
}
