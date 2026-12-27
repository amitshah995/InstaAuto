import { getSupabaseServerClient } from "@/lib/supabase-server"
import { expandLinksForUser } from "@/lib/links/store"
import { expandTokens } from "@/lib/links/core"
import { getEntitlement, releaseDm, reserveDm, type Entitlement } from "@/lib/billing/usage"
import { createPaymentLink } from "@/lib/payments/payment-link"
import { classifyFailure, withRetry, type MetaError } from "@/lib/messaging/retry"
import { describeCards, isSendableElement, normalizeCards, toGenericTemplateMessage } from "@/lib/messaging/cards"
import { buildQuickRepliesApi } from "@/lib/messaging/quick-replies"
import { DM_WINDOW_MS, PRIVATE_REPLY_WINDOW_MS, recordFailedSend } from "@/lib/messaging/failed-sends"
import { isNotThreadOwnerError } from "@/lib/handover/protocol"
import { markSendRefused } from "@/lib/handover/store"
import { getAdWindowUntil } from "@/lib/ads/store"
import { buildBlockMessage, isBlockStep, type BuiltBlock } from "@/lib/messaging/blocks"

/**
 * Shared DM sending for the webhook and the scheduled-message cron.
 *
 * Delays: short delays (<= INLINE_MAX_DELAY_S) wait inside the request as before.
 * Longer delays are stored as a durable job (scheduled_messages) and sent later by
 * /api/cron/process-scheduled — but only when SCHEDULER_ENABLED=1, so nothing
 * changes until the migration and the cron are set up.
 */

export const INLINE_MAX_DELAY_S = 5
export const MESSAGING_WINDOW_MS = 24 * 60 * 60 * 1000

export function schedulerEnabled() {
  return process.env.SCHEDULER_ENABLED === "1"
}

export interface GraphSendResult {
  ok: boolean
  messageId?: string
  status?: number
  error?: MetaError | null
  networkError?: boolean
  attempts: number
  retryAfterSec?: number
}

/**
 * POSTs one message to the Instagram Graph API with retry for transient errors only
 * (429, 5xx, network, Meta rate-limit codes). Permanent errors return immediately.
 * Used by sendSteps and by the scheduler's stored-failure retry.
 * The token only travels in the request URL and is never logged.
 */
export async function postGraphMessage(
  accessToken: string,
  apiBody: unknown,
  opts: { maxAttempts?: number } = {},
): Promise<GraphSendResult> {
  const r = await withRetry<{ messageId?: string }>(
    async () => {
      try {
        const res = await fetch(
          `https://graph.instagram.com/v24.0/me/messages?access_token=${encodeURIComponent(accessToken)}`,
          { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(apiBody) },
        )
        const json: any = await res.json().catch(() => ({}))
        const retryAfter = Number(res.headers.get("retry-after"))
        if (json?.error || !res.ok) {
          return {
            ok: false,
            status: res.status,
            error: (json?.error as MetaError) ?? { message: `HTTP ${res.status}` },
            retryAfterSec: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined,
          }
        }
        return { ok: true, value: { messageId: json.message_id }, status: res.status }
      } catch {
        return { ok: false, networkError: true }
      }
    },
    { maxAttempts: opts.maxAttempts ?? 3 },
  )
  return {
    ok: r.outcome.ok,
    messageId: r.outcome.value?.messageId,
    status: r.outcome.status,
    error: r.outcome.error,
    networkError: r.outcome.networkError,
    attempts: r.attempts,
    retryAfterSec: r.outcome.retryAfterSec,
  }
}

export type SendResult = {
  text: string
  ok: boolean
  messageId?: string
  error?: string
  quota?: boolean
  /** Raw failure details so the outbound queue (lib/outbound/*) can decide whether to retry. */
  failure?: { status?: number; error?: MetaError | null; networkError?: boolean; retryAfterSec?: number }
}

export type SendCtx = {
  userId: number
  /** Latest time a delayed send may still go out (Meta 24h window). Default: now + 24h. */
  windowUntil?: Date
  /** false when the caller retries failures itself (the outbound queue); default true writes failed_sends. */
  recordFailures?: boolean
}

export async function enqueueJob(
  ctx: SendCtx,
  job: { kind: "steps" | "flow"; psid: string; payload: any; delaySeconds: number },
): Promise<boolean> {
  const supabase = await getSupabaseServerClient()
  const now = Date.now()
  const runAt = new Date(now + job.delaySeconds * 1000)
  let expires = ctx.windowUntil ?? new Date(now + MESSAGING_WINDOW_MS)
  // A chat started from a Click-to-Direct ad may stay open up to 7 days (lib/ads/referral.ts). Null without migration 43.
  if (!ctx.windowUntil) {
    const adUntil = await getAdWindowUntil(ctx.userId, job.psid)
    if (adUntil && adUntil > expires.getTime()) expires = new Date(adUntil)
  }
  if (runAt.getTime() > expires.getTime()) return false // would land outside the window — don't queue
  const { error } = await supabase.from("scheduled_messages").insert({
    user_id: ctx.userId,
    kind: job.kind,
    psid: job.psid,
    payload: job.payload,
    run_at: runAt.toISOString(),
    expires_at: expires.toISOString(),
  })
  if (error) {
    console.error("[scheduler] enqueue failed:", error)
    return false
  }
  return true
}

/**
 * Sends a response as one or more sequential DM steps.
 * firstRecipient is { comment_id } for a comment private reply, or { id: psid } otherwise.
 * Every step after the first always targets psid.
 */
export async function sendSteps(
  accessToken: string,
  firstRecipient: any,
  psid: string,
  content: any,
  ctx?: SendCtx,
): Promise<{ ok: boolean; results: SendResult[]; scheduled?: boolean }> {
  const steps: any[] =
    Array.isArray(content.steps) && content.steps.length > 0
      ? content.steps
      : [{ text: content.message, card: content.card, quick_replies: content.quick_replies, cards: content.cards, delay_seconds: content.delay_seconds }]

  const results: SendResult[] = []
  let allOk = true
  // Plan lookup once per sequence (not per step). Only metered when we know whose account this is.
  const entitlement: Entitlement | null = ctx ? await getEntitlement(ctx.userId) : null

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]
    const delay = step.delay_seconds || 0

    if (delay > INLINE_MAX_DELAY_S && ctx && schedulerEnabled()) {
      // Hand the rest of the sequence to the cron; the delay is consumed by run_at.
      const rest = steps.slice(i).map((s, idx) => (idx === 0 ? { ...s, delay_seconds: 0 } : s))
      const queued = await enqueueJob(ctx, {
        kind: "steps",
        psid,
        payload: { steps: rest, firstRecipient: i === 0 ? firstRecipient : { id: psid } },
        delaySeconds: delay,
      })
      if (queued) return { ok: allOk, results, scheduled: true }
      console.warn("[scheduler] could not queue, falling back to inline wait")
    }
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay * 1000))

    const apiBody: any = { recipient: i === 0 ? firstRecipient : { id: psid } }
    let textLog = ""

    // Without an account context a {link:..} token cannot be resolved, so strip it rather than send it raw.
    const expand = async (t: string | undefined | null) =>
      !t ? "" : ctx ? expandLinksForUser(ctx.userId, t) : expandTokens(t, new Map())
    // A step holds either `cards` (carousel, 1..10, clamped to Meta's limits) or a legacy single `card` (sent as before,
    // untouched, so existing rules and the follow-gate card behave exactly as they always did).
    // Carousel cards that Meta would refuse (a title and nothing else) are dropped; if none are left the legacy card is used.
    const carouselCards: any[] = Array.isArray(step.cards) ? normalizeCards({ cards: step.cards }).filter(isSendableElement) : []
    const stepCards: any[] = carouselCards.length > 0 ? carouselCards : step.card ? [step.card] : []
    // Payment link / Document blocks are built from owner data at send time (lib/messaging/blocks.ts). Not buildable -> skipped.
    const block: BuiltBlock | null = isBlockStep(step) ? (ctx ? await buildBlockMessage(step, { userId: ctx.userId, source: "rule" }, psid) : { ok: false, textLog: "[Block]", error: "No account context" }) : null
    if (block && !block.ok) {
      results.push({ text: block.textLog, ok: false, error: block.error })
      allOk = false
      continue
    }
    if (block?.ok) {
      apiBody.message = block.message
      textLog = block.textLog
    } else if (stepCards.length > 0) {
      let payUnavailable = false
      const elements: Record<string, unknown>[] = []
      for (const card of stepCards) {
        const builtButtons = await Promise.all((card.buttons || []).map(async (b: any) => {
          if (b.type === "pay") {
            // "Pay" button: create a Razorpay Payment Link now and send it as a normal link button.
            // Disabled/misconfigured -> no link, and the whole step is skipped below (never send a dead button).
            const link = ctx ? await createPaymentLink({ amountInr: b.amount_inr, description: b.description || card.title, userId: ctx.userId, psid }) : null
            if (!link) {
              payUnavailable = true
              return null
            }
            return { type: "web_url", title: b.title, url: link.url, payload: undefined }
          }
          return {
            type: b.type,
            title: b.title,
            url: b.url ? await expand(b.url) : undefined,
            payload: b.payload || undefined,
          }
        }))
        if (payUnavailable) break
        const element: any = { title: card.title, buttons: builtButtons.filter(Boolean) }
        if (card.subtitle) element.subtitle = card.subtitle
        if (card.image_url && card.image_url.startsWith("http")) element.image_url = card.image_url
        elements.push(element)
      }
      if (payUnavailable) {
        console.warn("[payments] pay button skipped: payment links are not enabled or could not be created")
        results.push({ text: describeCards(stepCards), ok: false, error: "Payment link unavailable (payment links are not enabled, or Razorpay could not create the link)" })
        allOk = false
        break
      }
      apiBody.message = toGenericTemplateMessage(elements)
      textLog = describeCards(stepCards)
    } else {
      const finalText = await expand(step.text)
      apiBody.message = { text: finalText }
      // Quick reply chips ride on text messages only (max 13, title max 20 chars; see lib/messaging/quick-replies.ts).
      const chips = buildQuickRepliesApi(step.quick_replies)
      if (chips.length > 0 && finalText) apiBody.message.quick_replies = chips
      textLog = finalText
    }

    // Quota: reserve one DM before sending (atomic). When the plan limit is reached, stop with a
    // friendly message instead of sending; nothing is retried because the limit resets later.
    if (ctx && entitlement) {
      const q = await reserveDm(ctx.userId, entitlement)
      if (!q.allowed) {
        results.push({ text: textLog, ok: false, error: q.message, quota: true })
        allOk = false
        break
      }
    }

    // Retry transient Meta errors briefly inline (webhook stays fast: ~2s worst case), permanent ones fail at once.
    let sent = await postGraphMessage(accessToken, apiBody)
    // Meta documents quick replies for normal DMs; whether a private reply to a comment accepts them is not
    // documented. If that very first message is rejected as an invalid request, resend it once as plain text so the
    // person still gets the DM (they can then type the answer).
    if (!sent.ok && apiBody.message?.quick_replies && i === 0 && firstRecipient?.comment_id && sent.error?.code === 100) {
      console.warn("[v0] ⚠️ Private reply rejected with quick replies; resending without them")
      delete apiBody.message.quick_replies
      sent = await postGraphMessage(accessToken, apiBody)
    }
    // A document Instagram refuses (file type, size) is resent once as a link button instead.
    if (!sent.ok && block?.ok && block.fallback && !sent.networkError) {
      apiBody.message = block.fallback
      sent = await postGraphMessage(accessToken, apiBody)
    }
    if (!sent.ok) {
      // A DM that never went out is not billed.
      if (ctx && entitlement) await releaseDm(ctx.userId)
      const errText = sent.networkError ? "Network error talking to Instagram" : JSON.stringify(sent.error)
      console.error(`[v0] 🔴 Step ${i + 1}/${steps.length} send failed after ${sent.attempts} attempt(s):`, sent.networkError ? "network" : errText)
      results.push({ text: textLog, ok: false, error: errText, failure: { status: sent.status, error: sent.error, networkError: sent.networkError, retryAfterSec: sent.retryAfterSec } })
      allOk = false
      // Another app (e.g. Meta Business AI) owns this chat: remember it so nothing else is sent until Meta passes it back.
      if (ctx && isNotThreadOwnerError(sent.error)) await markSendRefused(ctx.userId, psid)
      // Persist it so the creator sees it and transient failures are retried by the scheduler.
      if (ctx && ctx.recordFailures !== false) {
        const cls = classifyFailure({ status: sent.status, error: sent.error, networkError: sent.networkError })
        // Private replies to a comment live 7 days; plain DMs only inside the 24h window.
        const isPrivateReply = i === 0 && !!(firstRecipient && firstRecipient.comment_id)
        const windowUntil = ctx.windowUntil ?? new Date(Date.now() + (isPrivateReply ? PRIVATE_REPLY_WINDOW_MS : DM_WINDOW_MS))
        await recordFailedSend({
          userId: ctx.userId,
          recipient: apiBody.recipient,
          psid,
          apiBody,
          restSteps: steps.slice(i + 1),
          preview: textLog,
          classification: cls,
          errorCode: sent.error?.code,
          errorSubcode: sent.error?.error_subcode,
          errorMessage: sent.error?.message,
          windowUntil,
        })
      }
      break // stop the sequence on first failure — don't send later steps out of order
    }
    results.push({ text: textLog, ok: true, messageId: sent.messageId })
  }

  return { ok: allOk, results }
}
