/**
 * Labels for the Payment link / Document flow nodes. Pure.
 * Who calls this: app/dashboard/flow-builder/page.tsx (palette, node card, inspector). The node shapes themselves are
 * documented in lib/flows/engine.ts and executed by lib/messaging/flow-blocks.ts.
 */
export const BLOCK_NODE_TYPES = ["payment_link", "document"] as const
export type BlockNodeType = (typeof BLOCK_NODE_TYPES)[number]

export const isBlockNodeType = (t: unknown): t is BlockNodeType => t === "payment_link" || t === "document"

export const BLOCK_NODE_META: Record<BlockNodeType, { title: string; extra: string; button: string; pickLabel: string }> = {
  payment_link: { title: "Payment link", extra: "Razorpay button for a product", button: "Payment link", pickLabel: "Product to sell" },
  document: { title: "Document", extra: "Sends one of your PDFs", button: "Document", pickLabel: "PDF to send" },
}
