/**
 * Pure logic for the profile tools: username checker, bio generator, SEO checker, grid maker and safe zones.
 * No network calls. Nothing here reads an Instagram account.
 */
import type { Check, CheckState } from "./text"

export const USERNAME_MAX = 30
export const NAME_MAX = 64
export const BIO_MAX = 150

const len = (s: string) => [...s].length

// ---------------------------------------------------------------- username
export function checkUsername(raw: string) {
  const u = raw.trim().replace(/^@/, "")
  const checks: Check[] = []
  const add = (id: string, label: string, state: CheckState, detail: string) => checks.push({ id, label, state, detail })
  if (!u) return { username: u, checks, valid: false }

  if (len(u) > USERNAME_MAX) add("length", "Length", "bad", `${len(u)} characters. Instagram allows up to ${USERNAME_MAX}.`)
  else add("length", "Length", len(u) > 20 ? "warn" : "good", len(u) > 20 ? `${len(u)} characters. Allowed, but shorter names are easier to remember and type.` : `${len(u)} characters.`)

  const bad = [...new Set(u.replace(/[a-zA-Z0-9._]/g, ""))]
  if (bad.length) add("chars", "Characters", "bad", `Only letters, numbers, periods and underscores are allowed. Remove: ${bad.map((c) => (c === " " ? "space" : c)).join(" ")}`)
  else add("chars", "Characters", "good", "Only letters, numbers, periods and underscores.")

  if (u.startsWith(".") || u.endsWith(".")) add("dot-edge", "Periods at the start or end", "bad", "A username cannot start or end with a period.")
  if (u.includes("..")) add("dot-double", "Two periods in a row", "bad", "A username cannot have two periods next to each other.")
  if (/^[0-9._]+$/.test(u)) add("letters", "Letters", "bad", "Add at least one letter so people can find and remember you.")
  if (/[A-Z]/.test(u)) add("case", "Capital letters", "warn", `Instagram shows usernames in lowercase: @${u.toLowerCase()}`)
  if (/_{2,}|[._]{3,}/.test(u)) add("readability", "Readability", "warn", "Repeated underscores or periods are hard to say out loud and easy to mistype.")
  if (/\d{4,}/.test(u)) add("digits", "Long numbers", "warn", "Long runs of numbers look like a spare account. Use a word instead if you can.")

  const valid = !checks.some((c) => c.state === "bad")
  return { username: u.toLowerCase(), checks, valid }
}

/** A few allowed variants to try when the name you want is taken. Availability is not checked. */
export function usernameIdeas(base: string, extra = ""): string[] {
  const clean = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^\w.]/g, "").replace(/_+/g, "_").replace(/\.+/g, ".").replace(/^[._]+|[._]+$/g, "")
  const b = clean(base.replace(/\s+/g, ""))
  const words = base.toLowerCase().trim().split(/\s+/).map(clean).filter(Boolean)
  const x = clean(extra.replace(/\s+/g, ""))
  if (!b) return []
  const ideas = [
    b,
    words.length > 1 ? words.join(".") : `${b}.official`,
    words.length > 1 ? words.join("_") : `the.${b}`,
    x ? `${b}.${x}` : `${b}.in`,
    x ? `${b}_${x}` : `${b}hq`,
    `its.${b}`,
    `${b}.studio`,
    `hey.${b}`,
  ]
  return [...new Set(ideas)].filter((i) => checkUsername(i).valid && len(i) <= USERNAME_MAX).slice(0, 8)
}

// ---------------------------------------------------------------- bio
export type BioLang = "en" | "hinglish" | "hi"
export interface BioInput { who: string; offer: string; proof?: string; keyword?: string; place?: string; lang: BioLang }

const BIO_COPY: Record<BioLang, { help: (who: string, offer: string) => string; place: (p: string) => string; cta: (k: string) => string; ctaPlain: string }> = {
  en: {
    help: (who, offer) => (who ? `Helping ${who} with ${offer}` : offer),
    place: (p) => `📍 ${p}`,
    cta: (k) => `💬 Comment ${k} on any Reel for details`,
    ctaPlain: "👇 DM us to get started",
  },
  hinglish: {
    help: (who, offer) => (who ? `${who} ke liye ${offer}` : offer),
    place: (p) => `📍 ${p}`,
    cta: (k) => `💬 Kisi bhi Reel par ${k} comment karo, details DM me`,
    ctaPlain: "👇 Shuru karne ke liye DM karo",
  },
  hi: {
    help: (who, offer) => (who ? `${who} के लिए ${offer}` : offer),
    place: (p) => `📍 ${p}`,
    cta: (k) => `💬 किसी भी Reel पर ${k} कमेंट करें, जानकारी DM में`,
    ctaPlain: "👇 शुरू करने के लिए DM करें",
  },
}

/** Three bio layouts from the user's own words. Nothing is invented: no numbers or claims are added. */
export function buildBios(input: BioInput): { text: string; length: number; fits: boolean }[] {
  const c = BIO_COPY[input.lang]
  const who = input.who.trim(), offer = input.offer.trim(), proof = input.proof?.trim() ?? "", place = input.place?.trim() ?? ""
  const kw = input.keyword?.trim().toUpperCase().replace(/[^\p{L}\p{N}]/gu, "") ?? ""
  if (!offer) return []
  const cta = kw ? c.cta(kw) : c.ctaPlain
  const layouts = [
    [c.help(who, offer), proof && `✅ ${proof}`, place && c.place(place), cta],
    [`✨ ${offer}`, who && `👥 ${who}`, proof && `⭐ ${proof}`, cta],
    [c.help(who, offer), place && c.place(place), cta],
  ]
  return [...new Set(layouts.map((l) => l.filter(Boolean).join("\n")))].map((text) => ({ text, length: len(text), fits: len(text) <= BIO_MAX }))
}

// ---------------------------------------------------------------- SEO
export interface SeoInput { keyword: string; name: string; username: string; bio: string; caption: string }

export function checkProfileSeo(i: SeoInput) {
  const kw = i.keyword.trim().toLowerCase()
  const checks: Check[] = []
  const add = (id: string, label: string, state: CheckState, detail: string) => checks.push({ id, label, state, detail })
  if (!kw) return { checks, passed: 0, total: 0 }
  const words = kw.split(/\s+/).filter(Boolean)
  const has = (s: string) => {
    const t = s.toLowerCase()
    return t.includes(kw) || words.every((w) => t.includes(w))
  }
  const hasLoose = (s: string) => words.some((w) => w.length > 2 && s.toLowerCase().replace(/[._]/g, " ").includes(w))

  if (!i.name.trim()) add("name", "Name field", "warn", "Add your name field. Instagram search reads it, so put your keyword there, for example \"Asha | Yoga Teacher Pune\".")
  else if (len(i.name) > NAME_MAX) add("name", "Name field", "bad", `${len(i.name)} characters. The name field allows ${NAME_MAX}.`)
  else if (has(i.name)) add("name", "Name field", "good", "Your keyword is in the name field, which Instagram search reads.")
  else add("name", "Name field", "bad", "Your keyword is not in the name field. This is the most useful place for it in search.")

  if (i.username.trim()) {
    if (hasLoose(i.username)) add("username", "Username", "good", "Your username contains part of your keyword.")
    else add("username", "Username", "warn", "Your username does not contain your keyword. That is fine for a brand name; keep the keyword in the name field.")
  }

  if (!i.bio.trim()) add("bio", "Bio", "warn", "Add a bio that says what you do and for whom, with your keyword in plain words.")
  else if (len(i.bio) > BIO_MAX) add("bio", "Bio", "bad", `${len(i.bio)} characters. Instagram allows ${BIO_MAX}.`)
  else if (has(i.bio)) add("bio", "Bio", "good", "Your keyword is in your bio.")
  else add("bio", "Bio", "warn", "Your keyword is not in your bio. Say it the way people would search for it.")

  if (i.caption.trim()) {
    const first = i.caption.split("\n").find((l) => l.trim()) ?? ""
    if (has(first)) add("caption", "Caption first line", "good", "Your keyword is in the first line of the caption.")
    else if (has(i.caption)) add("caption", "Caption first line", "warn", "Your keyword is in the caption, but not the first line. Move it up.")
    else add("caption", "Caption first line", "bad", "Your keyword is not in the caption. Captions are searchable, so use it in plain words.")
    const tags = new Set((i.caption.match(/#[\p{L}\p{N}_]+/gu) || []).map((t) => t.toLowerCase()))
    if (tags.size > 5) add("hashtags", "Hashtags", "warn", `${tags.size} hashtags. Instagram now limits posts and Reels to five, so keep the most relevant ones.`)
    else if (tags.size === 0) add("hashtags", "Hashtags", "warn", "No hashtags. Add up to five that match the post.")
    else add("hashtags", "Hashtags", "good", `${tags.size} hashtag${tags.size === 1 ? "" : "s"}.`)
  }

  const passed = checks.filter((c) => c.state === "good").length
  return { checks, passed, total: checks.length }
}

// ---------------------------------------------------------------- grid maker
export type GridRows = 1 | 2 | 3 | 4
export type TileRatio = "3:4" | "1:1" | "4:5"
export const TILE_SIZE: Record<TileRatio, { w: number; h: number }> = {
  "3:4": { w: 1080, h: 1440 },
  "1:1": { w: 1080, h: 1080 },
  "4:5": { w: 1080, h: 1350 },
}

/** Center-crop rectangle of the source image that matches the whole grid's shape. */
export function gridCrop(imgW: number, imgH: number, rows: GridRows, ratio: TileRatio) {
  const t = TILE_SIZE[ratio]
  const target = (3 * t.w) / (rows * t.h)
  let w = imgW, h = imgW / target
  if (h > imgH) { h = imgH; w = imgH * target }
  return { sx: (imgW - w) / 2, sy: (imgH - h) / 2, sw: w, sh: h }
}

/**
 * Tiles in reading order (top-left first), each with the order to post it in.
 * Instagram puts the newest post top-left, so you post the bottom-right tile first.
 */
export function gridTiles(rows: GridRows) {
  const n = rows * 3
  return Array.from({ length: n }, (_, i) => ({ row: Math.floor(i / 3), col: i % 3, postOrder: n - i }))
}

// ---------------------------------------------------------------- Reels safe zone
/** Rough share of a 9:16 Reel covered by Instagram's buttons and caption. A guide, not an official spec. */
export const REEL_SAFE = { top: 0.14, bottom: 0.22, right: 0.12, left: 0.04 }
