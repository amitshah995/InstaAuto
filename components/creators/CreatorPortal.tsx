"use client"

/**
 * Creator side of Celra Creators: profile (stats from the creator's own Instagram account, rates, UPI id), open
 * campaigns with a match score, collaborations (brief, tracked link, draft upload, post link) and earnings.
 * Pages: app/dashboard/creator/*. API: app/api/creators/me*, /campaigns*, /collabs*.
 */
import { useEffect, useState } from "react"
import { toast } from "sonner"
import { CheckCircle2, ExternalLink, Loader2, RefreshCw, Upload } from "lucide-react"
import { ErrorNote, HEADING, apiJson, card, field, ghostBtn, primaryBtn, useApi } from "@/components/ai-agent/shared"
import { CONTENT_LABEL, CONTENT_TYPES, NICHES, USAGE_LABEL, formatInrPaise, type CollabStatus, type ContentType, type Niche, type UsageRights } from "@/lib/creators/model"
import { followerTier } from "@/lib/creators/scoring"
import type { Campaign, CreatorProfile, Payout } from "@/lib/creators/store"
import { Chips, CollabPill, Field, Stat, compact, uploadToSignedUrl } from "./ui"

const rupees = (p: number | null) => (p === null ? "" : String(p / 100))

// ---------------------------------------------------------------- profile
export function CreatorProfilePanel() {
  const { data, error, loading, reload } = useApi<{ profile: CreatorProfile | null; username: string | null }>("/api/creators/me")
  const [f, setF] = useState({ displayName: "", bio: "", city: "", languages: "", niches: [] as Niche[], contentTypes: [] as ContentType[], rateReel: "", ratePost: "", rateStory: "", rateUgc: "", payoutUpi: "", payoutName: "", visible: true })
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const p = data?.profile ?? null

  useEffect(() => {
    if (!p) return
    setF({ displayName: p.displayName, bio: p.bio, city: p.city, languages: p.languages.join(", "), niches: p.niches as Niche[], contentTypes: p.contentTypes as ContentType[],
      rateReel: rupees(p.rateReelPaise), ratePost: rupees(p.ratePostPaise), rateStory: rupees(p.rateStoryPaise), rateUgc: rupees(p.rateUgcPaise), payoutUpi: "", payoutName: p.payoutName, visible: p.visible })
  }, [p])

  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }))
  const save = async () => {
    setBusy("save"); setErr(null)
    const body: Record<string, unknown> = { ...f, languages: f.languages.split(",").map((s) => s.trim()).filter(Boolean) }
    if (!f.payoutUpi) delete body.payoutUpi // keep the saved UPI id
    const r = await apiJson("/api/creators/me", { method: "PUT", body: JSON.stringify(body) })
    setBusy(null)
    if (!r.ok) return setErr(r.error || "Could not save")
    toast.success("Profile saved"); set("payoutUpi", ""); reload()
  }
  const op = async (o: "refresh" | "terms") => {
    setBusy(o); setErr(null)
    const r = await apiJson("/api/creators/me", { method: "POST", body: JSON.stringify({ op: o }) })
    setBusy(null)
    if (!r.ok) return setErr(r.error || "Could not update")
    toast.success(o === "refresh" ? "Stats updated" : "Terms accepted"); reload()
  }

  if (loading) return <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
  if (error) return <ErrorNote message={error} />
  return (
    <div className="space-y-5">
      {!p && (
        <div className={`${card} border-brand/40 bg-brand/5`}>
          <h2 className={`${HEADING} text-lg font-bold`}>Join Celra Creators</h2>
          <p className="mt-1 text-sm text-muted-foreground">Fill in your profile to get paid collaborations from brands. Your follower and engagement numbers are read from your own Instagram account, so brands see real stats. You always post from your own account and decide which work to take.</p>
        </div>
      )}
      {p && (
        <div className={card}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm text-muted-foreground">@{p.username || data?.username}</p>
              <p className="text-xs text-muted-foreground">{p.statsUpdatedAt ? `Stats from your account, updated ${new Date(p.statsUpdatedAt).toLocaleDateString("en-IN")}` : "Stats not read yet"}</p>
            </div>
            <button type="button" className={ghostBtn} onClick={() => op("refresh")} disabled={busy !== null}>
              {busy === "refresh" ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Update stats
            </button>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="Followers" value={compact(p.followers)} sub={followerTier(p.followers)} />
            <Stat label="Engagement" value={p.engagementPct === null ? "—" : `${p.engagementPct}%`} sub="likes + comments per post" />
            <Stat label="Avg comments" value={compact(p.avgComments)} />
            <Stat label="Posts a week" value={p.postsPerWeek ?? "—"} sub={p.reelsSharePct === null ? undefined : `${p.reelsSharePct}% Reels`} />
          </div>
          {!p.termsAcceptedAt && (
            <div className="mt-4 rounded-xl border border-primary/40 bg-[#FFF6F1] p-4 text-sm text-foreground">
              <p className="font-semibold">One step left: accept the creator terms</p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
                <li>I post only from my own account and mark every paid post with #ad and Instagram&apos;s Paid partnership label.</li>
                <li>I only say true things about a product and follow each brief&apos;s do&apos;s and don&apos;ts.</li>
                <li>I do not buy followers, likes or comments.</li>
                <li>Brands pay me directly; Celra records the payment but does not hold the money.</li>
              </ul>
              <button type="button" className={`${primaryBtn} mt-3`} onClick={() => op("terms")} disabled={busy !== null}>
                {busy === "terms" ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} I agree
              </button>
            </div>
          )}
        </div>
      )}
      <div className={`${card} space-y-4`}>
        <h2 className={`${HEADING} text-lg font-bold`}>Your creator profile</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Display name" htmlFor="cp-name"><input id="cp-name" className={field} maxLength={80} value={f.displayName} onChange={(e) => set("displayName", e.target.value)} /></Field>
          <Field label="City" htmlFor="cp-city"><input id="cp-city" className={field} maxLength={60} value={f.city} onChange={(e) => set("city", e.target.value)} placeholder="Pune" /></Field>
        </div>
        <Field label="About you" htmlFor="cp-bio" hint="What you make and who watches it."><textarea id="cp-bio" rows={3} className={field} maxLength={600} value={f.bio} onChange={(e) => set("bio", e.target.value)} /></Field>
        <Field label="Niches (pick up to 5)"><Chips options={NICHES} value={f.niches} onChange={(v) => set("niches", v)} max={5} /></Field>
        <Field label="What you make"><Chips options={CONTENT_TYPES} value={f.contentTypes} onChange={(v) => set("contentTypes", v)} labels={CONTENT_LABEL} /></Field>
        <Field label="Languages" htmlFor="cp-lang" hint="Separate with commas"><input id="cp-lang" className={field} value={f.languages} onChange={(e) => set("languages", e.target.value)} placeholder="Hindi, English, Marathi" /></Field>
        <div className="grid gap-4 sm:grid-cols-4">
          {(["rateReel", "ratePost", "rateStory", "rateUgc"] as const).map((k) => (
            <Field key={k} label={`${{ rateReel: "Reel", ratePost: "Post", rateStory: "Story", rateUgc: "UGC video" }[k]} rate (₹)`} htmlFor={`cp-${k}`}>
              <input id={`cp-${k}`} className={field} inputMode="decimal" value={f[k]} onChange={(e) => set(k, e.target.value.replace(/[^\d.]/g, ""))} placeholder="Optional" />
            </Field>
          ))}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="UPI id for payments" htmlFor="cp-upi" hint={p?.hasUpi ? "Saved. Type a new one to replace it. Only brands that owe you money can see it." : "Only brands that owe you money can see it."}>
            <input id="cp-upi" className={field} autoComplete="off" value={f.payoutUpi} onChange={(e) => set("payoutUpi", e.target.value.trim())} placeholder={p?.hasUpi ? "•••••• saved" : "name@bank"} />
          </Field>
          <Field label="Name on the account" htmlFor="cp-pname"><input id="cp-pname" className={field} maxLength={80} value={f.payoutName} onChange={(e) => set("payoutName", e.target.value)} /></Field>
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.visible} onChange={(e) => set("visible", e.target.checked)} /> Let brands find me and send invites</label>
        <ErrorNote message={err} />
        <button type="button" className={primaryBtn} onClick={save} disabled={busy !== null}>{busy === "save" && <Loader2 className="h-4 w-4 animate-spin" />} Save profile</button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- open campaigns
type OpenCampaign = Campaign & { myStatus: CollabStatus | null; match: { score: number; reasons: string[]; fits: boolean } | null }

export function deliverablesText(d: Record<string, number | undefined>) {
  const plural = (label: string, n: number) => (n === 1 ? label : label === "Story" ? "Stories" : label.startsWith("UGC") ? `${label.replace("UGC video", "UGC videos")}` : `${label}s`)
  return Object.entries(d).filter(([, n]) => n).map(([k, n]) => `${n} ${plural(CONTENT_LABEL[k as ContentType] ?? k, n!)}`).join(", ")
}

export function BriefView({ c }: { c: Campaign }) {
  const list = (title: string, items: string[]) => items.length > 0 && (
    <div><p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</p><ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm">{items.map((i) => <li key={i}>{i}</li>)}</ul></div>
  )
  return (
    <div className="space-y-3 text-sm">
      {c.briefSummary && <p className="whitespace-pre-line">{c.briefSummary}</p>}
      {list("Key messages", c.keyMessages)}
      <div className="grid gap-3 sm:grid-cols-2">{list("Do", c.dos)}{list("Don't", c.donts)}</div>
      {list("Hook ideas", c.hooks)}
      <div className="flex flex-wrap gap-2 text-xs">
        {[...c.requiredHashtags, ...c.requiredMentions].map((t) => <span key={t} className="rounded-full bg-secondary px-2 py-0.5 font-semibold">{t}</span>)}
        {c.commentKeyword && <span className="rounded-full bg-brand/15 px-2 py-0.5 font-semibold text-brand">Ask viewers to comment {c.commentKeyword}</span>}
        <span className="rounded-full bg-[#FFF6F1] px-2 py-0.5 font-semibold">Disclosure: {c.disclosure}</span>
      </div>
      {c.moodLinks.length > 0 && <p className="text-xs">Mood board: {c.moodLinks.map((l, i) => <a key={l} href={l} target="_blank" rel="noopener noreferrer" className="mr-2 underline">link {i + 1}</a>)}</p>}
      <p className="text-xs text-muted-foreground">Usage rights: {USAGE_LABEL[c.usageRights as UsageRights]}</p>
    </div>
  )
}

export function CreatorCampaignsPanel() {
  const { data, error, loading, reload } = useApi<{ campaigns: OpenCampaign[]; hasProfile: boolean; termsAccepted: boolean }>("/api/creators/campaigns")
  const [open, setOpen] = useState<string | null>(null)
  const [pitch, setPitch] = useState("")
  const [quote, setQuote] = useState("")
  const [agree, setAgree] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const apply = async (id: string) => {
    setBusy(true); setErr(null)
    const r = await apiJson(`/api/creators/campaigns/${id}`, { method: "POST", body: JSON.stringify({ pitch, quoteInr: quote, acceptTerms: agree }) })
    setBusy(false)
    if (!r.ok) return setErr(r.error || "Could not apply")
    toast.success("Application sent"); setOpen(null); setPitch(""); setQuote(""); setAgree(false); reload()
  }

  if (loading) return <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
  if (error) return <ErrorNote message={error} />
  if (!data?.hasProfile || !data.termsAccepted) return <div className={card}><p className="text-sm">Finish your <a href="/dashboard/creator" className="font-semibold text-brand underline">creator profile</a> and accept the creator terms to apply.</p></div>
  if (!data.campaigns.length) return <div className={card}><p className="text-sm text-muted-foreground">No open campaigns right now. New ones appear here, and brands can also invite you directly.</p></div>
  return (
    <div className="space-y-3">
      {data.campaigns.map((c) => (
        <div key={c.id} className={card}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-muted-foreground">{c.brandName || "Brand"}</p>
              <h3 className={`${HEADING} text-lg font-bold`}>{c.title}</h3>
              <p className="text-sm text-muted-foreground">{deliverablesText(c.deliverables)} · {c.payPaise ? `${formatInrPaise(c.payPaise)} per creator` : "Fee on agreement"}{c.productSeeding ? " · product sent to you" : ""}{c.applyBy ? ` · apply by ${c.applyBy}` : ""}</p>
            </div>
            <div className="text-right">
              {c.match && <p className={`${HEADING} text-xl font-bold ${c.match.fits ? "text-brand" : "text-muted-foreground"}`}>{c.match.score}% match</p>}
              {c.myStatus ? <CollabPill status={c.myStatus} /> : (
                <button type="button" className={`${primaryBtn} mt-1`} onClick={() => { setOpen(open === c.id ? null : c.id); setErr(null) }}>{open === c.id ? "Close" : "View and apply"}</button>
              )}
            </div>
          </div>
          {c.match && c.match.reasons.length > 0 && <p className="mt-2 text-xs text-muted-foreground">{c.match.reasons.join(" · ")}</p>}
          {c.match && !c.match.fits && <p className="mt-1 text-xs text-muted-foreground">You may not match this brand&apos;s niche or follower range. You can still apply.</p>}
          {open === c.id && (
            <div className="mt-4 space-y-4 border-t border-border pt-4">
              <BriefView c={c} />
              <Field label="Why you are a good fit" htmlFor={`pitch-${c.id}`}><textarea id={`pitch-${c.id}`} rows={3} maxLength={1000} className={field} value={pitch} onChange={(e) => setPitch(e.target.value)} /></Field>
              <Field label="Your fee for this (₹, optional)" htmlFor={`quote-${c.id}`} hint="Leave empty to accept the listed fee."><input id={`quote-${c.id}`} className={field} inputMode="decimal" value={quote} onChange={(e) => setQuote(e.target.value.replace(/[^\d.]/g, ""))} /></Field>
              <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={agree} onChange={(e) => setAgree(e.target.checked)} /> I will follow this brief, disclose the paid partnership ({c.disclosure}), and allow: {USAGE_LABEL[c.usageRights as UsageRights].toLowerCase()}.</label>
              <ErrorNote message={err} />
              <button type="button" className={primaryBtn} disabled={busy || !agree} onClick={() => apply(c.id)}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Send application</button>
            </div>
          )}
        </div>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------- my collaborations
type MyCollab = {
  id: string; status: CollabStatus; agreedPaise: number | null; brandNote: string; postUrl: string | null; postVerified: boolean; clicks: number
  campaign: Campaign; trackingUrl: string | null
  latestDraft: { version: number; status: string; reviewNote: string; mediaUrl: string | null; mediaKind: string; checks: { id: string; label: string; state: string; detail: string }[] } | null
}

function DraftUploader({ collab, onDone }: { collab: MyCollab; onDone: () => void }) {
  const [file, setFile] = useState<File | null>(null)
  const [caption, setCaption] = useState("")
  const [pct, setPct] = useState<number | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const send = async () => {
    if (!file) return setErr("Choose your video or picture.")
    setErr(null); setPct(0)
    const start = await apiJson<{ submissionId: string; uploadUrl: string }>(`/api/creators/collabs/${collab.id}/draft`, { method: "POST", body: JSON.stringify({ mime: file.type, size: file.size, caption }) })
    if (!start.ok) { setPct(null); return setErr(start.error || "Could not start the upload") }
    const ok = await uploadToSignedUrl(start.data.uploadUrl, file, setPct)
    if (!ok) { setPct(null); return setErr("The upload failed. Please try again.") }
    const done = await apiJson<{ checks: { state: string; label: string; detail: string }[] }>(`/api/creators/collabs/${collab.id}/draft`, { method: "PUT", body: JSON.stringify({ submissionId: start.data.submissionId }) })
    setPct(null)
    if (!done.ok) return setErr(done.error || "Could not send the draft")
    const blocking = done.data.checks?.filter((c) => c.state === "bad") ?? []
    toast.success(blocking.length ? "Draft sent. Fix the flagged items in your final post." : "Draft sent for review")
    onDone()
  }
  return (
    <div className="space-y-3 rounded-xl border border-border p-3">
      <p className="text-sm font-semibold">Send your draft for review</p>
      <input type="file" accept="video/mp4,video/quicktime,video/webm,image/jpeg,image/png,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-sm" />
      <textarea rows={4} maxLength={2200} className={field} placeholder={`Caption you will post. Include ${collab.campaign.disclosure} and the required tags.`} value={caption} onChange={(e) => setCaption(e.target.value)} />
      <ErrorNote message={err} />
      <button type="button" className={primaryBtn} onClick={send} disabled={pct !== null}>{pct !== null ? <><Loader2 className="h-4 w-4 animate-spin" /> {pct}%</> : <><Upload className="h-4 w-4" /> Send draft</>}</button>
    </div>
  )
}

export function MyCollabsPanel() {
  const { data, error, loading, reload } = useApi<{ collabs: MyCollab[] }>("/api/creators/me/collabs")
  const [postUrl, setPostUrl] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const act = async (id: string, action: string, extra: Record<string, unknown> = {}) => {
    setBusy(id + action); setErr(null)
    const r = await apiJson<{ postVerified?: boolean }>(`/api/creators/collabs/${id}`, { method: "POST", body: JSON.stringify({ action, ...extra }) })
    setBusy(null)
    if (!r.ok) return setErr(r.error || "Could not update")
    if (action === "submit_post") toast.success(r.data.postVerified ? "Post link saved and found on your account" : "Post link saved. We could not find it on your account yet; the brand will check it.")
    reload()
  }
  if (loading) return <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
  if (error) return <ErrorNote message={error} />
  if (!data?.collabs.length) return <div className={card}><p className="text-sm text-muted-foreground">No collaborations yet. Apply to a campaign or wait for an invite.</p></div>
  return (
    <div className="space-y-3">
      <ErrorNote message={err} />
      {data.collabs.map((c) => (
        <details key={c.id} className={card} open={["invited", "accepted", "changes_requested", "approved"].includes(c.status)}>
          <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2">
            <span><span className="text-xs text-muted-foreground">{c.campaign.brandName || "Brand"} · </span><span className={`${HEADING} font-bold`}>{c.campaign.title}</span></span>
            <span className="flex items-center gap-2 text-sm">{c.agreedPaise !== null && <span className="font-semibold">{formatInrPaise(c.agreedPaise)}</span>}<CollabPill status={c.status} /></span>
          </summary>
          <div className="mt-4 space-y-4">
            <BriefView c={c.campaign} />
            {c.brandNote && <p className="rounded-lg bg-[#FFF6F1] p-3 text-sm"><b>Note from the brand:</b> {c.brandNote}</p>}
            {c.status === "invited" && (
              <div className="flex gap-2">
                <button type="button" className={primaryBtn} disabled={!!busy} onClick={() => act(c.id, "accept_invite")}>Accept invite ({formatInrPaise(c.campaign.payPaise)})</button>
                <button type="button" className={ghostBtn} disabled={!!busy} onClick={() => act(c.id, "decline_invite")}>Decline</button>
              </div>
            )}
            {c.status === "applied" && <button type="button" className={ghostBtn} disabled={!!busy} onClick={() => act(c.id, "withdraw")}>Withdraw application</button>}
            {c.trackingUrl && (
              <div className="rounded-xl border border-border p-3 text-sm">
                <p className="font-semibold">Your tracked link</p>
                <div className="mt-1 flex flex-wrap items-center gap-2"><code className="rounded bg-secondary px-2 py-1">{c.trackingUrl}</code><button type="button" className={ghostBtn} onClick={() => { navigator.clipboard.writeText(c.trackingUrl!); toast.success("Copied") }}>Copy</button></div>
                <p className="mt-1 text-xs text-muted-foreground">Put it in your bio or Story while the campaign runs. {c.clicks} clicks so far.</p>
              </div>
            )}
            {c.latestDraft && (
              <div className="space-y-2 rounded-xl border border-border p-3 text-sm">
                <p className="font-semibold">Draft {c.latestDraft.version}: {c.latestDraft.status === "pending" ? "waiting for review" : c.latestDraft.status.replace("_", " ")}</p>
                {c.latestDraft.reviewNote && <p className="text-muted-foreground">{c.latestDraft.reviewNote}</p>}
                {c.latestDraft.checks.filter((k) => k.state !== "good").map((k) => <p key={k.id} className={k.state === "bad" ? "text-destructive" : "text-muted-foreground"}>• {k.label}: {k.detail}</p>)}
              </div>
            )}
            {(c.status === "accepted" || c.status === "changes_requested") && <DraftUploader collab={c} onDone={reload} />}
            {(c.status === "approved" || c.status === "posted") && (
              <div className="space-y-2 rounded-xl border border-border p-3">
                <p className="text-sm font-semibold">{c.status === "approved" ? "Approved. Post it from your account, then paste the link." : "Posted"}</p>
                {c.postUrl && <a href={c.postUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm text-brand underline">{c.postUrl} <ExternalLink className="h-3 w-3" /></a>}
                {c.postUrl && <p className="text-xs text-muted-foreground">{c.postVerified ? "Found on your account." : "Not found on your account yet."}</p>}
                <div className="flex flex-wrap gap-2">
                  <input className={`${field} !w-auto max-w-md flex-1`} placeholder="https://www.instagram.com/reel/..." value={postUrl[c.id] ?? ""} onChange={(e) => setPostUrl((m) => ({ ...m, [c.id]: e.target.value }))} />
                  <button type="button" className={primaryBtn} disabled={!!busy} onClick={() => act(c.id, "submit_post", { postUrl: postUrl[c.id] })}>{c.postUrl ? "Update link" : "Submit post link"}</button>
                </div>
              </div>
            )}
          </div>
        </details>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------- earnings
export function EarningsPanel() {
  const { data, error, loading, reload } = useApi<{ payouts: Payout[]; totals: { receivedPaise: number; pendingPaise: number } }>("/api/creators/me/payouts")
  const confirm = async (id: string) => {
    const r = await apiJson("/api/creators/me/payouts", { method: "POST", body: JSON.stringify({ payoutId: id }) })
    if (!r.ok) return toast.error(r.error || "Could not confirm")
    toast.success("Marked as received"); reload()
  }
  if (loading) return <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
  if (error) return <ErrorNote message={error} />
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <Stat label="Received" value={formatInrPaise(data?.totals.receivedPaise ?? 0)} />
        <Stat label="Still due" value={formatInrPaise(data?.totals.pendingPaise ?? 0)} sub="agreed fees on approved work, not yet recorded as paid" />
      </div>
      <p className="text-xs text-muted-foreground">Brands pay you directly by UPI or bank transfer. Celra keeps the record so both sides can see it. If a payment is late, message the brand from your collaboration.</p>
      <div className={card}>
        {!data?.payouts.length ? <p className="text-sm text-muted-foreground">No payments recorded yet.</p> : (
          <ul className="divide-y divide-border">
            {data.payouts.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                <span><b>{formatInrPaise(p.amountPaise)}</b> · {p.brandName || "Brand"} · {p.campaignTitle}<br /><span className="text-xs text-muted-foreground">{p.paidOn} · {p.method.toUpperCase()}{p.reference ? ` · ref ${p.reference}` : ""}</span></span>
                {p.creatorConfirmedAt ? <span className="text-xs font-semibold text-brand">Received</span> : <button type="button" className={ghostBtn} onClick={() => confirm(p.id)}>I received this</button>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
