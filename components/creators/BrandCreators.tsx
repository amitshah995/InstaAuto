"use client"

/**
 * Brand side of Celra Creators: campaign list, campaign editor with an AI brief, the campaign page (applications,
 * draft review, payments), the creator directory with invites, and the content library.
 * Pages: app/dashboard/creators/*. API: app/api/creators/brand/*, /collabs/*.
 */
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useEffect, useState } from "react"
import { toast } from "sonner"
import { Download, ExternalLink, Loader2, Plus, Sparkles, UserPlus } from "lucide-react"
import { ErrorNote, HEADING, apiJson, card, field, ghostBtn, primaryBtn, useApi } from "@/components/ai-agent/shared"
import { CONTENT_LABEL, CONTENT_TYPES, GOALS, GOAL_LABEL, NICHES, USAGE_LABEL, USAGE_RIGHTS, formatInrPaise, type CollabStatus, type ContentType, type Goal, type Niche, type UsageRights } from "@/lib/creators/model"
import { followerTier } from "@/lib/creators/scoring"
import type { Campaign, CreatorProfile, Payout } from "@/lib/creators/store"
import { BriefView, deliverablesText } from "./CreatorPortal"
import { Chips, CollabPill, Field, ListInput, Stat, compact } from "./ui"

// ---------------------------------------------------------------- list
export function CampaignList() {
  const { data, error, loading } = useApi<{ campaigns: (Campaign & { counts: Record<string, number> })[] }>("/api/creators/brand/campaigns")
  if (loading) return <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
  if (error) return <ErrorNote message={error} />
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link href="/dashboard/creator" className="text-sm font-semibold text-brand hover:underline">Are you a creator? Open your creator portal →</Link>
        <Link href="/dashboard/creators/new" className={primaryBtn}><Plus className="h-4 w-4" /> New campaign</Link>
      </div>
      {!data?.campaigns.length ? (
        <div className={card}>
          <h2 className={`${HEADING} text-lg font-bold`}>Work with creators</h2>
          <p className="mt-1 text-sm text-muted-foreground">Write a brief (AI can draft it), invite creators or let them apply, review their drafts before they post, and record what you paid. Every creator post can carry a comment keyword, so Celra replies to the comments for you.</p>
        </div>
      ) : data.campaigns.map((c) => {
        const n = (s: string) => c.counts[s] ?? 0
        return (
          <Link key={c.id} href={`/dashboard/creators/${c.id}`} className={`${card} block transition-colors hover:border-brand`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div><h3 className={`${HEADING} text-lg font-bold`}>{c.title}</h3><p className="text-sm text-muted-foreground">{deliverablesText(c.deliverables)} · {formatInrPaise(c.payPaise)} per creator</p></div>
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${c.status === "open" ? "bg-brand text-brand-foreground" : "bg-secondary text-muted-foreground"}`}>{c.status === "open" ? "Open" : c.status === "draft" ? "Draft" : "Closed"}</span>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">{n("applied")} applied · {n("invited")} invited · {n("draft_submitted")} drafts to review · {n("posted") + n("completed")} posted</p>
          </Link>
        )
      })}
    </div>
  )
}

// ---------------------------------------------------------------- editor
type Form = {
  brandName: string; title: string; product: string; goal: Goal; deliverables: Partial<Record<ContentType, number>>; payInr: string; bonusNote: string
  productSeeding: boolean; creatorsWanted: string; niches: Niche[]; cities: string; languages: string; minFollowers: string; maxFollowers: string
  briefSummary: string; keyMessages: string[]; dos: string[]; donts: string[]; hooks: string[]; requiredHashtags: string; requiredMentions: string
  moodLinks: string[]; commentKeyword: string; landingUrl: string; usageRights: UsageRights; disclosure: string; applyBy: string; postBy: string
}
const EMPTY: Form = {
  brandName: "", title: "", product: "", goal: "awareness", deliverables: { reel: 1 }, payInr: "", bonusNote: "", productSeeding: false, creatorsWanted: "5",
  niches: [], cities: "", languages: "", minFollowers: "", maxFollowers: "", briefSummary: "", keyMessages: [], dos: [], donts: [], hooks: [],
  requiredHashtags: "", requiredMentions: "", moodLinks: [], commentKeyword: "", landingUrl: "", usageRights: "organic", disclosure: "#ad", applyBy: "", postBy: "",
}
const toForm = (c: Campaign): Form => ({
  brandName: c.brandName, title: c.title, product: c.product, goal: c.goal, deliverables: c.deliverables, payInr: c.payPaise ? String(c.payPaise / 100) : "",
  bonusNote: c.bonusNote, productSeeding: c.productSeeding, creatorsWanted: String(c.creatorsWanted), niches: c.niches as Niche[], cities: c.cities.join(", "),
  languages: c.languages.join(", "), minFollowers: c.minFollowers ? String(c.minFollowers) : "", maxFollowers: c.maxFollowers === null ? "" : String(c.maxFollowers),
  briefSummary: c.briefSummary, keyMessages: c.keyMessages, dos: c.dos, donts: c.donts, hooks: c.hooks, requiredHashtags: c.requiredHashtags.join(" "),
  requiredMentions: c.requiredMentions.join(" "), moodLinks: c.moodLinks, commentKeyword: c.commentKeyword, landingUrl: c.landingUrl, usageRights: c.usageRights,
  disclosure: c.disclosure, applyBy: c.applyBy ?? "", postBy: c.postBy ?? "",
})

export function CampaignEditor({ campaign, onSaved }: { campaign?: Campaign; onSaved?: () => void }) {
  const router = useRouter()
  const [f, setF] = useState<Form>(campaign ? toForm(campaign) : EMPTY)
  const [ai, setAi] = useState({ audience: "", tone: "Friendly and honest", mustSay: "" })
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }))
  const split = (s: string) => s.split(/[,\s]+/).map((x) => x.trim()).filter(Boolean)

  const draft = async () => {
    setBusy("ai"); setErr(null)
    const r = await apiJson<{ brief: { briefSummary: string; keyMessages: string[]; dos: string[]; donts: string[]; hooks: string[]; requiredHashtags: string[]; commentKeyword: string } }>("/api/creators/brand/brief", { method: "POST", body: JSON.stringify({ brandName: f.brandName, product: f.product, goal: f.goal, ...ai }) })
    setBusy(null)
    if (!r.ok) return setErr(r.error || "Could not draft the brief")
    const b = r.data.brief
    setF((x) => ({ ...x, briefSummary: b.briefSummary, keyMessages: b.keyMessages, dos: b.dos, donts: b.donts, hooks: b.hooks, requiredHashtags: b.requiredHashtags.join(" ") || x.requiredHashtags, commentKeyword: b.commentKeyword || x.commentKeyword }))
    toast.success("Brief drafted. Check every line before you open the campaign.")
  }
  const save = async () => {
    setBusy("save"); setErr(null)
    const list = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean)
    const body = { ...f, cities: list(f.cities), languages: list(f.languages), requiredHashtags: split(f.requiredHashtags), requiredMentions: split(f.requiredMentions),
      keyMessages: f.keyMessages.filter(Boolean), dos: f.dos.filter(Boolean), donts: f.donts.filter(Boolean), hooks: f.hooks.filter(Boolean), moodLinks: f.moodLinks.filter(Boolean) }
    const r = campaign
      ? await apiJson(`/api/creators/brand/campaigns/${campaign.id}`, { method: "PUT", body: JSON.stringify(body) })
      : await apiJson<{ id: string }>("/api/creators/brand/campaigns", { method: "POST", body: JSON.stringify(body) })
    setBusy(null)
    if (!r.ok) return setErr(r.error || "Could not save")
    toast.success("Campaign saved")
    if (campaign) onSaved?.()
    else router.push(`/dashboard/creators/${(r.data as { id: string }).id}`)
  }

  return (
    <div className="space-y-5">
      <div className={`${card} space-y-4`}>
        <h2 className={`${HEADING} text-lg font-bold`}>Campaign</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Campaign title" htmlFor="c-title"><input id="c-title" className={field} maxLength={120} value={f.title} onChange={(e) => set("title", e.target.value)} placeholder="Diwali glow serum launch" /></Field>
          <Field label="Brand name shown to creators" htmlFor="c-brand"><input id="c-brand" className={field} maxLength={80} value={f.brandName} onChange={(e) => set("brandName", e.target.value)} /></Field>
        </div>
        <Field label="Product or service" htmlFor="c-prod" hint="Only true facts. Creators and the AI use this."><textarea id="c-prod" rows={3} className={field} maxLength={300} value={f.product} onChange={(e) => set("product", e.target.value)} /></Field>
        <Field label="Goal"><Chips options={GOALS} value={[f.goal]} onChange={(v) => set("goal", (v.filter((g) => g !== f.goal)[0] ?? f.goal) as Goal)} labels={GOAL_LABEL} /></Field>
        <Field label="Deliverables per creator">
          <div className="flex flex-wrap gap-3">
            {CONTENT_TYPES.map((t) => (
              <label key={t} className="flex items-center gap-2 text-sm">
                <input type="number" min={0} max={20} className={`${field} !w-16`} value={f.deliverables[t] ?? 0} onChange={(e) => set("deliverables", { ...f.deliverables, [t]: Math.max(0, Math.min(20, Number(e.target.value) || 0)) })} /> {CONTENT_LABEL[t]}
              </label>
            ))}
          </div>
        </Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Fee per creator (₹)" htmlFor="c-pay"><input id="c-pay" className={field} inputMode="decimal" value={f.payInr} onChange={(e) => set("payInr", e.target.value.replace(/[^\d.]/g, ""))} /></Field>
          <Field label="Creators wanted" htmlFor="c-n"><input id="c-n" className={field} inputMode="numeric" value={f.creatorsWanted} onChange={(e) => set("creatorsWanted", e.target.value.replace(/\D/g, ""))} /></Field>
          <Field label="Bonus (optional)" htmlFor="c-bonus"><input id="c-bonus" className={field} maxLength={300} value={f.bonusNote} onChange={(e) => set("bonusNote", e.target.value)} placeholder="₹500 extra above 50K views" /></Field>
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.productSeeding} onChange={(e) => set("productSeeding", e.target.checked)} /> We send the product to each creator</label>
      </div>

      <div className={`${card} space-y-4`}>
        <h2 className={`${HEADING} text-lg font-bold`}>Who you want</h2>
        <Field label="Niches"><Chips options={NICHES} value={f.niches} onChange={(v) => set("niches", v)} /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Cities (optional)" htmlFor="c-cities" hint="Separate with commas"><input id="c-cities" className={field} value={f.cities} onChange={(e) => set("cities", e.target.value)} /></Field>
          <Field label="Languages (optional)" htmlFor="c-langs"><input id="c-langs" className={field} value={f.languages} onChange={(e) => set("languages", e.target.value)} /></Field>
          <Field label="Minimum followers" htmlFor="c-min"><input id="c-min" className={field} inputMode="numeric" value={f.minFollowers} onChange={(e) => set("minFollowers", e.target.value.replace(/\D/g, ""))} /></Field>
          <Field label="Maximum followers" htmlFor="c-max"><input id="c-max" className={field} inputMode="numeric" value={f.maxFollowers} onChange={(e) => set("maxFollowers", e.target.value.replace(/\D/g, ""))} placeholder="No limit" /></Field>
        </div>
      </div>

      <div className={`${card} space-y-4`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className={`${HEADING} text-lg font-bold`}>Brief</h2>
          <button type="button" className={ghostBtn} onClick={draft} disabled={busy !== null}>{busy === "ai" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} Draft with AI</button>
        </div>
        <div className="grid gap-4 rounded-xl bg-secondary/50 p-3 sm:grid-cols-3">
          <Field label="Audience" htmlFor="ai-aud"><input id="ai-aud" className={field} value={ai.audience} onChange={(e) => setAi({ ...ai, audience: e.target.value })} placeholder="Women 22-35 in metro cities" /></Field>
          <Field label="Tone" htmlFor="ai-tone"><input id="ai-tone" className={field} value={ai.tone} onChange={(e) => setAi({ ...ai, tone: e.target.value })} /></Field>
          <Field label="Must mention" htmlFor="ai-must"><input id="ai-must" className={field} value={ai.mustSay} onChange={(e) => setAi({ ...ai, mustSay: e.target.value })} placeholder="Free delivery, 30-day returns" /></Field>
        </div>
        <Field label="Summary" htmlFor="b-sum"><textarea id="b-sum" rows={4} className={field} maxLength={2000} value={f.briefSummary} onChange={(e) => set("briefSummary", e.target.value)} /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Key messages (one per line)" htmlFor="b-key"><ListInput id="b-key" value={f.keyMessages} onChange={(v) => set("keyMessages", v)} /></Field>
          <Field label="Hook ideas (one per line)" htmlFor="b-hooks"><ListInput id="b-hooks" value={f.hooks} onChange={(v) => set("hooks", v)} /></Field>
          <Field label="Do (one per line)" htmlFor="b-dos"><ListInput id="b-dos" value={f.dos} onChange={(v) => set("dos", v)} /></Field>
          <Field label="Don't (one per line)" htmlFor="b-donts"><ListInput id="b-donts" value={f.donts} onChange={(v) => set("donts", v)} /></Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Required hashtags" htmlFor="b-tags" hint="Up to 5"><input id="b-tags" className={field} value={f.requiredHashtags} onChange={(e) => set("requiredHashtags", e.target.value)} placeholder="#brandglow" /></Field>
          <Field label="Required mentions" htmlFor="b-ment"><input id="b-ment" className={field} value={f.requiredMentions} onChange={(e) => set("requiredMentions", e.target.value)} placeholder="@yourbrand" /></Field>
          <Field label="Ad disclosure" htmlFor="b-disc" hint="Required by Indian ad rules"><input id="b-disc" className={field} maxLength={40} value={f.disclosure} onChange={(e) => set("disclosure", e.target.value)} /></Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Comment keyword" htmlFor="b-kw" hint="Viewers comment it; Celra sends them the link by DM"><input id="b-kw" className={field} maxLength={30} value={f.commentKeyword} onChange={(e) => set("commentKeyword", e.target.value.toUpperCase())} placeholder="GLOW" /></Field>
          <Field label="Link for creators to share" htmlFor="b-url" hint="Each creator gets a tracked version"><input id="b-url" className={field} value={f.landingUrl} onChange={(e) => set("landingUrl", e.target.value)} placeholder="https://" /></Field>
        </div>
        <Field label="Mood board links (one per line)" htmlFor="b-mood"><ListInput id="b-mood" rows={2} value={f.moodLinks} onChange={(v) => set("moodLinks", v)} placeholder="https://" /></Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Usage rights" htmlFor="b-rights">
            <select id="b-rights" className={field} value={f.usageRights} onChange={(e) => set("usageRights", e.target.value as UsageRights)}>
              {USAGE_RIGHTS.map((u) => <option key={u} value={u}>{USAGE_LABEL[u]}</option>)}
            </select>
          </Field>
          <Field label="Apply by" htmlFor="b-apply"><input id="b-apply" type="date" className={field} value={f.applyBy} onChange={(e) => set("applyBy", e.target.value)} /></Field>
          <Field label="Post by" htmlFor="b-post"><input id="b-post" type="date" className={field} value={f.postBy} onChange={(e) => set("postBy", e.target.value)} /></Field>
        </div>
      </div>
      <ErrorNote message={err} />
      <button type="button" className={primaryBtn} onClick={save} disabled={busy !== null}>{busy === "save" && <Loader2 className="h-4 w-4 animate-spin" />} {campaign ? "Save changes" : "Create campaign"}</button>
    </div>
  )
}

// ---------------------------------------------------------------- campaign page
type BrandCollab = {
  id: string; status: CollabStatus; pitch: string; quotePaise: number | null; agreedPaise: number | null; matchScore: number | null; trackingCode: string | null
  postUrl: string | null; postVerified: boolean; clicks: number; paidPaise: number; creator: CreatorProfile
  latestDraft: { version: number; status: string; caption: string; mediaUrl: string | null; mediaKind: "video" | "image"; checks: { id: string; label: string; state: string; detail: string }[] } | null
}

function PayoutBox({ c, onDone }: { c: BrandCollab; onDone: () => void }) {
  const [info, setInfo] = useState<{ upi: string | null; payoutName: string; payouts: Payout[] } | null>(null)
  const [f, setF] = useState({ amountInr: c.agreedPaise ? String(Math.max(0, (c.agreedPaise - c.paidPaise) / 100)) : "", method: "upi", reference: "", note: "", paidOn: "" })
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    apiJson<{ upi: string | null; payoutName: string; payouts: Payout[] }>(`/api/creators/collabs/${c.id}/payouts`).then((r) => r.ok ? setInfo(r.data) : setErr(r.error || null))
  }, [c.id])
  const record = async () => {
    setBusy(true); setErr(null)
    const r = await apiJson(`/api/creators/collabs/${c.id}/payouts`, { method: "POST", body: JSON.stringify(f) })
    setBusy(false)
    if (!r.ok) return setErr(r.error || "Could not record")
    toast.success("Payment recorded"); onDone()
  }
  return (
    <div className="space-y-3 rounded-xl border border-border p-3 text-sm">
      <p className="font-semibold">Pay the creator</p>
      {info && <p>UPI: <code className="rounded bg-secondary px-1.5 py-0.5">{info.upi ?? "not added yet"}</code>{info.payoutName ? ` · ${info.payoutName}` : ""}</p>}
      <p className="text-xs text-muted-foreground">Send the money from your bank or UPI app, then record it here with the UTR. Agreed {formatInrPaise(c.agreedPaise)} · recorded {formatInrPaise(c.paidPaise)}.</p>
      <div className="grid gap-2 sm:grid-cols-4">
        <input className={field} inputMode="decimal" placeholder="Amount ₹" value={f.amountInr} onChange={(e) => setF({ ...f, amountInr: e.target.value.replace(/[^\d.]/g, "") })} />
        <select className={field} value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}><option value="upi">UPI</option><option value="bank">Bank transfer</option><option value="cash">Cash</option><option value="other">Other</option></select>
        <input className={field} placeholder="UTR / transaction id" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} />
        <input type="date" className={field} value={f.paidOn} onChange={(e) => setF({ ...f, paidOn: e.target.value })} />
      </div>
      <ErrorNote message={err} />
      <button type="button" className={primaryBtn} disabled={busy} onClick={record}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Record payment</button>
      {info?.payouts.length ? <ul className="text-xs text-muted-foreground">{info.payouts.map((p) => <li key={p.id}>{p.paidOn}: {formatInrPaise(p.amountPaise)} {p.method.toUpperCase()} {p.reference}{p.creatorConfirmedAt ? " · creator confirmed" : ""}</li>)}</ul> : null}
    </div>
  )
}

export function CampaignDetail({ id }: { id: string }) {
  const { data, error, loading, reload } = useApi<{ campaign: Campaign; collabs: BrandCollab[]; totals: { agreedPaise: number; paidPaise: number; clicks: number; posted: number } }>(`/api/creators/brand/campaigns/${id}`)
  const [tab, setTab] = useState<"people" | "brief" | "edit">("people")
  const [note, setNote] = useState<Record<string, string>>({})
  const [agreed, setAgreed] = useState<Record<string, string>>({})
  const [payFor, setPayFor] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const router = useRouter()

  const act = async (collabId: string, action: string, extra: Record<string, unknown> = {}) => {
    setBusy(collabId + action); setErr(null)
    const r = await apiJson(`/api/creators/collabs/${collabId}`, { method: "POST", body: JSON.stringify({ action, ...extra }) })
    setBusy(null)
    if (!r.ok) return setErr(r.error || "Could not update")
    reload()
  }
  const setStatus = async (status: "open" | "closed" | "draft") => {
    setBusy("status"); setErr(null)
    const r = await apiJson(`/api/creators/brand/campaigns/${id}`, { method: "PATCH", body: JSON.stringify({ status }) })
    setBusy(null)
    if (!r.ok) return setErr(r.error || "Could not change status")
    toast.success(status === "open" ? "Campaign is open. Creators can now apply." : "Campaign updated"); reload()
  }
  const remove = async () => {
    if (!confirm("Delete this campaign?")) return
    const r = await apiJson(`/api/creators/brand/campaigns/${id}`, { method: "DELETE" })
    if (!r.ok) return setErr(r.error || "Could not delete")
    router.push("/dashboard/creators")
  }

  if (loading) return <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
  if (error || !data) return <ErrorNote message={error || "Not found"} />
  const { campaign: c, collabs, totals } = data
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 className={`${HEADING} text-xl font-bold`}>{c.title}</h2><p className="text-sm text-muted-foreground">{deliverablesText(c.deliverables)} · {formatInrPaise(c.payPaise)} per creator · {c.status}</p></div>
        <div className="flex flex-wrap gap-2">
          {c.status !== "open" && <button type="button" className={primaryBtn} disabled={busy !== null} onClick={() => setStatus("open")}>Open for applications</button>}
          {c.status === "open" && <button type="button" className={ghostBtn} disabled={busy !== null} onClick={() => setStatus("closed")}>Close</button>}
          <Link href={`/dashboard/creators/find?campaignId=${c.id}`} className={ghostBtn}><UserPlus className="h-4 w-4" /> Invite creators</Link>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Agreed fees" value={formatInrPaise(totals.agreedPaise)} />
        <Stat label="Paid" value={formatInrPaise(totals.paidPaise)} />
        <Stat label="Posts live" value={totals.posted} />
        <Stat label="Link clicks" value={totals.clicks} />
      </div>
      <ErrorNote message={err} />
      <div className="flex gap-2 border-b border-border">
        {(["people", "brief", "edit"] as const).map((t) => <button key={t} type="button" onClick={() => setTab(t)} className={`border-b-2 px-3 py-2 text-sm font-semibold ${tab === t ? "border-brand text-brand" : "border-transparent text-muted-foreground"}`}>{{ people: `Creators (${collabs.length})`, brief: "Brief", edit: "Edit" }[t]}</button>)}
      </div>
      {tab === "brief" && <div className={card}><BriefView c={c} /></div>}
      {tab === "edit" && <><CampaignEditor campaign={c} onSaved={() => { reload(); setTab("brief") }} /><button type="button" className="text-sm text-destructive underline" onClick={remove}>Delete campaign</button></>}
      {tab === "people" && (
        !collabs.length ? <div className={card}><p className="text-sm text-muted-foreground">No creators yet. Open the campaign so creators can apply, or invite them.</p></div> :
        <div className="space-y-3">
          {collabs.map((k) => (
            <div key={k.id} className={card}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  {k.creator.profilePictureUrl ? <img src={k.creator.profilePictureUrl} alt="" className="h-10 w-10 rounded-full object-cover" /> : <span className="h-10 w-10 rounded-full bg-secondary" />}
                  <div>
                    <a href={`https://www.instagram.com/${k.creator.username}/`} target="_blank" rel="noopener noreferrer" className="font-semibold hover:underline">@{k.creator.username}</a>
                    <p className="text-xs text-muted-foreground">{compact(k.creator.followers)} followers · {k.creator.engagementPct ?? "—"}% engagement · {k.creator.city || "—"}{k.matchScore !== null ? ` · ${k.matchScore}% match` : ""}</p>
                  </div>
                </div>
                <div className="text-right text-sm"><CollabPill status={k.status} /><p className="mt-1">{k.agreedPaise !== null ? formatInrPaise(k.agreedPaise) : k.quotePaise !== null ? `asks ${formatInrPaise(k.quotePaise)}` : ""}</p></div>
              </div>
              {k.pitch && <p className="mt-3 text-sm text-muted-foreground">“{k.pitch}”</p>}
              {k.status === "applied" && (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <input className={`${field} !w-36`} inputMode="decimal" placeholder={`Fee ₹ (${(k.quotePaise ?? c.payPaise) / 100})`} value={agreed[k.id] ?? ""} onChange={(e) => setAgreed({ ...agreed, [k.id]: e.target.value.replace(/[^\d.]/g, "") })} />
                  <button type="button" className={primaryBtn} disabled={!!busy} onClick={() => act(k.id, "accept_application", { agreedInr: agreed[k.id] })}>Accept</button>
                  <button type="button" className={ghostBtn} disabled={!!busy} onClick={() => act(k.id, "reject_application")}>Decline</button>
                </div>
              )}
              {k.latestDraft && (
                <div className="mt-3 space-y-2 rounded-xl border border-border p-3">
                  <p className="text-sm font-semibold">Draft {k.latestDraft.version}</p>
                  {k.latestDraft.mediaUrl && (k.latestDraft.mediaKind === "video"
                    ? <video src={k.latestDraft.mediaUrl} controls preload="metadata" className="max-h-96 rounded-lg" />
                    : <img src={k.latestDraft.mediaUrl} alt="Draft from the creator" className="max-h-96 rounded-lg" />)}
                  {k.latestDraft.caption && <p className="whitespace-pre-line rounded-lg bg-secondary p-2 text-sm">{k.latestDraft.caption}</p>}
                  {k.latestDraft.checks.map((ch) => <p key={ch.id} className={`text-xs ${ch.state === "bad" ? "text-destructive" : ch.state === "warn" ? "text-foreground" : "text-muted-foreground"}`}>{ch.state === "good" ? "✓" : ch.state === "bad" ? "✗" : "!"} {ch.label}: {ch.detail}</p>)}
                  {k.status === "draft_submitted" && (
                    <div className="space-y-2">
                      <textarea rows={2} className={field} placeholder="Note for the creator (needed when asking for changes)" value={note[k.id] ?? ""} onChange={(e) => setNote({ ...note, [k.id]: e.target.value })} />
                      <div className="flex gap-2">
                        <button type="button" className={primaryBtn} disabled={!!busy} onClick={() => act(k.id, "approve_draft", { note: note[k.id] })}>Approve</button>
                        <button type="button" className={ghostBtn} disabled={!!busy} onClick={() => act(k.id, "request_changes", { note: note[k.id] })}>Ask for changes</button>
                      </div>
                    </div>
                  )}
                </div>
              )}
              {k.postUrl && <p className="mt-3 text-sm"><a href={k.postUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-brand underline">View post <ExternalLink className="h-3 w-3" /></a> <span className="text-xs text-muted-foreground">{k.postVerified ? "· found on the creator's account" : "· not found on the creator's account yet"} · {k.clicks} clicks</span></p>}
              <div className="mt-3 flex flex-wrap gap-2">
                {k.status === "posted" && <button type="button" className={ghostBtn} disabled={!!busy} onClick={() => act(k.id, "complete")}>Mark complete</button>}
                {["approved", "posted", "completed"].includes(k.status) && <button type="button" className={ghostBtn} onClick={() => setPayFor(payFor === k.id ? null : k.id)}>{payFor === k.id ? "Hide payment" : "Pay / record payment"}</button>}
                {["accepted", "draft_submitted", "changes_requested", "approved"].includes(k.status) && <button type="button" className="text-xs text-muted-foreground underline" disabled={!!busy} onClick={() => confirm("Cancel this collaboration?") && act(k.id, "cancel")}>Cancel collaboration</button>}
              </div>
              {payFor === k.id && <div className="mt-3"><PayoutBox c={k} onDone={() => { setPayFor(null); reload() }} /></div>}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- directory
export function CreatorDirectory({ campaignId }: { campaignId?: string }) {
  const campaigns = useApi<{ campaigns: Campaign[] }>("/api/creators/brand/campaigns")
  const [pick, setPick] = useState(campaignId ?? "")
  const [filters, setFilters] = useState({ niche: "", city: "", minFollowers: "", maxFollowers: "", q: "" })
  const qs = new URLSearchParams(Object.entries({ ...filters, campaignId: pick }).filter(([, v]) => v)).toString()
  const { data, error, loading, reload } = useApi<{ creators: (CreatorProfile & { match: { score: number; reasons: string[]; fits: boolean } | null })[] }>(`/api/creators/brand/directory?${qs}`)
  const [busy, setBusy] = useState<string | null>(null)
  const invite = async (creatorId: string) => {
    if (!pick) return toast.error("Choose a campaign to invite to")
    setBusy(creatorId)
    const r = await apiJson(`/api/creators/brand/campaigns/${pick}/invite`, { method: "POST", body: JSON.stringify({ creatorId }) })
    setBusy(null)
    if (!r.ok) return toast.error(r.error || "Could not invite")
    toast.success("Invite sent"); reload()
  }
  return (
    <div className="space-y-4">
      <div className={`${card} grid gap-3 sm:grid-cols-3`}>
        <Field label="Invite to campaign" htmlFor="d-camp">
          <select id="d-camp" className={field} value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">Choose a campaign</option>
            {campaigns.data?.campaigns.filter((c) => c.status !== "closed").map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
          </select>
        </Field>
        <Field label="Niche" htmlFor="d-niche">
          <select id="d-niche" className={field} value={filters.niche} onChange={(e) => setFilters({ ...filters, niche: e.target.value })}>
            <option value="">Any</option>{NICHES.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </Field>
        <Field label="City" htmlFor="d-city"><input id="d-city" className={field} value={filters.city} onChange={(e) => setFilters({ ...filters, city: e.target.value })} /></Field>
        <Field label="Min followers" htmlFor="d-min"><input id="d-min" className={field} inputMode="numeric" value={filters.minFollowers} onChange={(e) => setFilters({ ...filters, minFollowers: e.target.value.replace(/\D/g, "") })} /></Field>
        <Field label="Max followers" htmlFor="d-max"><input id="d-max" className={field} inputMode="numeric" value={filters.maxFollowers} onChange={(e) => setFilters({ ...filters, maxFollowers: e.target.value.replace(/\D/g, "") })} /></Field>
        <Field label="Search" htmlFor="d-q"><input id="d-q" className={field} value={filters.q} onChange={(e) => setFilters({ ...filters, q: e.target.value })} placeholder="username" /></Field>
      </div>
      {loading ? <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /> : error ? <ErrorNote message={error} /> : !data?.creators.length ? (
        <div className={card}><p className="text-sm text-muted-foreground">No creators match yet. Share your creator signup link (celra /creators) with creators you know.</p></div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {data.creators.map((p) => (
            <div key={p.userId} className={card}>
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-3">
                  {p.profilePictureUrl ? <img src={p.profilePictureUrl} alt="" className="h-11 w-11 rounded-full object-cover" /> : <span className="h-11 w-11 rounded-full bg-secondary" />}
                  <div><a href={`https://www.instagram.com/${p.username}/`} target="_blank" rel="noopener noreferrer" className="font-semibold hover:underline">@{p.username}</a><p className="text-xs text-muted-foreground">{p.displayName} · {p.city || "—"}</p></div>
                </div>
                {p.match && <span className={`${HEADING} text-lg font-bold ${p.match.fits ? "text-brand" : "text-muted-foreground"}`}>{p.match.score}%</span>}
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2 text-center text-xs">
                <div><b className="block text-sm">{compact(p.followers)}</b>{followerTier(p.followers)}</div>
                <div><b className="block text-sm">{p.engagementPct ?? "—"}%</b>engagement</div>
                <div><b className="block text-sm">{p.rateReelPaise !== null ? formatInrPaise(p.rateReelPaise) : "—"}</b>per Reel</div>
              </div>
              <p className="mt-2 line-clamp-2 text-xs text-muted-foreground">{p.niches.join(", ")}{p.bio ? ` · ${p.bio}` : ""}</p>
              {p.match?.reasons.length ? <p className="mt-1 text-xs text-brand">{p.match.reasons.join(" · ")}</p> : null}
              <button type="button" className={`${ghostBtn} mt-3 w-full`} disabled={busy === p.userId || !pick} onClick={() => invite(p.userId)}>{busy === p.userId ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />} Invite</button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- library
export function ContentLibrary() {
  const { data, error, loading } = useApi<{ items: { id: string; mediaUrl: string | null; mediaKind: "video" | "image"; caption: string; campaignTitle: string; creatorUsername: string; usageLabel: string }[] }>("/api/creators/brand/library")
  if (loading) return <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
  if (error) return <ErrorNote message={error} />
  if (!data?.items.length) return <div className={card}><p className="text-sm text-muted-foreground">Approved creator videos and pictures appear here, with the usage rights you agreed.</p></div>
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {data.items.map((i) => (
        <div key={i.id} className={card}>
          {i.mediaUrl && (i.mediaKind === "video" ? <video src={i.mediaUrl} controls preload="metadata" className="aspect-[9/16] w-full rounded-lg bg-black object-contain" /> : <img src={i.mediaUrl} alt={`From @${i.creatorUsername}`} className="w-full rounded-lg" />)}
          <p className="mt-2 text-sm font-semibold">@{i.creatorUsername}</p>
          <p className="text-xs text-muted-foreground">{i.campaignTitle} · {i.usageLabel}</p>
          {i.mediaUrl && <a href={i.mediaUrl} download className={`${ghostBtn} mt-2 w-full`}><Download className="h-4 w-4" /> Download</a>}
        </div>
      ))}
    </div>
  )
}
