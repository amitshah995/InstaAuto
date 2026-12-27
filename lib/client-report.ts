/**
 * Monthly client report (white-label-lite): pure aggregation and CSV.
 *
 * Who calls this:
 *  - lib/client-report-data.ts gathers raw numbers from the database and calls buildMonthlyReport().
 *  - app/dashboard/reports/monthly/page.tsx renders/prints it and calls reportToCsv() for the download.
 *  - tests/client-report.test.ts.
 * Why pure: month boundaries, percentage changes and rates are where reports go subtly wrong (division by zero,
 * December -> January, leap years). Money is integer paise only; nothing here uses floats for money.
 */

export interface MonthCounts {
  commentsMatched: number
  dmsSent: number
  dmsFailed: number
  newContacts: number
  newLeads: number
  linkClicks: number
  /** Attributed revenue in integer paise (0 before migration 62). */
  revenuePaise: number
  payments: number
}

export interface AutomationMonth {
  id: string
  name: string
  matched: number
  sent: number
  failed: number
  revenuePaise?: number
}

export interface MonthlyReport {
  month: string // YYYY-MM
  label: string // "November 2026"
  from: string
  to: string
  current: MonthCounts
  previous: MonthCounts
  change: Record<keyof MonthCounts, number | null>
  followers: { start: number | null; end: number | null; change: number | null }
  /** DMs sent per comment matched, whole percent. */
  replyRate: number | null
  /** Payments per 100 DMs sent (whole percent). */
  conversionRate: number | null
  topAutomations: (AutomationMonth & { sendRate: number | null })[]
  currency: "INR"
}

const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/
const NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]

const pad = (n: number) => String(n).padStart(2, "0")
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate() // m is 1-based

/** "2026-11" -> first/last day of it and of the month before. null when the month is not valid. */
export function monthRange(month: string): { from: string; to: string; prevFrom: string; prevTo: string; label: string } | null {
  const m = MONTH_RE.exec(month)
  if (!m) return null
  const y = Number(m[1])
  const mo = Number(m[2])
  const py = mo === 1 ? y - 1 : y
  const pm = mo === 1 ? 12 : mo - 1
  return {
    from: `${y}-${pad(mo)}-01`,
    to: `${y}-${pad(mo)}-${pad(lastDay(y, mo))}`,
    prevFrom: `${py}-${pad(pm)}-01`,
    prevTo: `${py}-${pad(pm)}-${pad(lastDay(py, pm))}`,
    label: `${NAMES[mo - 1]} ${y}`,
  }
}

/** The month before `now` (reports are usually sent for the finished month). */
export function previousMonth(now: Date = new Date()): string {
  const y = now.getUTCFullYear()
  const m = now.getUTCMonth() // 0-based: this is already "last month" 1-based
  return m === 0 ? `${y - 1}-12` : `${y}-${pad(m)}`
}

/** Whole-percent change; null when there is no base to compare with. */
export function pctChange(cur: number, prev: number): number | null {
  if (!Number.isFinite(cur) || !Number.isFinite(prev) || prev <= 0) return null
  return Math.round(((cur - prev) / prev) * 100)
}

/** Whole percent of part/whole; null when whole is 0. */
export function rate(part: number, whole: number): number | null {
  return whole > 0 ? Math.round((part / whole) * 100) : null
}

export function buildMonthlyReport(input: {
  month: string
  current: MonthCounts
  previous: MonthCounts
  followers?: { start: number | null; end: number | null }
  automations?: AutomationMonth[]
}): MonthlyReport | null {
  const r = monthRange(input.month)
  if (!r) return null
  const keys = Object.keys(input.current) as (keyof MonthCounts)[]
  const change = Object.fromEntries(keys.map((k) => [k, pctChange(input.current[k], input.previous[k])])) as MonthlyReport["change"]
  const fs = input.followers?.start ?? null
  const fe = input.followers?.end ?? null
  const top = [...(input.automations ?? [])]
    .sort((a, b) => (b.revenuePaise ?? 0) - (a.revenuePaise ?? 0) || b.sent - a.sent || b.matched - a.matched)
    .slice(0, 5)
    .map((a) => ({ ...a, sendRate: rate(a.sent, a.matched) }))
  return {
    month: input.month,
    label: r.label,
    from: r.from,
    to: r.to,
    current: input.current,
    previous: input.previous,
    change,
    followers: { start: fs, end: fe, change: fs !== null && fe !== null ? fe - fs : null },
    replyRate: rate(input.current.dmsSent, input.current.commentsMatched),
    conversionRate: rate(input.current.payments, input.current.dmsSent),
    topAutomations: top,
    currency: "INR",
  }
}

/** Integer paise -> "₹1,234.50" (string math, no float rounding of money). */
export function formatPaise(paise: number): string {
  const p = Math.trunc(Number(paise) || 0)
  const neg = p < 0
  const abs = Math.abs(p)
  const rupees = Math.floor(abs / 100)
  const rest = abs % 100
  const grouped = rupees.toLocaleString("en-IN")
  return `${neg ? "-" : ""}₹${grouped}${rest ? "." + pad(rest) : ""}`
}

/** Integer paise -> "1234.50" without floating-point division. */
export function paiseToDecimal(paise: number): string {
  const p = Math.trunc(Number(paise) || 0)
  const abs = Math.abs(p)
  return `${p < 0 ? "-" : ""}${Math.floor(abs / 100)}.${pad(abs % 100)}`
}

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : String(v)
  // Neutralise spreadsheet formulas and quote everything.
  const safe = /^[=+\-@\t\r]/.test(s) ? "'" + s : s
  return `"${safe.replace(/"/g, '""')}"`
}

/** Two sections: totals (this month, last month, change) and top automations. */
export function reportToCsv(rep: MonthlyReport, accountLabel: string): string {
  const rows: unknown[][] = [
    ["Report", `${accountLabel} — ${rep.label}`],
    [],
    ["Metric", rep.label, "Previous month", "Change %"],
  ]
  const labels: [keyof MonthCounts, string][] = [
    ["commentsMatched", "Comments matched"],
    ["dmsSent", "DMs sent"],
    ["dmsFailed", "DMs failed"],
    ["newContacts", "New contacts"],
    ["newLeads", "New leads"],
    ["linkClicks", "Link clicks"],
    ["payments", "Payments"],
  ]
  for (const [k, l] of labels) rows.push([l, rep.current[k], rep.previous[k], rep.change[k] ?? ""])
  rows.push(["Revenue (INR)", paiseToDecimal(rep.current.revenuePaise), paiseToDecimal(rep.previous.revenuePaise), rep.change.revenuePaise ?? ""])
  rows.push(["Followers start", rep.followers.start ?? ""], ["Followers end", rep.followers.end ?? ""])
  rows.push([], ["Automation", "Matched", "DMs sent", "Failed", "Revenue (INR)"])
  for (const a of rep.topAutomations) rows.push([a.name, a.matched, a.sent, a.failed, paiseToDecimal(a.revenuePaise ?? 0)])
  return rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n"
}
