/** GET /api/creators/brand/library: approved creator drafts for this brand, with file links and the agreed usage rights. */
import { type NextRequest, NextResponse } from "next/server"
import { USAGE_LABEL, type UsageRights } from "@/lib/creators/model"
import { CREATOR_BUCKET, publicUrl } from "@/lib/storage/bucket"
import { creatorsFailure, creatorsStore, sessionUser } from "@/lib/creators/service"

export async function GET(request: NextRequest) {
  const u = sessionUser(request)
  if (!u.ok) return u.res
  try {
    const items = await creatorsStore().brandLibrary(u.userId)
    return NextResponse.json({ items: items.map((i) => ({ ...i, mediaUrl: publicUrl(CREATOR_BUCKET, i.mediaPath), usageLabel: USAGE_LABEL[i.usageRights as UsageRights] ?? i.usageRights })) })
  } catch (e) {
    return creatorsFailure("library", e)
  }
}
