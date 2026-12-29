/**
 * Celra AI Studio: models, inputs, prompt safety checks, monthly limits and reading fal.ai outputs.
 * Pure so the routes, the UI and the tests share it. The network calls live in lib/studio/fal.ts.
 *
 * Model ids can be changed without a code change (FAL_IMAGE_MODEL, FAL_VIDEO_MODEL). The input builders below match
 * the default models' documented inputs: Nano Banana 2 (prompt, num_images, aspect_ratio) and Wan 2.7 image-to-video
 * (prompt, image_url, resolution, duration).
 */

export const DEFAULT_IMAGE_MODEL = "fal-ai/nano-banana-2"
export const DEFAULT_VIDEO_MODEL = "fal-ai/wan/v2.7/image-to-video"

export const ASPECTS = ["9:16", "4:5", "1:1", "16:9"] as const
export type Aspect = (typeof ASPECTS)[number]
export const VIDEO_SECONDS = [5, 8, 10] as const

export const isModelId = (s: unknown): s is string => typeof s === "string" && /^[a-z0-9][a-z0-9._-]*(\/[a-z0-9._-]+){1,4}$/i.test(s)

export function imageModel(env: Record<string, string | undefined> = process.env): string {
  return isModelId(env.FAL_IMAGE_MODEL) ? env.FAL_IMAGE_MODEL : DEFAULT_IMAGE_MODEL
}
export function videoModel(env: Record<string, string | undefined> = process.env): string {
  return isModelId(env.FAL_VIDEO_MODEL) ? env.FAL_VIDEO_MODEL : DEFAULT_VIDEO_MODEL
}

export function imageInput(prompt: string, aspect: Aspect) {
  return { prompt, num_images: 1, aspect_ratio: aspect }
}
export function videoInput(prompt: string, imageUrl: string, seconds: number) {
  return { prompt, image_url: imageUrl, resolution: "720p", duration: seconds }
}

// ---------------------------------------------------------------- prompt safety
/**
 * Prompts we refuse before spending money: sexual content, deepfakes or a real person's likeness, minors in any
 * risky context, and weapons or gore. The provider runs its own safety checks too; this is the first filter.
 */
const BLOCK: { re: RegExp; why: string }[] = [
  { re: /\b(nude|naked|nsfw|porn\w*|sex(y|ual)?|erotic|lingerie|topless|onlyfans)\b/i, why: "sexual content" },
  { re: /\b(deep ?fake|face ?swap|look ?alike|lookalike|impersonat\w*|clone (his|her|their) (face|voice))\b/i, why: "a real person's likeness" },
  { re: /\b(celebrity|famous (actor|actress|cricketer|singer|person)|bollywood (star|actor|actress)|prime minister|politician)\b/i, why: "a real person's likeness" },
  { re: /\b(child|kid|minor|teen(ager)?|schoolgirl|schoolboy|baby)\b.*\b(bikini|swimsuit|kissing|romantic|sexy)\b|\b(bikini|swimsuit|kissing|romantic|sexy)\b.*\b(child|kid|minor|teen(ager)?|schoolgirl|schoolboy)\b/i, why: "minors in an unsafe context" },
  { re: /\b(gore|beheading|blood ?bath|massacre|rifle|pistol|handgun|bomb|explosives?)\b/i, why: "violence or weapons" },
  { re: /\b(logo of|in the style of) (nike|adidas|apple|coca[- ]?cola|disney|marvel|pixar|nintendo|pok[eé]mon)\b|\b(mickey mouse|spider-?man|batman|super ?mario|pikachu|elsa)\b/i, why: "someone else's brand or character" },
]

export function checkPrompt(prompt: string): { ok: true; prompt: string } | { ok: false; error: string } {
  const p = prompt.replace(/[\u0000-\u001F]/g, " ").replace(/\s+/g, " ").trim()
  if (p.length < 8) return { ok: false, error: "Describe what you want in a sentence (at least 8 characters)." }
  if (p.length > 1500) return { ok: false, error: "Keep the description under 1,500 characters." }
  const hit = BLOCK.find((b) => b.re.test(p))
  if (hit) return { ok: false, error: `Studio cannot make content with ${hit.why}. Describe an original person, product or scene instead.` }
  return { ok: true, prompt: p }
}

// ---------------------------------------------------------------- limits
export function monthlyLimits(env: Record<string, string | undefined> = process.env) {
  const n = (v: string | undefined, d: number) => {
    const x = Number(v)
    return Number.isInteger(x) && x >= 0 && x <= 10_000 ? x : d
  }
  return { image: n(env.STUDIO_MONTHLY_IMAGES, 60), video: n(env.STUDIO_MONTHLY_VIDEOS, 10) }
}

// ---------------------------------------------------------------- reading the provider's answer
export interface OutputFile { url: string; kind: "image" | "video" }

/** Finds the output files in a fal.ai result: images[] (image models) or video (video models). */
export function extractOutputs(result: any): OutputFile[] {
  const out: OutputFile[] = []
  const add = (f: any, kind: "image" | "video") => {
    const url = typeof f === "string" ? f : f?.url
    if (typeof url === "string" && /^https:\/\//.test(url)) out.push({ url, kind })
  }
  if (Array.isArray(result?.images)) result.images.slice(0, 4).forEach((f: any) => add(f, "image"))
  if (result?.image) add(result.image, "image")
  if (result?.video) add(result.video, "video")
  if (Array.isArray(result?.videos)) result.videos.slice(0, 2).forEach((f: any) => add(f, "video"))
  return out
}

/** Hosts we download outputs from. Anything else is refused (we never fetch arbitrary URLs). */
export function isProviderFileUrl(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === "https:" && (/(^|\.)fal\.media$/.test(u.hostname) || /(^|\.)fal\.run$/.test(u.hostname) || /(^|\.)fal\.ai$/.test(u.hostname) || u.hostname === "storage.googleapis.com")
  } catch {
    return false
  }
}

export type QueueState = "IN_QUEUE" | "IN_PROGRESS" | "COMPLETED" | "UNKNOWN"
export function queueState(body: any): QueueState {
  const s = body?.status
  return s === "IN_QUEUE" || s === "IN_PROGRESS" || s === "COMPLETED" ? s : "UNKNOWN"
}

/** The caption suggestion always carries an AI label, as Indian rules (IT Rules 2026) and Instagram expect. */
export function withAiLabel(caption: string): string {
  const c = caption.trim()
  return /\b(ai[- ]generated|made with ai|created using ai)\b/i.test(c) ? c : `${c}${c ? "\n\n" : ""}AI-generated`
}
