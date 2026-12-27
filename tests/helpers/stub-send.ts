export const sent: any[] = []
export const control = { ok: true }
export async function sendSteps(token: string, recipient: any, senderId: string, content: any, opts: any) {
  sent.push({ recipient, senderId, content, opts })
  return control.ok ? { ok: true, results: [{ ok: true, messageId: `mid_${sent.length}` }] } : { ok: false, results: [{ ok: false, error: "blocked" }] }
}
// Used by the agent's goal actions (payment link / document / booking page), recorded like sendSteps.
export async function postGraphMessage(token: string, apiBody: any) {
  sent.push({ apiBody })
  return control.ok ? { ok: true, messageId: `mid_${sent.length}`, attempts: 1 } : { ok: false, attempts: 1, error: { message: "blocked" } }
}
