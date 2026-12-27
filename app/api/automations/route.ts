import { type NextRequest, NextResponse } from "next/server"
import { snapshotAutomation } from "@/lib/flows/versions"
import { getSupabaseServerClient } from "@/lib/supabase-server"
import { authorizeUser, isEnforced } from "@/lib/auth"
import { sanitizeResponseContent } from "@/lib/automations/sanitize"
import { isValidRefCode, normalizeRefCode } from "@/lib/automations/referral"
import { requireRole } from "@/lib/roles/require-role"
import { isValidAdFilter } from "@/lib/ads/referral"

/**
 * Checks a "From an ad" rule (lib/ads/referral.ts) before it is saved. Called by POST and PUT. Click-to-Direct ads open a
 * DM, so the source must be "dm"; the value is "all_ads" or a comma list of numeric ad ids.
 */
function validateAdRule(source: string, value: string): string | null {
  if (source !== "dm") return "Ad triggers only work for DMs"
  if (!isValidAdFilter(value)) return "Use ad IDs (numbers) separated by commas, or leave it empty for all ads"
  return null
}

/**
 * Checks a "ref" rule before it is saved. Called by POST and PUT below. Ref rules answer ig.me links, which only open DMs,
 * so the source must be "dm"; the code must be a valid ref code (lib/automations/referral.ts); and no other rule of the
 * same account may use the same code, because the link could only ever start one of them.
 * Returns an error message for the client, or null when the rule is fine.
 */
async function validateRefRule(supabase: any, userId: number | string | null, source: string, rawCode: string, ownId: string | null): Promise<string | null> {
  if (source !== "dm") return "Link and QR code triggers only work for DMs"
  const code = normalizeRefCode(rawCode)
  if (!isValidRefCode(code)) return "The link code can use lowercase letters, numbers, - and _ (up to 64 characters)"
  if (userId === null) return null
  const { data } = await supabase.from("automations").select("id").eq("user_id", userId).eq("trigger_type", "ref").eq("trigger_value", code)
  if ((data || []).some((r: any) => r.id !== ownId)) return "Another automation already uses this link code"
  return null
}

export async function GET(request: NextRequest) {
  try {
    const auth = authorizeUser(request, request.nextUrl.searchParams.get("userId"))
    if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status })
    const userId = auth.userId

    const supabase = await getSupabaseServerClient()

    // STABLE FIX: Fetch rules by the Login ID (userId) directly.
    // We stop caring about the shifting Business ID here.
    const { data, error } = await supabase
      .from("automations")
      .select("*")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })

    if (error) throw error
    return NextResponse.json(data)
  } catch (error) {
    console.error("[v0] Automations GET error:", error)
    return NextResponse.json({ error: "Failed to fetch" }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  const role = await requireRole(request, "automations.write") // agency roles (lib/roles/matrix.ts)
  if (!role.ok) return role.res
  try {
    const { userId: claimedUserId, name, trigger_source, trigger_type, trigger_value, content, specific_media_id } = await request.json()

    const auth = authorizeUser(request, claimedUserId)
    if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status })
    const userId = auth.userId

    if (!name || !trigger_value || !content || !trigger_source) {
      return NextResponse.json({ error: "Missing fields" }, { status: 400 })
    }

    // Validate trigger_source
    if (!['comment', 'dm', 'story', 'live'].includes(trigger_source)) {
      return NextResponse.json({ error: "Invalid trigger source" }, { status: 400 })
    }

    const supabase = await getSupabaseServerClient()

    // Ref-link rules ("start from a link or QR code"): DM only, valid code, one rule per code.
    if (trigger_type === "ref") {
      const refError = await validateRefRule(supabase, userId, trigger_source, trigger_value, null)
      if (refError) return NextResponse.json({ error: refError }, { status: 400 })
    }
    if (trigger_type === "ad") {
      const adError = validateAdRule(trigger_source, trigger_value)
      if (adError) return NextResponse.json({ error: adError }, { status: 400 })
    }

    // STABLE FIX: Always save to the Login ID
    const finalTriggerValue =
      trigger_type === "postback"
        ? `PAYLOAD_${Date.now()}_${Math.random().toString(36).substring(7)}`
        : trigger_value.toLowerCase()

    const { data, error } = await supabase
      .from("automations")
      .insert({
        user_id: userId,
        name,
        trigger_source,
        trigger_type: trigger_type || "keyword",
        trigger_value: finalTriggerValue,
        response_type: "pro",
        response_content: sanitizeResponseContent(content),
        is_active: true,
        specific_media_id: specific_media_id || null,
      })
      .select()
      .single()

    if (error) throw error
    return NextResponse.json(data)
  } catch (error) {
    console.error("[v0] Automations POST error:", error)
    return NextResponse.json({ error: "Failed to create" }, { status: 500 })
  }
}

export async function DELETE(request: NextRequest) {
  const role = await requireRole(request, "automations.write") // agency roles (lib/roles/matrix.ts)
  if (!role.ok) return role.res
  try {
    const id = request.nextUrl.searchParams.get("id")
    if (!id) return NextResponse.json({ error: "Missing id" }, { status: 400 })
    const auth = authorizeUser(request, request.nextUrl.searchParams.get("userId"))
    if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status })
    const userId = auth.userId
    const supabase = await getSupabaseServerClient()
    const { error } = await supabase.from("automations").delete().eq("id", id).eq("user_id", userId)
    if (error) throw error
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("[v0] Automations DELETE error:", error)
    return NextResponse.json({ error: "Failed to delete" }, { status: 500 })
  }
}

export async function PUT(request: NextRequest) {
  const role = await requireRole(request, "automations.write") // agency roles (lib/roles/matrix.ts)
  if (!role.ok) return role.res
  try {
    const { id, userId: claimedUserId, name, trigger_source, trigger_type, trigger_value, content, specific_media_id } = await request.json()

    if (!id || !name || !trigger_value || !content) {
      return NextResponse.json({ error: "Missing fields" }, { status: 400 })
    }

    // Ownership: this route used to update ANY automation by id. Scope to the caller.
    // Legacy clients (e.g. Android) send neither session nor userId here; allowed only
    // until AUTH_ENFORCE=1, with a warning.
    const auth = authorizeUser(request, claimedUserId ?? request.nextUrl.searchParams.get("userId"))
    if (!auth.ok && (isEnforced() || auth.status === 403)) {
      return NextResponse.json({ error: auth.error }, { status: auth.status })
    }
    const ownerId = auth.ok ? auth.userId : null
    if (!ownerId) console.warn("[auth] automations PUT without any user identity (legacy client)")

    // Validate trigger_source if provided
    if (trigger_source && !['comment', 'dm', 'story', 'live'].includes(trigger_source)) {
      return NextResponse.json({ error: "Invalid trigger source" }, { status: 400 })
    }

    const supabase = await getSupabaseServerClient()

    if (trigger_type === "ref") {
      const refError = await validateRefRule(supabase, ownerId, trigger_source || "dm", trigger_value, id)
      if (refError) return NextResponse.json({ error: refError }, { status: 400 })
    }
    if (trigger_type === "ad") {
      const adError = validateAdRule(trigger_source || "dm", trigger_value)
      if (adError) return NextResponse.json({ error: adError }, { status: 400 })
    }

    const updateData: any = {
      name,
      trigger_type: trigger_type || "keyword",
      trigger_value: trigger_value.toLowerCase(),
      response_content: sanitizeResponseContent(content),
      specific_media_id: specific_media_id || null,
    }

    // Only update trigger_source if provided
    if (trigger_source) {
      updateData.trigger_source = trigger_source
    }

    await snapshotAutomation(id, ownerId)

    let query = supabase.from("automations").update(updateData).eq("id", id)
    if (ownerId) query = query.eq("user_id", ownerId)
    const { data, error } = await query.select().single()

    if (error) throw error
    // No row matched: either the id does not exist or it belongs to someone else.
    if (!data) return NextResponse.json({ error: "Automation not found" }, { status: 404 })
    return NextResponse.json(data)
  } catch (error) {
    console.error("[v0] Automations PUT error:", error)
    return NextResponse.json({ error: "Failed to update" }, { status: 500 })
  }
}
