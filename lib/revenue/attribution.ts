/**
 * Revenue attribution: pure rules. Decides which Reel, automation and source get credit for a payment, validates
 * money, and aggregates revenue for analytics.
 *
 * Who calls this:
 *  - lib/revenue/record.ts (recordAttributedRevenue) to validate input and resolve attribution before inserting.
 *  - app/api/revenue/route.ts to group rows and compute conversion rates.
 *  - tests/revenue-attribution.test.ts.
 * Model (documented so analytics can be explained to customers):
 *  - Source = FIRST touch: the caller's explicit `source`, else contacts.custom_fields.source (set once when a person
 *    first arrives via an ig.me ref link / QR code, e.g. "ref:diwali"). Ref codes starting with "ad" (ad-, ad_, ads-)
 *    or sources starting with "ad:" count as ads: use such codes in the links you put in ads.
 *  - Automation = LAST touch: the automation the caller says produced the payment (the payment link was sent by it),
 *    else contacts.custom_fields.last_automation_id when present.
 *  - Reel (media id) = the caller's media id, else the automation's post, else the Reel the AI agent talked about,
 *    else the contact's lead Reel.
 *  - Kind: ad / ref from the first-touch source; otherwise the named automation's trigger (comment or dm); otherwise
 *    ai_agent when the AI Sales Agent spoke with the person; otherwise the last automation's trigger; otherwise comment
 *    when a Reel is known; otherwise direct.
 * Money is integer paise; amounts are never floats.
 */

export const SOURCE_KINDS = ["ad", "ref", "comment", "ai_agent", "dm", "direct"] as const
export type SourceKind = (typeof SOURCE_KINDS)[number]

/** ₹100 crore in paise; anything above is a bug, not a sale. */
export const MAX_AMOUNT_PAISE = 100_000_000_000
const PAYMENT_ID_RE = /^[A-Za-z0-9_.:\-]{1,100}$/
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MEDIA_RE = /^\d{5,40}$/

export interface RevenueInput {
  userId: string | number
  contactId?: string | null
  amountPaise: number
  currency?: string
  paymentId: string
  automationId?: string | null
  mediaId?: string | null
  source?: string | null
  /** Optional: identify the contact by Instagram-scoped id when the payment only carries that (Razorpay notes.igsid). */
  igsid?: string | null
}

export type Validated = {
  userId: string
  contactId: string | null
  igsid: string | null
  amountPaise: number
  currency: string
  paymentId: string
  automationId: string | null
  mediaId: string | null
  source: string | null
}

/** Pure: checks and normalises input. Unknown-format optional ids are dropped (never trusted into SQL as-is). */
export function validateRevenueInput(i: RevenueInput): { ok: true; value: Validated } | { ok: false; error: string } {
  const userId = String(i.userId ?? "")
  if (!/^\d{1,25}$/.test(userId)) return { ok: false, error: "Invalid account id" }
  if (!Number.isSafeInteger(i.amountPaise) || i.amountPaise <= 0 || i.amountPaise > MAX_AMOUNT_PAISE) {
    return { ok: false, error: "Amount must be a whole number of paise above 0" }
  }
  const paymentId = String(i.paymentId ?? "").trim()
  if (!PAYMENT_ID_RE.test(paymentId)) return { ok: false, error: "Invalid payment id" }
  const currency = (i.currency || "INR").toUpperCase()
  if (!/^[A-Z]{3}$/.test(currency)) return { ok: false, error: "Invalid currency" }
  const contactId = i.contactId && UUID_RE.test(String(i.contactId)) ? String(i.contactId) : null
  const automationId = i.automationId && UUID_RE.test(String(i.automationId)) ? String(i.automationId) : null
  const mediaId = i.mediaId && MEDIA_RE.test(String(i.mediaId)) ? String(i.mediaId) : null
  const igsid = i.igsid && /^\d{1,40}$/.test(String(i.igsid)) ? String(i.igsid) : null
  const source = typeof i.source === "string" && i.source.trim() ? i.source.trim().slice(0, 80) : null
  return { ok: true, value: { userId, contactId, igsid, amountPaise: i.amountPaise, currency, paymentId, automationId, mediaId, source } }
}

/** Rupees as typed by a person ("499", "499.50") -> paise, or null. String math: no float rounding. */
export function rupeesToPaise(input: unknown): number | null {
  const s = typeof input === "number" ? String(input) : typeof input === "string" ? input.trim().replace(/,/g, "") : ""
  const m = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(s)
  if (!m) return null
  const paise = Number(m[1]) * 100 + Number((m[2] || "").padEnd(2, "0") || 0)
  return paise > 0 && paise <= MAX_AMOUNT_PAISE ? paise : null
}

/** Pure: kind of a first-touch source string. */
export function classifySource(source: string | null | undefined): SourceKind | null {
  if (!source) return null
  const s = source.trim().toLowerCase()
  if (s === "ai_agent" || s === "ai-agent") return "ai_agent"
  if (s === "comment") return "comment"
  if (s.startsWith("ad:") || s.startsWith("ads:") || /^ref:ads?[-_]/.test(s) || s === "ref:ad" || s === "ref:ads") return "ad"
  if (s.startsWith("ref:")) return "ref"
  return null
}

export interface AttributionFacts {
  /** contacts.custom_fields.source */
  contactSource?: string | null
  /** contacts.custom_fields.last_automation_id, verified to belong to the account */
  lastAutomation?: { id: string; triggerSource: string | null; mediaId: string | null } | null
  /** The automation the caller named, verified to belong to the account */
  givenAutomation?: { id: string; triggerSource: string | null; mediaId: string | null } | null
  /** agent_conversations.media_id for this person (non-null = the AI agent talked to them) */
  agentMediaId?: string | null
  /** contacts.lead_media_id */
  leadMediaId?: string | null
}

export interface Attribution {
  automationId: string | null
  mediaId: string | null
  source: string | null
  sourceKind: SourceKind
}

export function resolveAttribution(v: Pick<Validated, "automationId" | "mediaId" | "source">, f: AttributionFacts): Attribution {
  const auto = f.givenAutomation ?? f.lastAutomation ?? null
  const source = v.source ?? f.contactSource ?? null
  const agentTalked = f.agentMediaId !== undefined && f.agentMediaId !== null
  const mediaId = v.mediaId ?? auto?.mediaId ?? (agentTalked && f.agentMediaId ? f.agentMediaId : null) ?? f.leadMediaId ?? null
  const byTrigger = (t: string | null | undefined): SourceKind => (t === "comment" ? "comment" : "dm")
  let kind: SourceKind | null = classifySource(source)
  if (kind === null) {
    // The automation the caller named is the strongest signal; then the AI agent; then the last automation; then a Reel.
    if (f.givenAutomation) kind = byTrigger(f.givenAutomation.triggerSource)
    else if (agentTalked) kind = "ai_agent"
    else if (f.lastAutomation) kind = byTrigger(f.lastAutomation.triggerSource)
    else if (mediaId) kind = "comment"
    else kind = "direct"
  }
  return { automationId: auto?.id ?? null, mediaId, source, sourceKind: kind }
}

/** Whole percent; null when nothing was sent. */
export function conversionRate(paidCount: number, dmsSent: number): number | null {
  return dmsSent > 0 ? Math.round((paidCount / dmsSent) * 1000) / 10 : null
}

export interface RevenueRow {
  amount_paise: number | string
  automation_id: string | null
  media_id: string | null
  source_kind: string
  currency: string
}

/** Pure: sums integer paise per key (INR only; other currencies are counted separately and not mixed in). */
export function groupRevenue(rows: RevenueRow[], key: "automation_id" | "media_id" | "source_kind"): { key: string; payments: number; amountPaise: number }[] {
  const map = new Map<string, { payments: number; amountPaise: number }>()
  for (const r of rows) {
    if (r.currency !== "INR") continue
    const k = r[key] ?? "none"
    const amt = typeof r.amount_paise === "number" ? r.amount_paise : Number(r.amount_paise)
    if (!Number.isSafeInteger(amt)) continue
    const cur = map.get(k) ?? { payments: 0, amountPaise: 0 }
    cur.payments += 1
    cur.amountPaise += amt
    map.set(k, cur)
  }
  return [...map.entries()].map(([k, v]) => ({ key: k, ...v })).sort((a, b) => b.amountPaise - a.amountPaise || b.payments - a.payments)
}

export interface RevenueSummary {
  totals: { amountPaise: number; payments: number; dmsSent: number; conversionRate: number | null }
  byAutomation: { id: string; name: string; payments: number; amountPaise: number; dmsSent: number; conversionRate: number | null }[]
  byMedia: { mediaId: string; payments: number; amountPaise: number }[]
  bySource: { kind: string; payments: number; amountPaise: number }[]
}

/** Pure: builds the analytics view from raw rows (see lib/revenue/queries.ts revenueAnalyticsData). */
export function summarizeRevenue(input: {
  rows: RevenueRow[]
  sentByAutomation: { id: string; n: number }[]
  automations: { id: string; name: string }[]
  dmsSent: number
}): RevenueSummary {
  const inr = input.rows.filter((r) => r.currency === "INR")
  const byAuto = groupRevenue(inr, "automation_id")
  const sent = new Map(input.sentByAutomation.map((s) => [s.id, Number(s.n) || 0]))
  const names = new Map(input.automations.map((a) => [a.id, a.name]))
  const totalPaise = byAuto.reduce((n, x) => n + x.amountPaise, 0)
  const payments = byAuto.reduce((n, x) => n + x.payments, 0)
  return {
    totals: { amountPaise: totalPaise, payments, dmsSent: input.dmsSent, conversionRate: conversionRate(payments, input.dmsSent) },
    byAutomation: byAuto
      .filter((x) => x.key !== "none")
      .map((x) => ({ id: x.key, name: names.get(x.key) ?? "Deleted automation", payments: x.payments, amountPaise: x.amountPaise, dmsSent: sent.get(x.key) ?? 0, conversionRate: conversionRate(x.payments, sent.get(x.key) ?? 0) })),
    byMedia: groupRevenue(inr, "media_id").filter((x) => x.key !== "none").map((x) => ({ mediaId: x.key, payments: x.payments, amountPaise: x.amountPaise })),
    bySource: groupRevenue(inr, "source_kind").map((x) => ({ kind: x.key, payments: x.payments, amountPaise: x.amountPaise })),
  }
}

const KIND_LABEL: Record<string, string> = { ad: "ads", ref: "links and QR codes", comment: "comment automations", ai_agent: "the AI Sales Agent", dm: "DM automations", direct: "direct sales" }

/** Integer paise -> "₹1,234" / "₹1,234.50" (no floats). */
export function rupees(paise: number): string {
  const abs = Math.abs(Math.trunc(paise))
  const r = Math.floor(abs / 100).toLocaleString("en-IN")
  const rest = abs % 100
  return `${paise < 0 ? "-" : ""}₹${r}${rest ? "." + String(rest).padStart(2, "0") : ""}`
}

/** Pure: up to 3 short, plain-English insights for the dashboard home card. */
export function buildInsights(s: RevenueSummary, days: number): string[] {
  const out: string[] = []
  if (s.totals.payments === 0) {
    out.push(`No attributed payments in the last ${days} days. Add a payment button to an automation, or use “Mark as paid” on a contact after a sale.`)
    return out
  }
  out.push(`${rupees(s.totals.amountPaise)} from ${s.totals.payments} payment${s.totals.payments === 1 ? "" : "s"} in the last ${days} days.`)
  const top = s.byAutomation[0]
  if (top) out.push(`Top earner: “${top.name}” with ${rupees(top.amountPaise)}${top.conversionRate !== null ? ` (${top.conversionRate}% of its DMs paid)` : ""}.`)
  const src = s.bySource[0]
  if (src && s.totals.amountPaise > 0) {
    const share = Math.round((src.amountPaise * 100) / s.totals.amountPaise)
    out.push(`${share}% of revenue came from ${KIND_LABEL[src.kind] ?? src.kind}.`)
  }
  return out.slice(0, 3)
}
