// Monthly client report math (lib/client-report.ts) and the shared range counts SQL scoping.
import test from "node:test"
import assert from "node:assert/strict"
import { buildMonthlyReport, formatPaise, monthRange, paiseToDecimal, pctChange, previousMonth, rate, reportToCsv, type MonthCounts } from "../lib/client-report.ts"
import { rangeCounts } from "../lib/analytics/range-counts.ts"

const zero: MonthCounts = { commentsMatched: 0, dmsSent: 0, dmsFailed: 0, newContacts: 0, newLeads: 0, linkClicks: 0, revenuePaise: 0, payments: 0 }

test("monthRange: lengths, leap years and January", () => {
  assert.deepEqual(monthRange("2026-11"), { from: "2026-11-01", to: "2026-11-30", prevFrom: "2026-10-01", prevTo: "2026-10-31", label: "November 2026" })
  assert.equal(monthRange("2028-02")!.to, "2028-02-29")
  assert.equal(monthRange("2027-03")!.prevTo, "2027-02-28")
  assert.deepEqual([monthRange("2027-01")!.prevFrom, monthRange("2027-01")!.prevTo], ["2026-12-01", "2026-12-31"])
  assert.equal(monthRange("2026-13"), null)
  assert.equal(monthRange("2026-1"), null)
  assert.equal(previousMonth(new Date("2027-01-15T00:00:00Z")), "2026-12")
  assert.equal(previousMonth(new Date("2026-12-27T00:00:00Z")), "2026-11")
})

test("pctChange / rate guard division by zero", () => {
  assert.equal(pctChange(150, 100), 50)
  assert.equal(pctChange(50, 100), -50)
  assert.equal(pctChange(10, 0), null)
  assert.equal(rate(1, 3), 33)
  assert.equal(rate(5, 0), null)
})

test("buildMonthlyReport aggregates and ranks", () => {
  const rep = buildMonthlyReport({
    month: "2026-11",
    current: { ...zero, commentsMatched: 200, dmsSent: 180, payments: 9, revenuePaise: 449_100 },
    previous: { ...zero, commentsMatched: 100, dmsSent: 90, payments: 3, revenuePaise: 0 },
    followers: { start: 1000, end: 1250 },
    automations: [
      { id: "a", name: "Price", matched: 100, sent: 90, failed: 1 },
      { id: "b", name: "Link", matched: 50, sent: 40, failed: 0, revenuePaise: 100 },
      ...Array.from({ length: 6 }, (_, i) => ({ id: `x${i}`, name: `x${i}`, matched: 1, sent: 1, failed: 0 })),
    ],
  })!
  assert.equal(rep.change.commentsMatched, 100)
  assert.equal(rep.change.revenuePaise, null, "no base -> no %")
  assert.equal(rep.followers.change, 250)
  assert.equal(rep.replyRate, 90)
  assert.equal(rep.conversionRate, 5)
  assert.equal(rep.topAutomations.length, 5)
  assert.equal(rep.topAutomations[0].id, "b", "revenue ranks first")
  assert.equal(rep.topAutomations[1].sendRate, 90)
  assert.equal(buildMonthlyReport({ month: "bad", current: zero, previous: zero }), null)
})

test("money formatting uses integer paise", () => {
  assert.equal(formatPaise(449_100), "₹4,491")
  assert.equal(formatPaise(123_456_789), "₹12,34,567.89")
  assert.equal(formatPaise(5), "₹0.05")
  assert.equal(paiseToDecimal(1999), "19.99")
  assert.equal(paiseToDecimal(-250), "-2.50")
})

test("CSV: quoted, formula-safe", () => {
  const rep = buildMonthlyReport({ month: "2026-11", current: { ...zero, revenuePaise: 1050 }, previous: zero, automations: [{ id: "a", name: '=HYPERLINK("x")', matched: 1, sent: 1, failed: 0 }] })!
  const csv = reportToCsv(rep, "@shop")
  assert.match(csv, /"Revenue \(INR\)","10.50","0.00",""/)
  assert.match(csv, /"'=HYPERLINK\(""x""\)"/)
})

test("rangeCounts: every query scoped to $1 = account, tolerant of missing tables", async () => {
  const calls: any[] = []
  const q = (async (sql: string, v: any[]) => {
    calls.push({ sql, v })
    if (/link_clicks/.test(sql)) throw new Error('relation "link_clicks" does not exist')
    return [{ n: 2 }]
  }) as any
  const c = await rangeCounts(q, "77", "2026-11-01", "2026-11-30")
  assert.equal(c.linkClicks, 0)
  assert.equal(c.dmsSent, 2)
  for (const x of calls) {
    assert.deepEqual(x.v, ["77", "2026-11-01", "2026-11-30"])
    assert.match(x.sql, /user_id=\$1/)
  }
})
