/**
 * fal.ai queue client for Celra AI Studio (REST, no SDK).
 *  submit:  POST https://queue.fal.run/<model-id>        header Authorization: Key <FAL_KEY>
 *           -> { request_id, status_url, response_url }
 *  status:  GET status_url -> { status: IN_QUEUE | IN_PROGRESS | COMPLETED }  (a failed request is also COMPLETED)
 *  result:  GET response_url -> model output (images[] or video)
 * We use the status and response URLs fal returns instead of building them. The key never leaves the server.
 */
export class FalError extends Error {
  readonly kind: "config" | "api" | "failed"
  constructor(message: string, kind: "config" | "api" | "failed") {
    super(message)
    this.kind = kind
  }
}

const key = () => process.env.FAL_KEY || ""
export const falConfigured = () => !!key()

const isQueueUrl = (u: unknown): u is string => {
  if (typeof u !== "string") return false
  try {
    const x = new URL(u)
    return x.protocol === "https:" && (x.hostname === "queue.fal.run" || x.hostname === "queue.falrun.com")
  } catch {
    return false
  }
}

async function call(url: string, init: RequestInit = {}) {
  if (!key()) throw new FalError("FAL_KEY is not set", "config")
  const res = await fetch(url, { ...init, headers: { Authorization: `Key ${key()}`, "content-type": "application/json", ...(init.headers || {}) }, signal: AbortSignal.timeout(30_000) })
  const body = await res.json().catch(() => ({}))
  return { res, body }
}

export async function submit(model: string, input: Record<string, unknown>): Promise<{ requestId: string; statusUrl: string; responseUrl: string }> {
  const { res, body } = await call(`https://queue.fal.run/${model}`, { method: "POST", body: JSON.stringify(input) })
  if (!res.ok || typeof body?.request_id !== "string" || !isQueueUrl(body?.status_url) || !isQueueUrl(body?.response_url)) {
    throw new FalError(`submit refused (${res.status})`, "api")
  }
  return { requestId: body.request_id, statusUrl: body.status_url, responseUrl: body.response_url }
}

export async function status(statusUrl: string): Promise<any> {
  if (!isQueueUrl(statusUrl)) throw new FalError("bad status url", "api")
  const { res, body } = await call(statusUrl)
  if (res.status >= 400) throw new FalError(`status ${res.status}`, "api")
  return body
}

export async function result(responseUrl: string): Promise<any> {
  if (!isQueueUrl(responseUrl)) throw new FalError("bad response url", "api")
  const { res, body } = await call(responseUrl)
  if (!res.ok) {
    const msg = typeof body?.detail === "string" ? body.detail : Array.isArray(body?.detail) ? body.detail.map((d: any) => d?.msg).filter(Boolean).join("; ") : ""
    throw new FalError(msg ? `generation failed: ${msg.slice(0, 200)}` : `generation failed (${res.status})`, "failed")
  }
  return body
}
