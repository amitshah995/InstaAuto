"use client"

/**
 * Celra AI Studio: Reel scripts (Claude), AI images and image-to-video (fal.ai), and a library of saved outputs.
 * Every image and video is labelled AI-generated, and the caption copy adds the label.
 * Pages: app/dashboard/ai-studio/*. API: app/api/studio/*.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { Bookmark, BookmarkCheck, Copy, Download, Film, ImageIcon, Loader2, Sparkles, Trash2, Upload } from "lucide-react"
import { ErrorNote, HEADING, apiJson, card, field, ghostBtn, primaryBtn } from "@/components/ai-agent/shared"
import { ASPECTS, VIDEO_SECONDS, withAiLabel } from "@/lib/studio/model"
import type { ReelScript } from "@/lib/studio/ai"
import { Field, Stat, uploadToSignedUrl } from "@/components/creators/ui"

type Job = {
  id: string; kind: "image" | "video"; prompt: string; status: "queued" | "running" | "done" | "failed"; error: string | null; saved: boolean; caption: string
  createdAt: string; files: { path: string; url: string | null; kind: "image" | "video" }[]
}
type Overview = {
  jobs: Job[]; scripts: { id: string; topic: string; language: string; body: ReelScript; createdAt: string }[]
  usage: { image: number; video: number }; limits: { image: number; video: number }; configured: { media: boolean; scripts: boolean }
}

/** Loads the overview and polls while any job is still running. */
function useStudio(savedOnly = false) {
  const [data, setData] = useState<Overview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(async () => {
    const r = await apiJson<Overview>(`/api/studio${savedOnly ? "?saved=1" : ""}`)
    if (r.ok) { setData(r.data); setError(null) } else setError(r.error || "Could not load")
  }, [savedOnly])
  useEffect(() => { load() }, [load])
  const running = data?.jobs.some((j) => j.status === "queued" || j.status === "running")
  useEffect(() => {
    if (!running) return
    const t = setInterval(load, 8000)
    return () => clearInterval(t)
  }, [running, load])
  return { data, error, reload: load }
}

function Usage({ d }: { d: Overview }) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <Stat label="Images this month" value={`${d.usage.image} / ${d.limits.image}`} />
      <Stat label="Videos this month" value={`${d.usage.video} / ${d.limits.video}`} />
    </div>
  )
}

function JobCard({ j, onChange }: { j: Job; onChange: () => void }) {
  const patch = async (body: Record<string, unknown>) => {
    const r = await apiJson(`/api/studio/jobs/${j.id}`, { method: "PATCH", body: JSON.stringify(body) })
    if (!r.ok) return toast.error(r.error || "Could not save")
    onChange()
  }
  const remove = async () => {
    if (!confirm("Delete this?")) return
    const r = await apiJson(`/api/studio/jobs/${j.id}`, { method: "DELETE" })
    if (!r.ok) return toast.error(r.error || "Could not delete")
    onChange()
  }
  const f = j.files[0]
  return (
    <div className={card}>
      <div className="relative overflow-hidden rounded-lg bg-secondary">
        {j.status === "done" && f?.url ? (
          f.kind === "video" ? <video src={f.url} controls preload="metadata" className="aspect-[9/16] w-full bg-black object-contain" /> : <img src={f.url} alt={j.prompt} className="w-full" />
        ) : (
          <div className="flex aspect-square items-center justify-center p-4 text-center text-sm text-muted-foreground">
            {j.status === "failed" ? j.error || "Failed" : <span className="flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> {j.kind === "video" ? "Making your video (a few minutes)…" : "Making your image…"}</span>}
          </div>
        )}
        {j.status === "done" && <span className="absolute left-2 top-2 rounded-full bg-black/70 px-2 py-0.5 text-[11px] font-semibold text-white">AI-generated</span>}
      </div>
      <p className="mt-2 line-clamp-2 text-xs text-muted-foreground">{j.prompt}</p>
      {j.status === "done" && (
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" className={ghostBtn} onClick={() => patch({ saved: !j.saved })} aria-pressed={j.saved}>{j.saved ? <BookmarkCheck className="h-4 w-4" /> : <Bookmark className="h-4 w-4" />} {j.saved ? "Saved" : "Save"}</button>
          {f?.url && <a href={f.url} download className={ghostBtn}><Download className="h-4 w-4" /></a>}
          <button type="button" className={ghostBtn} onClick={remove} aria-label="Delete"><Trash2 className="h-4 w-4" /></button>
        </div>
      )}
      {j.status === "failed" && <button type="button" className={`${ghostBtn} mt-2`} onClick={remove}><Trash2 className="h-4 w-4" /> Remove</button>}
    </div>
  )
}

function SetupNote({ what }: { what: string }) {
  return <div className={card}><p className="text-sm text-muted-foreground">{what} is not switched on yet. The account owner needs to add the key in the server settings.</p></div>
}

// ---------------------------------------------------------------- scripts
export function ScriptsPanel() {
  const { data, error, reload } = useStudio()
  const [f, setF] = useState({ topic: "", business: "", audience: "", offer: "", seconds: "30", language: "en", keyword: "" })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [current, setCurrent] = useState<ReelScript | null>(null)
  const write = async () => {
    setBusy(true); setErr(null)
    const r = await apiJson<{ script: ReelScript }>("/api/studio/scripts", { method: "POST", body: JSON.stringify(f) })
    setBusy(false)
    if (!r.ok) return setErr(r.error || "Could not write the script")
    setCurrent(r.data.script); reload()
  }
  const del = async (id: string) => {
    const r = await apiJson(`/api/studio/scripts?id=${id}`, { method: "DELETE" })
    if (r.ok) reload()
  }
  if (error) return <ErrorNote message={error} />
  if (data && !data.configured.scripts) return <SetupNote what="AI scripts (ANTHROPIC_API_KEY)" />
  return (
    <div className="space-y-5">
      <div className={`${card} space-y-4`}>
        <h2 className={`${HEADING} text-lg font-bold`}>Write a Reel script</h2>
        <Field label="Reel topic" htmlFor="s-topic"><input id="s-topic" className={field} maxLength={300} value={f.topic} onChange={(e) => setF({ ...f, topic: e.target.value })} placeholder="3 mistakes people make when buying a sofa" /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Your business" htmlFor="s-biz"><input id="s-biz" className={field} value={f.business} onChange={(e) => setF({ ...f, business: e.target.value })} placeholder="Furniture store in Pune" /></Field>
          <Field label="Audience" htmlFor="s-aud"><input id="s-aud" className={field} value={f.audience} onChange={(e) => setF({ ...f, audience: e.target.value })} /></Field>
        </div>
        <Field label="Offer or facts to mention" htmlFor="s-offer" hint="Only true facts. The AI will not invent prices or results."><input id="s-offer" className={field} value={f.offer} onChange={(e) => setF({ ...f, offer: e.target.value })} /></Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Length" htmlFor="s-len"><select id="s-len" className={field} value={f.seconds} onChange={(e) => setF({ ...f, seconds: e.target.value })}>{["15", "30", "45", "60"].map((s) => <option key={s} value={s}>{s} seconds</option>)}</select></Field>
          <Field label="Language" htmlFor="s-lang"><select id="s-lang" className={field} value={f.language} onChange={(e) => setF({ ...f, language: e.target.value })}><option value="en">English</option><option value="hinglish">Hinglish</option><option value="hi">हिन्दी (Hindi)</option></select></Field>
          <Field label="Comment keyword" htmlFor="s-kw"><input id="s-kw" className={field} maxLength={15} value={f.keyword} onChange={(e) => setF({ ...f, keyword: e.target.value.toUpperCase() })} placeholder="SOFA" /></Field>
        </div>
        <ErrorNote message={err} />
        <button type="button" className={primaryBtn} onClick={write} disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} Write script</button>
      </div>
      {current && <ScriptView s={current} />}
      {data?.scripts.length ? (
        <div className={card}>
          <h3 className={`${HEADING} font-bold`}>Saved scripts</h3>
          <ul className="mt-2 divide-y divide-border">
            {data.scripts.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                <button type="button" className="text-left hover:underline" onClick={() => setCurrent(s.body)}>{s.topic}</button>
                <button type="button" className="text-muted-foreground hover:text-destructive" onClick={() => del(s.id)} aria-label="Delete script"><Trash2 className="h-4 w-4" /></button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}

function ScriptView({ s }: { s: ReelScript }) {
  const text = [`HOOK: ${s.hook}`, ...s.beats.map((b) => `${b.time}  SAY: ${b.say}  SHOW: ${b.show}`), "", s.caption, s.hashtags.join(" ")].join("\n")
  return (
    <div className={`${card} space-y-3`}>
      <div className="flex items-center justify-between"><h3 className={`${HEADING} text-lg font-bold`}>{s.hook}</h3><button type="button" className={ghostBtn} onClick={() => { navigator.clipboard.writeText(text); toast.success("Copied") }}><Copy className="h-4 w-4" /> Copy</button></div>
      <ol className="space-y-2">{s.beats.map((b, i) => <li key={i} className="rounded-lg bg-secondary/60 p-2 text-sm"><b>{b.time}</b> · {b.say}<br /><span className="text-xs text-muted-foreground">Show: {b.show}</span></li>)}</ol>
      <div className="rounded-lg border border-border p-2 text-sm"><p className="whitespace-pre-line">{s.caption}</p><p className="mt-1 text-brand">{s.hashtags.join(" ")}</p></div>
      {s.commentKeyword && <p className="text-xs text-muted-foreground">Set up a comment-to-DM automation for the keyword <b>{s.commentKeyword}</b> before you post.</p>}
      {s.ideas.length > 0 && <p className="text-xs text-muted-foreground">Next Reel ideas: {s.ideas.join(" · ")}</p>}
    </div>
  )
}

// ---------------------------------------------------------------- images
export function ImagesPanel() {
  const { data, error, reload } = useStudio()
  const [prompt, setPrompt] = useState("")
  const [aspect, setAspect] = useState<string>("4:5")
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const make = async () => {
    setBusy(true); setErr(null)
    const r = await apiJson("/api/studio/jobs", { method: "POST", body: JSON.stringify({ kind: "image", prompt, aspect }) })
    setBusy(false)
    if (!r.ok) return setErr(r.error || "Could not start")
    setPrompt(""); reload()
  }
  if (error) return <ErrorNote message={error} />
  if (!data) return <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
  if (!data.configured.media) return <SetupNote what="AI images and videos (FAL_KEY)" />
  const jobs = data.jobs.filter((j) => j.kind === "image")
  return (
    <div className="space-y-5">
      <Usage d={data} />
      <div className={`${card} space-y-4`}>
        <h2 className={`${HEADING} text-lg font-bold`}>Make an image</h2>
        <Field label="Describe the picture" htmlFor="i-prompt" hint="Describe an original scene or product shot. Do not name real people or other brands' characters.">
          <textarea id="i-prompt" rows={3} maxLength={1500} className={field} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Our copper water bottle on a sunny kitchen counter, fresh lemons, soft morning light, photo style" />
        </Field>
        <Field label="Shape"><div className="flex flex-wrap gap-2">{ASPECTS.map((a) => <button key={a} type="button" aria-pressed={aspect === a} onClick={() => setAspect(a)} className={`rounded-full border px-3 py-1 text-xs font-semibold ${aspect === a ? "border-brand bg-brand text-brand-foreground" : "border-border"}`}>{a}</button>)}</div></Field>
        <ErrorNote message={err} />
        <button type="button" className={primaryBtn} onClick={make} disabled={busy || prompt.trim().length < 8}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImageIcon className="h-4 w-4" />} Make image</button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{jobs.map((j) => <JobCard key={j.id} j={j} onChange={reload} />)}</div>
    </div>
  )
}

// ---------------------------------------------------------------- videos
export function VideosPanel() {
  const { data, error, reload } = useStudio()
  const [prompt, setPrompt] = useState("")
  const [seconds, setSeconds] = useState(5)
  const [source, setSource] = useState<{ jobId?: string; path?: string; preview?: string } | null>(null)
  const [consent, setConsent] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const upload = async (file?: File) => {
    if (!file) return
    setBusy("upload"); setErr(null)
    const start = await apiJson<{ path: string; uploadUrl: string }>("/api/studio/upload", { method: "POST", body: JSON.stringify({ mime: file.type, size: file.size }) })
    if (!start.ok) { setBusy(null); return setErr(start.error || "Could not upload") }
    const ok = await uploadToSignedUrl(start.data.uploadUrl, file)
    setBusy(null)
    if (!ok) return setErr("The upload failed. Please try again.")
    setSource({ path: start.data.path, preview: URL.createObjectURL(file) })
  }
  const make = async () => {
    if (!source) return setErr("Pick a picture to animate.")
    setBusy("make"); setErr(null)
    const r = await apiJson("/api/studio/jobs", { method: "POST", body: JSON.stringify({ kind: "video", prompt, seconds, consent, source: source.jobId ? { jobId: source.jobId } : { path: source.path } }) })
    setBusy(null)
    if (!r.ok) return setErr(r.error || "Could not start")
    setPrompt(""); reload()
    toast.success("Video started. It takes a few minutes; you can leave this page.")
  }
  if (error) return <ErrorNote message={error} />
  if (!data) return <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
  if (!data.configured.media) return <SetupNote what="AI images and videos (FAL_KEY)" />
  const images = data.jobs.filter((j) => j.kind === "image" && j.status === "done" && j.files[0]?.url)
  const videos = data.jobs.filter((j) => j.kind === "video")
  return (
    <div className="space-y-5">
      <Usage d={data} />
      <div className={`${card} space-y-4`}>
        <h2 className={`${HEADING} text-lg font-bold`}>Turn a picture into a video</h2>
        <Field label="1. Pick a picture">
          <div className="flex flex-wrap gap-2">
            {images.slice(0, 12).map((j) => (
              <button key={j.id} type="button" aria-pressed={source?.jobId === j.id} onClick={() => setSource({ jobId: j.id, preview: j.files[0].url! })} className={`h-20 w-16 overflow-hidden rounded-lg border-2 ${source?.jobId === j.id ? "border-brand" : "border-transparent"}`}>
                <img src={j.files[0].url!} alt="" className="h-full w-full object-cover" />
              </button>
            ))}
            <button type="button" className="flex h-20 w-16 flex-col items-center justify-center rounded-lg border border-dashed border-border text-xs text-muted-foreground" onClick={() => fileRef.current?.click()} disabled={busy !== null}>
              {busy === "upload" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />} Upload
            </button>
            <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => upload(e.target.files?.[0])} />
          </div>
          {source?.preview && source.path && <img src={source.preview} alt="Picture to animate" className="mt-2 h-32 rounded-lg" />}
        </Field>
        <Field label="2. Describe the motion" htmlFor="v-prompt"><textarea id="v-prompt" rows={3} maxLength={1500} className={field} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Slow camera push-in, steam rises from the cup, soft light flickers" /></Field>
        <Field label="Length"><div className="flex gap-2">{VIDEO_SECONDS.map((s) => <button key={s} type="button" aria-pressed={seconds === s} onClick={() => setSeconds(s)} className={`rounded-full border px-3 py-1 text-xs font-semibold ${seconds === s ? "border-brand bg-brand text-brand-foreground" : "border-border"}`}>{s}s</button>)}</div></Field>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={consent} onChange={(e) => setConsent(e.target.checked)} /> I own this picture, and anyone shown in it has agreed to be in an AI video. I will label the video as AI-generated when I post it.</label>
        <ErrorNote message={err} />
        <button type="button" className={primaryBtn} onClick={make} disabled={busy !== null || !consent || !source || prompt.trim().length < 8}>{busy === "make" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Film className="h-4 w-4" />} Make video</button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{videos.map((j) => <JobCard key={j.id} j={j} onChange={reload} />)}</div>
    </div>
  )
}

// ---------------------------------------------------------------- library
export function StudioLibrary() {
  const { data, error, reload } = useStudio(true)
  const [captions, setCaptions] = useState<Record<string, string>>({})
  if (error) return <ErrorNote message={error} />
  if (!data) return <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
  if (!data.jobs.length) return <div className={card}><p className="text-sm text-muted-foreground">Save images and videos to keep them here with a caption ready to post.</p></div>
  const saveCaption = async (id: string) => {
    const r = await apiJson(`/api/studio/jobs/${id}`, { method: "PATCH", body: JSON.stringify({ caption: captions[id] ?? "" }) })
    if (r.ok) { toast.success("Caption saved"); reload() }
  }
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">Post AI images and videos with Instagram&apos;s &quot;AI info&quot; label switched on. Copying a caption here adds &quot;AI-generated&quot; to it.</p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {data.jobs.map((j) => (
          <div key={j.id} className="space-y-2">
            <JobCard j={j} onChange={reload} />
            <textarea rows={3} className={field} placeholder="Caption" value={captions[j.id] ?? j.caption} onChange={(e) => setCaptions({ ...captions, [j.id]: e.target.value })} />
            <div className="flex gap-2">
              <button type="button" className={ghostBtn} onClick={() => saveCaption(j.id)}>Save caption</button>
              <button type="button" className={ghostBtn} onClick={() => { navigator.clipboard.writeText(withAiLabel(captions[j.id] ?? j.caption)); toast.success("Caption copied with AI label") }}><Copy className="h-4 w-4" /> Copy</button>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
