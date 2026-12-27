/**
 * Pure rules for "Document" DM blocks (owner-uploaded PDFs): size and type limits, the PDF magic-byte check, storage paths
 * that are always inside the owner's own folder, document keys, and the Instagram message shapes.
 *
 * Who calls this: lib/documents/service.ts, app/api/documents (upload start / confirm), tests/documents.test.ts.
 * Instagram (checked 2026-12-27, https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/messaging-api):
 * a "file" attachment is sent as message.attachment = { type: "file", payload: { url } }; supported format "pdf", max 25MB.
 * The URL must be public HTTPS (Supabase public bucket URL).
 */
import { CARD_BUTTON_TITLE_MAX, CARD_SUBTITLE_MAX, CARD_TITLE_MAX, toGenericTemplateMessage } from "../messaging/cards.ts"

export const MAX_DOC_BYTES = 25 * 1024 * 1024
export const MAX_DOCS_PER_USER = 30
export const DOC_TITLE_MAX = 80
export const DOC_BUCKET = "dm-documents"
export const DOC_MIME = "application/pdf"
export const DOC_KEY_RE = /^[a-z0-9][a-z0-9_-]{1,39}$/

/** True only when the bytes start with "%PDF-" (the browser-declared type is never trusted). */
export function isPdfMagic(bytes: Uint8Array | null | undefined): boolean {
  return !!bytes && bytes.length >= 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d
}

export type UploadCheck = { ok: true; title: string; size: number } | { ok: false; error: string }

/** Checks the upload request BEFORE a signed upload URL is handed out (the bucket also enforces 25MB + application/pdf). */
export function checkUploadRequest(raw: any): UploadCheck {
  const size = Number(raw?.size)
  if (!Number.isFinite(size) || size <= 0) return { ok: false, error: "Choose a PDF file." }
  if (size > MAX_DOC_BYTES) return { ok: false, error: "PDFs can be at most 25 MB (Instagram's limit)." }
  const type = typeof raw?.contentType === "string" ? raw.contentType.toLowerCase().trim() : ""
  const name = typeof raw?.fileName === "string" ? raw.fileName : ""
  if (type !== DOC_MIME || !/\.pdf$/i.test(name)) return { ok: false, error: "Only PDF files can be sent as documents." }
  const fromName = name.replace(/\.pdf$/i, "").replace(/[_]+/g, " ")
  const title = (typeof raw?.title === "string" && raw.title.trim() ? raw.title : fromName).replace(/\s+/g, " ").trim().slice(0, DOC_TITLE_MAX)
  return title ? { ok: true, title, size } : { ok: false, error: "Give the document a name." }
}

/** "Price List 2026" -> "price-list-2026", unique against `taken`. */
export function docKeyFrom(title: string, taken: Iterable<string> = []): string {
  const used = new Set(taken)
  let base = String(title || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32).replace(/-+$/g, "")
  if (base.length < 2) base = `doc-${base || "x"}`
  if (!used.has(base)) return base
  for (let i = 2; i < 1000; i++) if (!used.has(`${base.slice(0, 36)}-${i}`)) return `${base.slice(0, 36)}-${i}`
  return `${base.slice(0, 28)}-${Date.now().toString(36)}`
}
export const isDocKey = (v: unknown): v is string => typeof v === "string" && DOC_KEY_RE.test(v)

/** Storage path: always "<userId>/<uuid>.pdf", so one account can never point a document at another account's file. */
export function docStoragePath(userId: string | number, uuid: string): string {
  return `${String(userId)}/${uuid}.pdf`
}
export function isOwnDocPath(userId: string | number, path: unknown): path is string {
  return typeof path === "string" && new RegExp(`^${String(userId).replace(/\D/g, "")}/[0-9a-f-]{36}\\.pdf$`).test(path) && /^\d+$/.test(String(userId))
}

/** The Instagram message for a PDF. */
export function fileAttachmentMessage(url: string) {
  return { attachment: { type: "file", payload: { url } } }
}

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s)
/** Fallback when Instagram refuses the file: a card with an "Open PDF" link button. */
export function documentLinkFallback(title: string, url: string) {
  return toGenericTemplateMessage([{ title: cut(title || "Document", CARD_TITLE_MAX), subtitle: cut("Tap to open the PDF", CARD_SUBTITLE_MAX), buttons: [{ type: "web_url", url, title: cut("Open PDF", CARD_BUTTON_TITLE_MAX) }] }])
}
