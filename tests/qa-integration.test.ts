// QA (integration of growth branches): cross-feature regressions found while testing feat/growth-all.
import test from "node:test"
import assert from "node:assert/strict"
import { paidRevenueInput } from "../lib/payments/owner-link.ts"
import { createRevenueRecorder } from "../lib/revenue/record.ts"
import fs from "node:fs"
import { followupDecision, type FollowupFacts } from "../lib/agent/goals.ts"

const C1 = "22222222-2222-4222-8222-222222222222"

test("payments -> revenue: a paid link keeps the contact's first-touch source (ad click), not the send path", async () => {
  const row = { igsid: "555", amount_paise: 49_900, automation_id: null, media_id: null, source: "rule" }
  const input = paidRevenueInput("42", row, { linkId: "plink_X1", paymentId: "pay_P1", amountPaid: 49_900 })
  assert.equal(input.source, null, "payment_links.source (rule/flow/agent) is not a first-touch source")
  const inserts: any[][] = []
  const q = (async (sql: string, v: any[] = []) => {
    if (/FROM contacts c/.test(sql)) return [{ id: C1, igsid: "555", custom_fields: { source: "ad:120200000000001" }, lead_media_id: null, agent_media_id: null }]
    if (/INSERT INTO revenue_events/.test(sql)) { inserts.push(v); return [{ id: "1" }] }
    return []
  }) as any
  const r = await createRevenueRecorder(q)(input)
  assert.equal(r.ok && r.sourceKind, "ad")
  assert.equal(inserts[0][8], "ad:120200000000001", "revenue by source shows the ad")
  assert.equal(inserts[0][3], "pay_P1")
})

test("payments -> revenue: amount is integer paise; a missing/zero/fractional amount_paid falls back to the link amount", () => {
  const row = { igsid: "555", amount_paise: "49900" }
  assert.equal(paidRevenueInput("42", row, { linkId: "plink_X1", paymentId: null, amountPaid: null }).amountPaise, 49_900)
  assert.equal(paidRevenueInput("42", row, { linkId: "plink_X1", paymentId: null, amountPaid: 0 }).amountPaise, 49_900)
  assert.equal(paidRevenueInput("42", row, { linkId: "plink_X1", paymentId: null, amountPaid: 499.5 }).amountPaise, 49_900)
  assert.equal(paidRevenueInput("42", row, { linkId: "plink_X1", paymentId: "pay_1", amountPaid: 50_000 }).amountPaise, 50_000)
  assert.equal(paidRevenueInput("42", row, { linkId: "plink_X1", paymentId: null, amountPaid: null }).paymentId, "plink_X1")
})

test("handover: the AI follow-up is never sent while another app owns the chat", () => {
  const inbound = Date.parse("2026-11-15T10:00:00Z")
  const f: FollowupFacts = { enabled: true, now: inbound + 3 * 3600_000 + 60_000, dueAt: inbound + 3 * 3600_000, scheduledAt: inbound + 60_000, sentAt: null, status: "active", goalStatus: "started", humanHandled: false, lastInboundAt: inbound, lastInboundText: "how much?" }
  assert.deepEqual(followupDecision(f), { send: true })
  assert.deepEqual(followupDecision({ ...f, ownedElsewhere: false }), { send: true })
  assert.deepEqual(followupDecision({ ...f, ownedElsewhere: true }), { send: false, reason: "other_app_owns_chat", final: true })
})

test("handover: follow-up cron and delayed-step scheduler check the thread owner before sending", () => {
  const cron = fs.readFileSync("app/api/cron/agent-followups/route.ts", "utf8")
  assert.match(cron, /ownedElsewhere:\s*await threadBlocked\(row\.user_id, row\.igsid\)/)
  assert.ok(cron.indexOf("threadBlocked(") < cron.indexOf("sendSteps("))
  const sched = fs.readFileSync("lib/messaging/scheduler.ts", "utf8")
  const body = sched.slice(sched.indexOf("async function processBatch"))
  assert.ok(body.indexOf("threadBlocked(job.user_id, job.psid)") > 0, "scheduler checks the owner")
  assert.ok(body.indexOf("threadBlocked(") < body.indexOf("sendSteps("), "before the first send")
})

test("queue + blocks: a skipped Payment link step never makes the worker resend an already-sent step", async () => {
  const { queuedRunOutcome, remainingContent } = await import("../lib/outbound/pacing.ts")
  const content = { steps: [{ text: "A" }, { type: "payment_link", product_key: "course" }, { text: "B" }, { text: "C" }] }
  // A sent, block skipped (no keys), B sent, C failed (network) -> retry must start at C only.
  const r = { ok: false, results: [{ ok: true }, { ok: false }, { ok: true }, { ok: false }] }
  const o = queuedRunOutcome(r)
  assert.equal(o.done, false)
  if (!o.done) {
    assert.equal(o.anySent, true)
    assert.deepEqual(remainingContent(content, o.resumeAt)!.steps.map((s: any) => s.text), ["C"])
  }
  // Every step reached went out except a skipped block in the middle: the job is done, not failed.
  assert.deepEqual(queuedRunOutcome({ ok: false, results: [{ ok: true }, { ok: false }, { ok: true }] }), { done: true })
  // A lone unbuildable block: nothing sent, not done.
  assert.deepEqual(queuedRunOutcome({ ok: false, results: [{ ok: false }] }), { done: false, resumeAt: 0, anySent: false })
  // The rest went to the delayed-step scheduler.
  assert.deepEqual(queuedRunOutcome({ ok: true, scheduled: true, results: [] }), { done: true })
  const w = fs.readFileSync("lib/outbound/worker.ts", "utf8")
  assert.match(w, /remainingContent\(p\.content, outcome\.resumeAt\)/)
})

test("queue + human handoff: a queued DM reply is cancelled if a teammate took the chat while it waited", () => {
  const w = fs.readFileSync("lib/outbound/worker.ts", "utf8")
  const body = w.slice(w.indexOf("async function processOne"))
  const check = body.indexOf("humanHandling(job.user_id, job.psid)")
  assert.ok(check > 0, "worker re-checks human_handled")
  assert.ok(check < body.indexOf("sendSteps("), "before sending")
  assert.match(w, /SELECT human_handled FROM conversations WHERE user_id=\$1 AND recipient_id=\$2/)
})

test("roles: the hand-added guards on the integrated routes use the intended permission on every mutating handler", async () => {
  const { can } = await import("../lib/roles/matrix.ts")
  const expected: Record<string, string> = {
    "app/api/automations/rewind/route.ts": "automations.write",
    "app/api/inbox/conversations/thread-control/route.ts": "inbox.reply",
    "app/api/ai-agent/gaps/route.ts": "ai_agent.write",
    "app/api/ai-agent/goals/route.ts": "ai_agent.write",
    "app/api/documents/route.ts": "content.write",
    "app/api/payments/products/route.ts": "settings.manage",
    "app/api/payments/settings/route.ts": "settings.manage",
    "app/api/ai-agent/knowledge/route.ts": "ai_agent.write",
    "app/api/automations/route.ts": "automations.write",
  }
  for (const [f, perm] of Object.entries(expected)) {
    const src = fs.readFileSync(f, "utf8")
    for (const m of src.matchAll(/export async function (POST|PUT|PATCH|DELETE)\b[\s\S]*?(?=\nexport async function|$)/g)) {
      const first = /requireRole\(request, "([a-z_.]+)"/.exec(m[0])
      assert.equal(first?.[1], perm, `${f} ${m[1]}`)
      // The guard runs before the body is read or anything is written.
      assert.ok(m[0].indexOf("requireRole(") < Math.min(...["request.json(", "readJsonLimited(", "rawQuery(", "Store()"].map((s) => (m[0].indexOf(s) < 0 ? Infinity : m[0].indexOf(s)))), `${f} ${m[1]} guard first`)
    }
  }
  // Razorpay keys: only owner/admin; inbox agents and viewers can never send money links on their own or touch keys.
  assert.deepEqual(["owner", "admin", "editor", "viewer", "agent"].filter((r) => can(r, "settings.manage")), ["owner", "admin"])
  // The paid webhook is signature-only: no session, no role, and nothing is read before the account's own secret.
  const wh = fs.readFileSync("lib/payments/service.ts", "utf8")
  const h = wh.slice(wh.indexOf("export async function handlePaidWebhook"))
  assert.ok(h.indexOf("verifyWebhookSignature(") < h.indexOf("parsePaymentLinkPaid("))
  assert.ok(h.indexOf("verifyWebhookSignature(") < h.indexOf("markPaid("))
})

test("crons: the new cron routes refuse callers without the service secret", () => {
  for (const f of ["app/api/cron/outbound/route.ts", "app/api/cron/agent-followups/route.ts"]) {
    const src = fs.readFileSync(f, "utf8")
    const g = src.slice(src.indexOf("export async function GET"))
    assert.match(g, /^export async function GET\(request: NextRequest\) \{\n  if \(!isServiceAuthorized\(request\.headers\)\) return NextResponse\.json\(\{ error: "Unauthorized" \}, \{ status: 401 \}\)/)
  }
})
