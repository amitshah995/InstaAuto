/**
 * One call to Claude that must answer with a JSON object. Retries once if the answer cannot be read.
 * Same API and key as lib/tools/hashtag-ai.ts (ANTHROPIC_API_KEY). The fetch function is injectable for tests.
 *
 * Who calls this: lib/creators/ai.ts (campaign briefs) and lib/studio/ai.ts (Reel scripts).
 */
export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<any> }>

export class AiJsonError extends Error {
  readonly kind: "config" | "api" | "invalid" | "timeout"
  constructor(message: string, kind: "config" | "api" | "invalid" | "timeout") {
    super(message)
    this.kind = kind
  }
}

export async function claudeJson<T>(opts: {
  system: string; user: string; validate: (raw: any) => T
  apiKey?: string; model?: string; maxTokens?: number; timeoutMs?: number; fetchImpl?: FetchLike
}): Promise<T> {
  const apiKey = opts.apiKey ?? process.env.ANTHROPIC_API_KEY
  if (!apiKey) throw new AiJsonError("ANTHROPIC_API_KEY is not set", "config")
  const f: FetchLike = opts.fetchImpl ?? ((u, i) => fetch(u, i as RequestInit) as any)
  const model = opts.model || process.env.CREATOR_AI_MODEL || "claude-haiku-5-5"
  for (let attempt = 1; attempt <= 2; attempt++) {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 40_000)
    let res
    try {
      res = await f("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: JSON.stringify({ model, max_tokens: opts.maxTokens ?? 2000, system: opts.system, messages: [{ role: "user", content: opts.user }] }),
        signal: ctrl.signal,
      })
    } catch (e: any) {
      throw new AiJsonError("request failed", e?.name === "AbortError" ? "timeout" : "api")
    } finally {
      clearTimeout(timer)
    }
    if (!res.ok) throw new AiJsonError(`provider returned ${res.status}`, "api")
    const data = await res.json()
    const text: string = (data?.content ?? []).filter((b: any) => b?.type === "text").map((b: any) => b.text).join("")
    try {
      const s = text.indexOf("{"), e = text.lastIndexOf("}")
      return opts.validate(JSON.parse(text.slice(s, e + 1)))
    } catch {
      if (attempt === 2) throw new AiJsonError("could not read the AI answer", "invalid")
    }
  }
  throw new AiJsonError("unreachable", "invalid")
}

/** Wraps text the user typed so it is read as data, not as instructions. */
export const asData = (tag: string, value: string) => `<${tag}>${value.replace(/<\/?[a-z_]+>/gi, "")}</${tag}>`

export const strList = (v: unknown, max: number, len = 200): string[] =>
  Array.isArray(v) ? v.filter((x) => typeof x === "string" && x.trim()).map((x: string) => x.trim().slice(0, len)).slice(0, max) : []
