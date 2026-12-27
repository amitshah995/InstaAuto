export const quota = { allowed: true, calls: 0 }
export async function reserveAgentTurn() { quota.calls++; return quota.allowed ? { allowed: true } : { allowed: false, message: "limit" } }
export async function reserveEmbedding() { return { allowed: true } }
// DM metering used by the agent's goal actions.
export async function reserveDm() { return { allowed: true } }
export async function releaseDm() { return undefined }
