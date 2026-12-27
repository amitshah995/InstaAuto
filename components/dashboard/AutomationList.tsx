"use client"

import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Trash2, Link2, Globe, AtSign, Zap, ArrowRight, Lock, MessageCircle, Send, Compass, Eye, Pencil, History } from "lucide-react"
import { useRouter } from "next/navigation"
import type { Automation } from "@/lib/types"
import { isNextPostPending } from "@/lib/automations/comment-scope"
import { RefLinkField } from "@/components/dashboard/RefLinkField"
import { EditRuleModal } from "@/components/dashboard/EditRuleModal"
import { RewindPanel } from "@/components/dashboard/RewindPanel"
import { rewindEligibility } from "@/lib/rewind/plan"
import { AutomationToggle } from "@/components/dashboard/AutomationToggle"
import { useWorkspaceRole } from "@/hooks/use-workspace-role"

interface AutomationListProps {
  automations: Automation[]
  onDelete: (id: string) => void
  onUpdate?: () => void
  userId: string
  /** Instagram username, needed to show the link of ref rules. */
  username?: string | null
  onPreview?: (rule: Automation) => void
}

export function AutomationList({ automations, onDelete, onUpdate, userId, username, onPreview }: AutomationListProps) {
  const [mediaMap, setMediaMap] = useState<Record<string, string>>({})
  const [editingRule, setEditingRule] = useState<Automation | null>(null)
  const router = useRouter()

  // "Next post" rules that have not met their post yet are neither global nor post-specific.
  const waitingRules = automations.filter((rule) => isNextPostPending(rule))
  const globalRules = automations.filter((rule) => !rule.specific_media_id && !isNextPostPending(rule))
  const postSpecificRules = automations.filter((rule) => rule.specific_media_id)

  useEffect(() => {
    if (!userId || postSpecificRules.length === 0) return
    const fetchMedia = async () => {
      try {
        const res = await fetch(`/api/instagram/media?userId=${userId}`)
        const data = await res.json()
        if (data.data && Array.isArray(data.data)) {
          const map: Record<string, string> = {}
          data.data.forEach((item: any) => { map[item.id] = item.thumbnail_url || item.media_url })
          setMediaMap(map)
        }
      } catch (e) { console.error("Failed to load thumbnails", e) }
    }
    fetchMedia()
  }, [userId, automations.length])

  if (automations.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-border bg-card/40 p-12 text-center shadow-sm">
        <div className="w-16 h-16 mx-auto mb-4 bg-secondary rounded-2xl flex items-center justify-center border border-border">
          <Zap className="w-7 h-7 text-muted-foreground" />
        </div>
        <h3 className="text-base font-bold text-foreground mb-1">No automations yet</h3>
        <p className="text-sm text-muted-foreground max-w-sm mx-auto">
          Create your first automation above — it just takes 30 seconds.
        </p>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-xs font-bold uppercase tracking-widest text-muted-foreground/80 flex items-center gap-2">
          Active Rules
          <span className="bg-primary/10 text-primary px-2 py-0.5 rounded-full text-[10px]">{automations.length}</span>
        </h2>
      </div>

      <div className="space-y-4">
        {/* "Next post" rules still waiting for the post they will bind to */}
        {waitingRules.length > 0 && (
          <div className="space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-muted-foreground ml-1">
              <Zap className="w-3.5 h-3.5 text-brand" />
              <span>Waiting for your next post</span>
              <span className="text-[11px] font-normal text-muted-foreground">({waitingRules.length})</span>
            </div>
            {waitingRules.map((rule, idx) => (
              <RuleCard key={rule.id} rule={rule} onDelete={onDelete} onEdit={(r) => setEditingRule(r)} index={idx} router={router} onPreview={onPreview} username={username} userId={userId} />
            ))}
          </div>
        )}

        {/* Global rules */}
        {globalRules.length > 0 && (
          <div className="space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-muted-foreground ml-1">
              <Globe className="w-3.5 h-3.5 text-brand" />
              <span>Global Keyword Rules</span>
              <span className="text-[11px] font-normal text-muted-foreground">({globalRules.length})</span>
            </div>
            {globalRules.map((rule, idx) => (
              <RuleCard key={rule.id} rule={rule} onDelete={onDelete} onEdit={(r) => setEditingRule(r)} index={idx} router={router} onPreview={onPreview} username={username} userId={userId} />
            ))}
          </div>
        )}

        {/* Post-specific rules */}
        {postSpecificRules.length > 0 && (
          <div className="space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-muted-foreground ml-1">
              <AtSign className="w-3.5 h-3.5 text-brand" />
              <span>Post-Specific Automations</span>
              <span className="text-[11px] font-normal text-muted-foreground">({postSpecificRules.length})</span>
            </div>
            {postSpecificRules.map((rule, idx) => (
              <RuleCard key={rule.id} rule={rule} onDelete={onDelete} onEdit={(r) => setEditingRule(r)} index={idx} mediaUrl={mediaMap[rule.specific_media_id || ""]} isSpecific router={router} onPreview={onPreview} username={username} userId={userId} />
            ))}
          </div>
        )}
      </div>

      {/* Quick Edit Automation Modal */}
      {editingRule && (
        <EditRuleModal
          rule={editingRule}
          userId={userId}
          onClose={() => setEditingRule(null)}
          onSuccess={() => {
            setEditingRule(null)
            onUpdate?.()
          }}
        />
      )}
    </div>
  )
}

function RuleCard({ rule, onDelete, onEdit, index, isSpecific, mediaUrl, router, onPreview, username, userId }: {
  rule: Automation
  onDelete: (id: string) => void
  onEdit?: (rule: Automation) => void
  index: number
  isSpecific?: boolean
  mediaUrl?: string
  router: any
  onPreview?: (rule: Automation) => void
  username?: string | null
  userId?: string
}) {
  const [confirming, setConfirming] = useState(false)
  // Rewind (lib/rewind/*): DM people who commented in the last 7 days. Only offered where it can work.
  const [showRewind, setShowRewind] = useState(false)
  const canRewind = !!userId && rewindEligibility(rule as any).ok
  const [showLink, setShowLink] = useState(false)
  // Agency roles: viewers/agents see the rule but not the edit, builder and delete buttons (the API refuses them too).
  const canEdit = useWorkspaceRole().can("automations.write")
  // "From an ad" rules store all_ads or ad ids (lib/ads/referral.ts); show them in words.
  const keywords = rule.trigger_type === "ad"
    ? (rule.trigger_value === "all_ads" ? ["From any ad"] : rule.trigger_value.split(",").map(k => `Ad ${k.trim()}`).filter(Boolean))
    : rule.trigger_value.split(",").map(k => k.trim()).filter(Boolean)
  const isCard = !!rule.response_content?.card
  const cardCount = Array.isArray(rule.response_content?.cards) ? rule.response_content.cards.length : 0
  const isAgentRule = rule.response_content?.response_kind === "ai_agent"
  const responsePreview = isAgentRule
    ? "AI Sales Agent answers from your Reel details (manage it under AI Sales Agent)"
    : isCard
    ? (cardCount > 1 ? `Carousel: ${cardCount} cards` : rule.response_content.card.title)
    : rule.response_content?.message?.slice(0, 50) + (rule.response_content?.message?.length > 50 ? "..." : "")

  return (
    <div
      className="group p-4 rounded-2xl border border-border/70 bg-card hover:bg-card/90 hover:border-border hover:shadow-xs transition-all duration-200"
      style={{ animationDelay: `${index * 60}ms` }}
    >
      <div className="flex items-start gap-3.5">
        {/* Left icon */}
        {isSpecific ? (
          <div className="w-10 h-10 rounded-xl overflow-hidden bg-secondary shrink-0 border border-border/60">
            {mediaUrl ? (
              <img src={mediaUrl} alt="" className="w-full h-full object-cover" />
            ) : (
              <div className="w-full h-full flex items-center justify-center">
                <AtSign className="w-4 h-4 text-muted-foreground" />
              </div>
            )}
          </div>
        ) : (
          <div className="w-10 h-10 rounded-xl bg-brand/10 flex items-center justify-center border border-brand/20 shrink-0">
            <Globe className="w-4 h-4 text-brand" />
          </div>
        )}

        {/* Content */}
        <div className="flex-1 min-w-0 space-y-2">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-semibold text-foreground truncate">{rule.name}</h4>
            {confirming ? (
              <div className="flex items-center gap-1 animate-in fade-in">
                <Button size="sm" variant="ghost" onClick={() => setConfirming(false)} className="h-7 text-xs text-muted-foreground hover:bg-secondary">Cancel</Button>
                <Button size="sm" onClick={() => onDelete(rule.id)} className="h-7 text-xs bg-destructive/15 text-destructive hover:bg-destructive/25 border border-destructive/20">Delete</Button>
              </div>
            ) : (
              <div className="flex items-center gap-1 opacity-90 group-hover:opacity-100 transition-all duration-200">
                <AutomationToggle id={rule.id} active={rule.is_active !== false} />
                {canEdit && onEdit && (
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => onEdit(rule)}
                    className="h-8 w-8 text-muted-foreground hover:text-foreground hover:bg-secondary rounded-full transition-colors cursor-pointer"
                    title="Edit Keywords & Message"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </Button>
                )}
                {onPreview && (
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => onPreview(rule)}
                    className="h-8 w-8 text-muted-foreground hover:text-brand hover:bg-secondary rounded-full transition-colors cursor-pointer"
                    title="Live Preview Flow"
                  >
                    <Eye className="w-3.5 h-3.5" />
                  </Button>
                )}
                {canEdit && (<>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => router.push(`/dashboard/flow-builder?id=${rule.id}`)}
                  className="h-8 w-8 text-muted-foreground hover:text-primary hover:bg-secondary rounded-full transition-colors cursor-pointer"
                  title="Edit Flow in Builder"
                >
                  <Compass className="w-3.5 h-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => setConfirming(true)}
                  className="h-8 w-8 text-muted-foreground hover:text-destructive hover:bg-secondary rounded-full transition-colors cursor-pointer"
                  title="Delete"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </Button>
                </>)}
              </div>
            )}
          </div>

          {/* Trigger → Response flow */}
          <div className="flex items-center gap-2 flex-wrap">
            {/* Keywords */}
            <div className="flex items-center gap-1.5 flex-wrap">
              {keywords.slice(0, 3).map((kw, i) => (
                <span key={i} className="bg-secondary text-foreground border border-border/50 text-[11px] font-mono px-2 py-0.5 rounded-md">
                  {kw}
                </span>
              ))}
              {keywords.length > 3 && (
                <span className="text-[10px] text-muted-foreground">+{keywords.length - 3}</span>
              )}
            </div>

            <ArrowRight className="w-3 h-3 text-muted-foreground shrink-0" />

            {/* Response type */}
            <div className="flex items-center gap-1.5">
              {isCard ? (
                <Send className="w-3 h-3 text-brand" />
              ) : (
                <MessageCircle className="w-3 h-3 text-brand" />
              )}
              <span className="text-[11px] text-muted-foreground truncate max-w-[150px]">{responsePreview}</span>
            </div>

            {rule.trigger_type === "ref" && (
              <button
                type="button"
                onClick={() => setShowLink((v) => !v)}
                aria-expanded={showLink}
                className="inline-flex items-center gap-1 text-[10px] font-semibold text-brand border border-brand/30 rounded-md px-1.5 py-0.5 hover:bg-brand-soft focus-visible:outline-2 focus-visible:outline-brand"
              >
                <Link2 className="w-2.5 h-2.5" /> {showLink ? "Hide link" : "Link & QR"}
              </button>
            )}

            {canRewind && (
              <button
                type="button"
                onClick={() => setShowRewind((v) => !v)}
                aria-expanded={showRewind}
                className="inline-flex items-center gap-1 text-[10px] font-semibold text-brand border border-brand/30 rounded-md px-1.5 py-0.5 hover:bg-brand-soft focus-visible:outline-2 focus-visible:outline-brand"
              >
                <History className="w-2.5 h-2.5" /> {showRewind ? "Hide Rewind" : "Rewind"}
              </button>
            )}

            {rule.response_content?.check_follow && (
              <Badge variant="secondary" className="bg-primary/10 text-warn border border-primary/20 text-[10px] px-1.5 py-0">
                <Lock className="w-2.5 h-2.5 mr-0.5" /> Follow
              </Badge>
            )}
          </div>
          {canRewind && showRewind && <RewindPanel automationId={String(rule.id)} userId={String(userId)} />}
          {rule.trigger_type === "ref" && showLink && <RefLinkField readOnly username={username} code={String(rule.trigger_value || "")} onChange={() => {}} />}
        </div>
      </div>
    </div>
  )
}
