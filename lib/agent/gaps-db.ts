/**
 * Records a knowledge gap after a live agent turn. Best effort: never throws (migration 53 may not be run yet).
 * Who calls this: lib/agent/runtime.ts afterTurnBookkeeping (live DMs only; the Test panel does not record gaps).
 */
import { rawQuery } from "@/lib/supabase-server"
import { createGapsStore } from "./gaps-store.ts"
import { detectGap, gapSample, normalizeQuestion } from "./gaps.ts"

export const gapsStore = () => createGapsStore(rawQuery)

export async function recordKnowledgeGapFromTurn(
  userId: string | number,
  mediaId: string | null,
  userText: string,
  turn: { effects: { type: string; reason?: string }[]; retrieval?: { mode: string; chunks: number } | null; reply: string | null; injectionSuspected?: boolean },
): Promise<void> {
  try {
    const reason = detectGap({ userText, effects: turn.effects as any, retrieval: turn.retrieval ?? null, reply: turn.reply, injectionSuspected: turn.injectionSuspected })
    if (!reason) return
    const key = normalizeQuestion(userText)
    if (!key) return
    await gapsStore().record(userId, { mediaId, key, question: gapSample(userText), reason })
  } catch {
    /* table missing or DB error: gaps are a nice-to-have */
  }
}
