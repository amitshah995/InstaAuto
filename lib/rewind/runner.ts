/**
 * Rewind runner: scans recent comments of a post (or recent posts) and queues ONE private reply per eligible comment.
 *
 * Who calls this: app/api/automations/rewind/route.ts (start: first scan step inline, cancel, status) and
 * lib/outbound/worker.ts via app/api/cron/outbound (advanceRewindRuns continues long scans every minute).
 * Why: see lib/rewind/plan.ts. Safety rules enforced here:
 *  - a comment is claimed in processed_events as `comment_<id>` BEFORE queuing, the same key the live webhook and the
 *    reconcile cron use, so a comment answered live is skipped and a rewound comment is never answered live again;
 *  - "once per person per post" claims are respected;
 *  - chats owned by Meta AI are skipped;
 *  - nothing is sent here: jobs go to outbound_queue (paced, 7-day expiry minus margin, idempotency key per comment);
 *  - at most `cap` (500) private replies per run.
 */
import { getSupabaseServerClient, rawQuery } from "@/lib/supabase-server"
import { enqueue } from "@/lib/outbound/queue"
import { expiryFor, idempotencyKey, privateReplyKey } from "@/lib/outbound/pacing"
import { isOncePerPerson, onceKey } from "@/lib/automations/once"
import { firstNameFrom, resolvePublicReply } from "@/lib/automations/public-reply"
import { threadBlocked } from "@/lib/handover/store"
import {
  COMMENTS_PAGE_SIZE,
  REWIND_CAP,
  REWIND_MAX_MEDIA,
  decideComment,
  mediaToScan,
  parseCommentsPage,
  rewindCutoffMs,
  rewindEligibility,
  type RewindCounts,
  type RewindRule,
} from "@/lib/rewind/plan"

const GRAPH = "https://graph.instagram.com/v24.0"

interface RunRow {
  id: number
  user_id: number
  automation_id: string
  status: string
  media_ids: string[]
  media_index: number
  cursor: string | null
  include_public_reply: boolean
  cap: number
  scanned: number
  queued: number
  skipped: number
  skip_reasons: Record<string, number>
  since: string
  note: string | null
  created_at: string
}

async function claimEvent(eventId: string, type: string): Promise<boolean> {
  const rows = await rawQuery(`INSERT INTO processed_events (event_id, event_type) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING event_id`, [eventId, type])
  return rows.length > 0
}

async function loadUser(userId: number) {
  const supabase = await getSupabaseServerClient()
  const { data } = await supabase.from("users").select("*").eq("id", userId).single()
  return data
}

async function loadRules(userId: number) {
  const supabase = await getSupabaseServerClient()
  const { data } = await supabase.from("automations").select("*").eq("user_id", userId).eq("is_active", true)
  return ((data as RewindRule[]) || []).filter((r) => r.trigger_source === "comment")
}

async function recentMediaIds(token: string): Promise<string[]> {
  try {
    const res = await fetch(`${GRAPH}/me/media?fields=id&limit=${REWIND_MAX_MEDIA}&access_token=${encodeURIComponent(token)}`, { signal: AbortSignal.timeout(10_000) })
    const j: any = await res.json().catch(() => null)
    return Array.isArray(j?.data) ? j.data.map((m: any) => String(m.id)).filter(Boolean) : []
  } catch {
    return []
  }
}

export type StartResult = { ok: true; runId: number } | { ok: false; status: number; error: string }

/** Creates a run for one automation and does the first scan step right away (bounded), so progress shows immediately. */
export async function startRewind(userId: number, automationId: string, opts: { includePublicReply?: boolean } = {}): Promise<StartResult> {
  const rules = await loadRules(userId)
  const supabase = await getSupabaseServerClient()
  const { data: rule } = await supabase.from("automations").select("*").eq("id", automationId).eq("user_id", userId).single()
  const ok = rewindEligibility(rule as RewindRule)
  if (!ok.ok) return { ok: false, status: 400, error: ok.reason }
  const user = await loadUser(userId)
  if (!user?.access_token || user.access_token === "REVOKED") return { ok: false, status: 400, error: "Reconnect Instagram first" }
  const media = mediaToScan(rule as RewindRule, (rule as RewindRule).specific_media_id ? [] : await recentMediaIds(user.access_token))
  if (media.length === 0) return { ok: false, status: 400, error: "No posts found to scan" }
  let runId: number
  try {
    const [row] = await rawQuery<{ id: number }>(
      `INSERT INTO rewind_runs (user_id, automation_id, media_ids, include_public_reply, cap, since)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [userId, automationId, JSON.stringify(media), !!opts.includePublicReply, REWIND_CAP, new Date(rewindCutoffMs(Date.now())).toISOString()],
    )
    runId = row.id
  } catch (e: any) {
    if (e?.code === "23505") return { ok: false, status: 409, error: "Rewind is already running for this automation" }
    console.error("[rewind] could not create run (are migrations 41 and 42 run?):", e?.message)
    return { ok: false, status: 500, error: "Rewind is not set up on this server yet" }
  }
  const [run] = await rawQuery<RunRow>(`SELECT * FROM rewind_runs WHERE id=$1`, [runId])
  await advanceRun(run, user, rules, 8_000)
  return { ok: true, runId }
}

/** Continues one run for up to budgetMs. Saves progress after every page so a timeout loses nothing. */
async function advanceRun(run: RunRow, user: any, rules: RewindRule[], budgetMs: number): Promise<void> {
  const started = Date.now()
  const rule = rules.find((r) => String(r.id) === String(run.automation_id))
  const finishRun = async (status: "done" | "failed", note: string | null) =>
    rawQuery(`UPDATE rewind_runs SET status=$2, note=$3, finished_at=now(), updated_at=now(), locked_at=NULL WHERE id=$1 AND status='running'`, [run.id, status, note])
  if (!rule) return void (await finishRun("failed", "The automation was turned off or deleted"))
  if (!user?.access_token || user.access_token === "REVOKED") return void (await finishRun("failed", "Instagram is not connected"))

  const ownIds = [user.business_account_id, user.page_id, user.id].filter(Boolean).map(String)
  const cutoffMs = Math.max(new Date(run.since).getTime(), rewindCutoffMs(Date.now()))
  const media: string[] = Array.isArray(run.media_ids) ? run.media_ids : []
  let { media_index: mi, cursor, scanned, queued, skipped } = run
  const reasons: Record<string, number> = { ...(run.skip_reasons || {}) }
  const skip = (r: string) => {
    skipped++
    reasons[r] = (reasons[r] ?? 0) + 1
  }
  let lastIndex: number | null = null

  while (mi < media.length && queued < run.cap && Date.now() - started < budgetMs) {
    // Stop if the owner pressed Cancel meanwhile.
    const [cur] = await rawQuery<{ status: string }>(`SELECT status FROM rewind_runs WHERE id=$1`, [run.id])
    if (cur?.status !== "running") return
    const mediaId = media[mi]
    const url =
      `${GRAPH}/${encodeURIComponent(mediaId)}/comments?fields=id,text,timestamp,from{id,username}&limit=${COMMENTS_PAGE_SIZE}` +
      (cursor ? `&after=${encodeURIComponent(cursor)}` : "") +
      `&access_token=${encodeURIComponent(user.access_token)}`
    let page: ReturnType<typeof parseCommentsPage>
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(10_000) })
      page = parseCommentsPage(await res.json().catch(() => null))
    } catch {
      page = { comments: [], after: null, error: "Network error talking to Instagram" }
    }
    if (page.error) {
      // One post we cannot read (deleted, no permission) must not stop the others.
      skip("post_unreadable")
      mi++
      cursor = null
    } else {
      let reachedOld = false
      for (const c of page.comments) {
        if (queued >= run.cap) break
        scanned++
        const d = decideComment(c, { rule, activeCommentRules: rules, mediaId, ownIds, cutoffMs })
        if (d.action === "stop") {
          reachedOld = true
          break
        }
        if (d.action === "skip") {
          skip(d.reason)
          continue
        }
        const igsid = c.fromId as string
        if (await threadBlocked(user.id, igsid)) {
          skip("meta_ai_chat")
          continue
        }
        // Same claim the live webhook uses: if it is taken, this comment was already handled (or is being handled).
        if (!(await claimEvent(`comment_${c.id}`, "comment"))) {
          skip("already_processed")
          continue
        }
        let onceClaim: string | null = null
        if (isOncePerPerson(rule.response_content)) {
          onceClaim = onceKey(String(rule.id), igsid, mediaId)
          if (!(await claimEvent(onceClaim, "once"))) {
            skip("once_per_person")
            continue
          }
        }
        const commentAt = c.timestampMs as number
        const res = await enqueue({
          userId: user.id,
          kind: "private_reply",
          idempotencyKey: privateReplyKey(user.id, c.id),
          psid: igsid,
          commentId: c.id,
          payload: {
            firstRecipient: { comment_id: c.id },
            content: rule.response_content,
            log: { automationId: String(rule.id), eventType: "comment", triggerText: c.text.toLowerCase().trim().slice(0, 300) },
            after: { releaseOnFail: onceClaim ? [onceClaim] : [] },
          },
          expiresAt: new Date(expiryFor("private_reply", commentAt)),
          automationId: String(rule.id),
          rewindRunId: run.id,
        })
        if (res === "duplicate") {
          skip("already_queued")
          continue
        }
        queued++
        if (run.include_public_reply) {
          const choice = resolvePublicReply(rule.response_content, { username: c.username, firstName: firstNameFrom(null, c.username) }, { lastIndex })
          if (choice.text) {
            lastIndex = choice.index
            await enqueue({
              userId: user.id,
              kind: "public_reply",
              idempotencyKey: idempotencyKey(user.id, `comment:${c.id}`, `public_reply:${c.id}`),
              psid: igsid,
              commentId: c.id,
              payload: { text: choice.text },
              expiresAt: new Date(expiryFor("public_reply", commentAt)),
              automationId: String(rule.id),
              rewindRunId: run.id,
            })
          }
        }
      }
      if (reachedOld || !page.after) {
        mi++
        cursor = null
      } else {
        cursor = page.after
      }
    }
    await rawQuery(
      `UPDATE rewind_runs SET media_index=$2, cursor=$3, scanned=$4, queued=$5, skipped=$6, skip_reasons=$7, updated_at=now() WHERE id=$1`,
      [run.id, mi, cursor, scanned, queued, skipped, JSON.stringify(reasons)],
    )
  }
  if (queued >= run.cap) await finishRun("done", `Stopped at the limit of ${run.cap} people per Rewind`)
  else if (mi >= media.length) await finishRun("done", null)
  else await rawQuery(`UPDATE rewind_runs SET locked_at=NULL WHERE id=$1`, [run.id])
}

/** Continues running scans (called every minute by the outbound worker). Never throws. */
export async function advanceRewindRuns(budgetMs = 15_000): Promise<{ advanced: number } | { error: string }> {
  try {
    const runs = await rawQuery<RunRow>(
      `UPDATE rewind_runs SET locked_at=now() WHERE id IN (
         SELECT id FROM rewind_runs WHERE status='running' AND (locked_at IS NULL OR locked_at < now() - interval '2 minutes')
         ORDER BY updated_at LIMIT 3 FOR UPDATE SKIP LOCKED) RETURNING *`,
    )
    const started = Date.now()
    for (const run of runs) {
      const left = budgetMs - (Date.now() - started)
      if (left <= 1000) {
        await rawQuery(`UPDATE rewind_runs SET locked_at=NULL WHERE id=$1`, [run.id])
        continue
      }
      const [user, rules] = await Promise.all([loadUser(run.user_id), loadRules(run.user_id)])
      await advanceRun(run, user, rules, left)
    }
    return { advanced: runs.length }
  } catch (e) {
    return { error: `Rewind unavailable (is migration 42 run?): ${(e as Error)?.message}` }
  }
}

/** Stops a run, drops its jobs that have not been sent and frees their comments for a later Rewind or the live webhook. */
export async function cancelRewind(userId: number, runId: number): Promise<boolean> {
  const rows = await rawQuery(`UPDATE rewind_runs SET status='cancelled', finished_at=now(), updated_at=now(), locked_at=NULL WHERE id=$1 AND user_id=$2 AND status IN ('running','done') RETURNING id`, [runId, userId])
  if (rows.length === 0) return false
  const dropped = await rawQuery<{ comment_id: string | null; kind: string; payload: any }>(
    `UPDATE outbound_queue SET status='cancelled', drop_reason='Rewind cancelled', updated_at=now()
      WHERE rewind_run_id=$1 AND user_id=$2 AND status='queued' RETURNING comment_id, kind, payload`,
    [runId, userId],
  )
  const keys: string[] = []
  for (const j of dropped) {
    if (j.kind !== "private_reply" || !j.comment_id) continue
    keys.push(`comment_${j.comment_id}`, ...((j.payload?.after?.releaseOnFail as string[]) ?? []))
  }
  if (keys.length) await rawQuery(`DELETE FROM processed_events WHERE event_id = ANY($1::text[])`, [keys])
  return true
}

export interface RewindStatus extends RewindCounts {
  runId: number | null
  note: string | null
  scanned: number
  createdAt: string | null
}

/** Latest run of one automation with live counts from the queue. */
export async function getRewindStatus(userId: number, automationId: string): Promise<RewindStatus | null> {
  try {
    const [run] = await rawQuery<RunRow>(`SELECT * FROM rewind_runs WHERE user_id=$1 AND automation_id=$2 ORDER BY created_at DESC LIMIT 1`, [userId, automationId])
    if (!run) return null
    const [q] = await rawQuery<any>(
      `SELECT COUNT(*) FILTER (WHERE status='sent')::int AS sent,
              COUNT(*) FILTER (WHERE status IN ('queued','processing'))::int AS waiting,
              COUNT(*) FILTER (WHERE status IN ('failed','expired'))::int AS failed,
              COUNT(*) FILTER (WHERE status='cancelled')::int AS cancelled
         FROM outbound_queue WHERE rewind_run_id=$1 AND kind='private_reply'`,
      [run.id],
    )
    return {
      runId: run.id,
      status: run.status,
      note: run.note,
      scanned: run.scanned,
      createdAt: run.created_at,
      sent: q?.sent ?? 0,
      waiting: q?.waiting ?? 0,
      failed: q?.failed ?? 0,
      skipped: run.skipped + (q?.cancelled ?? 0),
    }
  } catch {
    return null
  }
}
