/**
 * GET /api/dashboard/outbound-status -> queue counts (queued / sent / failed / expired in 24h), the pacing budgets in use,
 * and how many chats Meta AI is handling.
 * Who calls this: components/dashboard/QueueStatusCard.tsx on the Automations page.
 * Why: when sends are paced, the creator must see that DMs are waiting rather than lost.
 */
import { type NextRequest, NextResponse } from "next/server"
import { authorizeUser } from "@/lib/auth"
import { getQueueStatus } from "@/lib/outbound/queue"
import { pacingConfig } from "@/lib/outbound/pacing"
import { countOwnedElsewhere } from "@/lib/handover/store"

export async function GET(request: NextRequest) {
  const auth = authorizeUser(request, request.nextUrl.searchParams.get("userId"))
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status })
  const cfg = pacingConfig()
  const [status, metaAiChats] = await Promise.all([getQueueStatus(auth.userId), countOwnedElsewhere(auth.userId)])
  return NextResponse.json({
    ...status,
    metaAiChats,
    limits: { dmPerHour: cfg.dm.perHour, privateRepliesPerHour: cfg.private_reply.perHour },
  })
}
