/**
 * Meta's documented thread control calls for Instagram (Conversation Routing APIs). Optional.
 *
 * Who calls this: app/api/inbox/conversations/thread-control/route.ts, when the owner presses "Take over from Meta AI"
 * or "Hand back to Meta AI" in the inbox.
 * Why it is optional: Meta documents these endpoints ONLY on graph.facebook.com with a Facebook PAGE access token:
 *   POST /{PAGE-ID}/take_thread_control  {recipient:{id}, metadata?}
 *   POST /{PAGE-ID}/pass_thread_control  {recipient:{id}, target_app_id?, metadata?}  (no target = the default app)
 *   GET  /{PAGE-ID}/thread_owner?recipient=IGSID
 *   https://developers.facebook.com/documentation/business-messaging/instagram-messaging/features/conversation-routing/apis
 * Celra connects accounts with Instagram Login (graph.instagram.com, Instagram user token) and stores no Page token, and
 * Meta does not document these calls for Instagram Login. So threadControlCapability() is "unavailable" for every account
 * today, and the inbox explains how to take over in Meta's own settings instead. No endpoint is invented here.
 */
const GRAPH_FB = "https://graph.facebook.com/v24.0"

export type Capability = { available: true; pageId: string; pageToken: string } | { available: false; reason: string }

/** Page credentials are only present if a future Facebook Login connection stores them on the user row. */
export function threadControlCapability(user: any): Capability {
  const pageId = typeof user?.fb_page_id === "string" ? user.fb_page_id : ""
  const pageToken = typeof user?.page_access_token === "string" ? user.page_access_token : ""
  if (pageId && pageToken) return { available: true, pageId, pageToken }
  return {
    available: false,
    reason:
      "This account is connected with Instagram Login. Meta only offers thread control to apps connected through a Facebook Page, so Celra cannot take this chat from Meta AI for you.",
  }
}

export type ThreadAction = "take" | "pass_to_default"

/** Calls take_thread_control or pass_thread_control (to the default app). Returns Meta's success flag. Never throws. */
export async function callThreadControl(
  cap: Extract<Capability, { available: true }>,
  igsid: string,
  action: ThreadAction,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; error?: string }> {
  const path = action === "take" ? "take_thread_control" : "pass_thread_control"
  try {
    const res = await fetchImpl(`${GRAPH_FB}/${encodeURIComponent(cap.pageId)}/${path}?access_token=${encodeURIComponent(cap.pageToken)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ recipient: { id: igsid }, metadata: action === "take" ? "celra_take_over" : "celra_hand_back" }),
      signal: AbortSignal.timeout(8000),
    })
    const j: any = await res.json().catch(() => ({}))
    if (j?.success === true) return { ok: true }
    return { ok: false, error: j?.error?.message ? String(j.error.message).slice(0, 200) : `HTTP ${res.status}` }
  } catch {
    return { ok: false, error: "Network error talking to Meta" }
  }
}
