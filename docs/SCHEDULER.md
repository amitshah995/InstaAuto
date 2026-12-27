# Scheduler (delayed DMs, DM retries, data retention)

One endpoint does all background work:

    GET /api/cron/process-scheduled
    Authorization: Bearer <CRON_SECRET>

Each call (in this order, each stage isolated):
1. Sends delayed DM steps that are due (`scheduled_messages`, migration 12).
2. Retries stored transient DM failures (`failed_sends`, migration 26) on a 1 / 5 / 20 / 60 / 180 minute backoff,
   only while the Meta window is open (24h for DMs, 7 days for comment private replies). Permanent errors are never retried.
3. Deletes raw webhook payloads older than `WEBHOOK_RETENTION_DAYS` (default 30).
4. Delivers outbound webhooks that are due for retry (Phase 4).

The response is JSON with counts. A call with a missing or wrong secret gets 401. If `CRON_SECRET` is not set the endpoint refuses everyone.

## Vercel Hobby vs Pro

`vercel.json` contains the endpoint on a **daily** schedule (`0 5 * * *`), which is the only frequency Hobby allows. This is a safety net only.
Vercel sends `Authorization: Bearer $CRON_SECRET` automatically for its own crons once `CRON_SECRET` is set in the project.

- **Pro**: change the schedule to `* * * * *` in `vercel.json` (every minute).
- **Hobby (no GitHub Actions needed)**: use an external pinger such as cron-job.org (free):
  - URL: `https://<your-domain>/api/cron/process-scheduled`
  - Schedule: every minute
  - Header: `Authorization: Bearer <your CRON_SECRET>`
  - Method: GET

## Turning on delayed steps

Delays of 5 seconds or less always wait inside the request. Longer delays are queued **only if** `SCHEDULER_ENABLED=1`.
Set that flag **only after** the every-minute pinger (or Pro cron) is running; with only the daily safety-net cron a queued
step could go out hours late and miss the 24-hour window. Without the flag, behaviour is unchanged (the request sleeps, up to the 60s function limit).

## Health check

Call the endpoint by hand with curl and the secret; you should see `{"claimed":0,"sent":0,...,"retries":{...},"retention":{...}}`.

## Outbound queue and pacing (migration 41)

Sends are paced per Instagram account with a token bucket (lib/outbound/pacing.ts):

| Kind | Default per hour | Env var | Notes |
| --- | --- | --- | --- |
| DMs (rule replies, story replies, follow-up steps) | 200 | `OUTBOUND_DM_PER_HOUR` | |
| Comment private replies | 500 | `OUTBOUND_PRIVATE_REPLY_PER_HOUR` | Hard cap 700 (Meta allows 750/hour per account) |
| Public comment replies (Rewind only) | 60 | `OUTBOUND_PUBLIC_REPLY_PER_HOUR` | |

A bucket holds at most 5 minutes' worth of its hourly budget, so even a full bucket cannot burst. Live-comment private
replies are never queued (Meta allows them only during the broadcast). The webhook sends inline while the account has
budget; over budget it stores the send in `outbound_queue` and the worker sends it when a token is free.

Worker endpoint:

    GET /api/cron/outbound
    Authorization: Bearer <CRON_SECRET>

Each call sends a bounded batch (up to 100 jobs, about 40 seconds) and advances running Rewind scans. `process-scheduled`
also runs a smaller outbound batch, so an existing every-minute pinger on that URL already drains the queue.

**Vercel Hobby needs an external pinger every minute** (for example cron-job.org): URL `https://<your-domain>/api/cron/outbound`,
schedule every minute, header `Authorization: Bearer <your CRON_SECRET>`, method GET. The daily entry in `vercel.json` is only
a safety net: without a pinger, queued DMs wait up to a day and those whose 24-hour window closes are dropped with the
reason "Meta's reply window closed" (private replies keep 7 days minus a 6 hour margin).

Rules the worker follows:
- Expired jobs (24h window, Click-to-Direct ad window, or 7 days for private replies) are dropped with a reason, never sent.
- A chat owned by another app (Meta Business AI) is cancelled, not sent.
- Failures: Meta rate-limit codes (4, 17, 32, 613, 80002, 80006 and HTTP 429) pause that account's bucket (Retry-After or
  5 minutes) and retry; 5xx / codes 1, 2 / network errors retry after 1, 2, 5, 15, 30, 60 minutes; permanent errors
  (token, window, not thread owner, user unavailable, "bothersome" 613/2018338) are never retried.
- One idempotency key per (account, recipient, trigger event): the same comment can never get two queued private replies.
