"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { Download, ImagePlus } from "lucide-react"
import { toolBySlug } from "@/lib/tools/registry"
import {
  BIO_MAX, REEL_SAFE, TILE_SIZE, buildBios, checkProfileSeo, checkUsername, gridCrop, gridTiles, usernameIdeas,
  type BioLang, type GridRows, type TileRatio,
} from "@/lib/tools/profile"
import { LeadCapture } from "./lead-capture"
import { CheckList, CopyButton, Panel, SelectField, TextField, Tile } from "./ui"

const Lead = ({ slug, context }: { slug: string; context: string }) => {
  const o = toolBySlug(slug)!.offer
  return <LeadCapture tool={slug} context={context} headline={o.headline} text={o.text} button={o.button} />
}

/** Loads a picked image file into an HTMLImageElement. The file never leaves the browser. */
function useImageFile() {
  const [img, setImg] = useState<HTMLImageElement | null>(null)
  const [error, setError] = useState("")
  const urlRef = useRef<string | null>(null)
  useEffect(() => () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current) }, [])
  function pick(file?: File | null) {
    setError("")
    if (!file) return
    if (!file.type.startsWith("image/")) { setError("Pick an image file (JPG, PNG or WebP)."); return }
    if (urlRef.current) URL.revokeObjectURL(urlRef.current)
    const url = URL.createObjectURL(file)
    urlRef.current = url
    const el = new Image()
    el.onload = () => setImg(el)
    el.onerror = () => setError("This image could not be opened. Try another file.")
    el.src = url
  }
  return { img, error, pick }
}

function ImagePicker({ id, onPick, label }: { id: string; onPick: (f?: File | null) => void; label: string }) {
  return (
    <label htmlFor={id} className="au-tile" style={{ display: "flex", gap: 12, alignItems: "center", cursor: "pointer" }}>
      <span className="au-icon red"><ImagePlus size={16} /></span>
      <span><b className="au-head" style={{ fontSize: 15 }}>{label}</b><span className="au-muted" style={{ display: "block", fontSize: 13 }}>JPG, PNG or WebP. It stays on your device.</span></span>
      <input id={id} type="file" accept="image/*" style={{ position: "absolute", width: 1, height: 1, opacity: 0 }} onChange={(e) => onPick(e.target.files?.[0])} />
    </label>
  )
}

// ---------------------------------------------------------------- grid maker
export function GridMaker() {
  const { img, error, pick } = useImageFile()
  const [rows, setRows] = useState<GridRows>(3)
  const [ratio, setRatio] = useState<TileRatio>("3:4")
  const [tiles, setTiles] = useState<{ url: string; postOrder: number; row: number; col: number }[]>([])

  useEffect(() => {
    if (!img) return
    const t = TILE_SIZE[ratio]
    const crop = gridCrop(img.naturalWidth, img.naturalHeight, rows, ratio)
    const tw = crop.sw / 3, th = crop.sh / rows
    const made = gridTiles(rows).map((tile) => {
      const c = document.createElement("canvas")
      c.width = t.w; c.height = t.h
      const ctx = c.getContext("2d")!
      ctx.imageSmoothingQuality = "high"
      ctx.drawImage(img, crop.sx + tile.col * tw, crop.sy + tile.row * th, tw, th, 0, 0, t.w, t.h)
      return { ...tile, url: c.toDataURL("image/jpeg", 0.92) }
    })
    setTiles(made)
  }, [img, rows, ratio])

  function downloadAll() {
    tiles.slice().sort((a, b) => a.postOrder - b.postOrder).forEach((t, i) => {
      setTimeout(() => {
        const a = document.createElement("a")
        a.href = t.url; a.download = `grid-post-${String(t.postOrder).padStart(2, "0")}.jpg`
        document.body.appendChild(a); a.click(); a.remove()
      }, i * 250)
    })
  }

  return (
    <>
      <Panel title="Your picture">
        <ImagePicker id="grid-img" onPick={pick} label="Choose a picture" />
        {error && <p role="alert" style={{ color: "var(--au-red)", fontSize: 14 }}>{error}</p>}
        <div className="au-grid3" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(180px,1fr))" }}>
          <SelectField id="grid-rows" label="Rows" value={String(rows)} onChange={(v) => setRows(Number(v) as GridRows)}
            options={[1, 2, 3, 4].map((r) => ({ value: String(r), label: `3 x ${r} (${r * 3} posts)` }))} />
          <SelectField id="grid-ratio" label="Post shape" value={ratio} onChange={(v) => setRatio(v as TileRatio)}
            options={[{ value: "3:4", label: "3:4 portrait (matches the profile grid)" }, { value: "4:5", label: "4:5 portrait" }, { value: "1:1", label: "1:1 square" }]} />
        </div>
      </Panel>
      {tiles.length > 0 && (
        <Panel title="Your grid" actions={<button type="button" className="au-btn" onClick={downloadAll}><Download size={16} /> Download all</button>}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 4, maxWidth: 520 }}>
            {tiles.map((t) => (
              <a key={`${t.row}-${t.col}`} href={t.url} download={`grid-post-${String(t.postOrder).padStart(2, "0")}.jpg`} style={{ position: "relative", display: "block" }} aria-label={`Download post ${t.postOrder}`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={t.url} alt={`Grid tile, post number ${t.postOrder}`} style={{ width: "100%", display: "block", borderRadius: 4 }} />
                <span style={{ position: "absolute", top: 6, left: 6, background: "rgba(14,42,51,.85)", color: "#fff", fontSize: 12, fontWeight: 700, borderRadius: 999, padding: "2px 8px" }}>{t.postOrder}</span>
              </a>
            ))}
          </div>
          <p className="au-muted" style={{ fontSize: 13 }}>Post them in number order, starting with 1 (bottom right). Instagram shows the newest post first, so the picture lines up when you finish. Each file is {TILE_SIZE[ratio].w} x {TILE_SIZE[ratio].h} pixels.</p>
        </Panel>
      )}
      <Lead slug="instagram-grid-maker" context={`grid ${rows}x3 ${ratio}`} />
    </>
  )
}

// ---------------------------------------------------------------- username checker
export function UsernameChecker() {
  const [name, setName] = useState("")
  const [extra, setExtra] = useState("")
  const r = useMemo(() => checkUsername(name), [name])
  const ideas = useMemo(() => usernameIdeas(name.replace(/^@/, ""), extra), [name, extra])
  return (
    <>
      <Panel title="Your username">
        <TextField id="un" label="Username you want" value={name} onChange={setName} placeholder="@yourbrand" maxLength={60} />
        <TextField id="un-extra" label="A word to add if it is taken (optional)" value={extra} onChange={setExtra} placeholder="city, niche or 'official'" maxLength={20} />
      </Panel>
      {r.username && (
        <Panel title={r.valid ? `@${r.username} follows Instagram's rules` : "Fix these first"}>
          <CheckList checks={r.checks} />
          <p className="au-muted" style={{ fontSize: 12 }}>This checks the rules only. It cannot tell you if the name is free, because it never logs in to Instagram. Try it in the app to see if it is taken.</p>
        </Panel>
      )}
      {ideas.length > 0 && (
        <Panel title="Ideas to try if it is taken">
          <div style={{ display: "grid", gap: 8 }}>
            {ideas.map((i) => (
              <div key={i} className="au-tile au-row"><span className="au-head" style={{ fontSize: 16 }}>@{i}</span><CopyButton text={i} small /></div>
            ))}
          </div>
        </Panel>
      )}
      <Lead slug="instagram-username-checker" context={`username ${r.username.length} chars`} />
    </>
  )
}

// ---------------------------------------------------------------- bio generator
export function BioGenerator() {
  const [who, setWho] = useState("")
  const [offer, setOffer] = useState("")
  const [proof, setProof] = useState("")
  const [place, setPlace] = useState("")
  const [keyword, setKeyword] = useState("")
  const [lang, setLang] = useState<BioLang>("en")
  const bios = useMemo(() => buildBios({ who, offer, proof, place, keyword, lang }), [who, offer, proof, place, keyword, lang])
  return (
    <>
      <Panel title="About you">
        <TextField id="bio-offer" label="What you offer" value={offer} onChange={setOffer} placeholder="online yoga classes" maxLength={70} />
        <TextField id="bio-who" label="Who it is for (optional)" value={who} onChange={setWho} placeholder="busy working women" maxLength={50} />
        <TextField id="bio-proof" label="Something true you can show (optional)" value={proof} onChange={setProof} placeholder="Certified trainer since 2018" maxLength={50} />
        <TextField id="bio-place" label="City or area (optional)" value={place} onChange={setPlace} placeholder="Pune" maxLength={30} />
        <TextField id="bio-kw" label="Comment keyword for your Reels (optional)" value={keyword} onChange={setKeyword} placeholder="YOGA" maxLength={15} />
        <SelectField id="bio-lang" label="Language" value={lang} onChange={(v) => setLang(v as BioLang)}
          options={[{ value: "en", label: "English" }, { value: "hinglish", label: "Hinglish" }, { value: "hi", label: "हिन्दी (Hindi)" }]} />
      </Panel>
      {bios.length > 0 && (
        <Panel title="Pick a bio">
          <div style={{ display: "grid", gap: 10 }}>
            {bios.map((b) => (
              <div key={b.text} className="au-tile" style={{ display: "grid", gap: 8 }}>
                <div className="au-bubble" style={{ whiteSpace: "pre-line" }}>{b.text}</div>
                <div className="au-row">
                  <span className="au-muted" style={{ fontSize: 12, color: b.fits ? undefined : "var(--au-red)" }}>{b.length} / {BIO_MAX} characters{b.fits ? "" : ": shorten your words to fit"}</span>
                  <CopyButton text={b.text} small />
                </div>
              </div>
            ))}
          </div>
          <p className="au-muted" style={{ fontSize: 12 }}>Built only from what you typed. Do not add numbers or results you cannot back up.</p>
        </Panel>
      )}
      <Lead slug="instagram-bio-generator" context={`bio ${lang}${keyword ? " with keyword" : ""}`} />
    </>
  )
}

// ---------------------------------------------------------------- Reels safe zone
export function ReelSafeZone() {
  const { img, error, pick } = useImageFile()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = canvasRef.current
    if (!c) return
    const W = 540, H = 960
    c.width = W; c.height = H
    const ctx = c.getContext("2d")!
    ctx.fillStyle = "#e9eef0"; ctx.fillRect(0, 0, W, H)
    if (img) {
      const s = Math.max(W / img.naturalWidth, H / img.naturalHeight)
      const w = img.naturalWidth * s, h = img.naturalHeight * s
      ctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h)
    }
    const top = H * REEL_SAFE.top, bottom = H * REEL_SAFE.bottom, right = W * REEL_SAFE.right, left = W * REEL_SAFE.left
    ctx.fillStyle = "rgba(255,111,77,0.42)"
    ctx.fillRect(0, 0, W, top)
    ctx.fillRect(0, H - bottom, W, bottom)
    ctx.fillRect(W - right, top, right, H - top - bottom)
    ctx.fillRect(0, top, left, H - top - bottom)
    ctx.strokeStyle = "#0B5C6E"; ctx.lineWidth = 3; ctx.setLineDash([10, 8])
    ctx.strokeRect(left, top, W - left - right, H - top - bottom)
    ctx.setLineDash([])
    ctx.fillStyle = "#fff"; ctx.font = "bold 18px system-ui, sans-serif"
    ctx.fillText("Top bar", 16, top / 2 + 6)
    ctx.fillText("Caption, music and buttons", 16, H - bottom / 2 + 6)
    ctx.save(); ctx.translate(W - right / 2 + 6, H / 2 + 50); ctx.rotate(-Math.PI / 2); ctx.fillText("Like, comment, share", 0, 0); ctx.restore()
  }, [img])
  return (
    <>
      <Panel title="Your Reel frame">
        <ImagePicker id="safe-img" onPick={pick} label="Choose a frame or cover (9:16)" />
        {error && <p role="alert" style={{ color: "var(--au-red)", fontSize: 14 }}>{error}</p>}
      </Panel>
      <Panel title="Keep text inside the dashed box">
        <canvas ref={canvasRef} role="img" aria-label="Reel frame with the areas covered by Instagram's buttons and caption shaded" style={{ width: "100%", maxWidth: 320, borderRadius: 12, justifySelf: "center" }} />
        <div className="au-grid3" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(130px,1fr))" }}>
          <Tile label="Top" value={`${Math.round(REEL_SAFE.top * 1920)} px`} />
          <Tile label="Bottom" value={`${Math.round(REEL_SAFE.bottom * 1920)} px`} />
          <Tile label="Right" value={`${Math.round(REEL_SAFE.right * 1080)} px`} />
        </div>
        <p className="au-muted" style={{ fontSize: 12 }}>Margins for a 1080 x 1920 Reel. They are a working guide: the buttons move a little between phones and app versions, and long captions cover more. Your picture is drawn on your device and not uploaded.</p>
      </Panel>
      <Lead slug="reels-safe-zone-checker" context={img ? "safe zone with image" : "safe zone"} />
    </>
  )
}

// ---------------------------------------------------------------- SEO checker
export function ProfileSeoChecker() {
  const [keyword, setKeyword] = useState("")
  const [name, setName] = useState("")
  const [username, setUsername] = useState("")
  const [bio, setBio] = useState("")
  const [caption, setCaption] = useState("")
  const r = useMemo(() => checkProfileSeo({ keyword, name, username, bio, caption }), [keyword, name, username, bio, caption])
  return (
    <>
      <Panel title="What should people find you for?">
        <TextField id="seo-kw" label="Search keyword" value={keyword} onChange={setKeyword} placeholder="yoga classes pune" maxLength={60} />
      </Panel>
      <Panel title="Your profile and a post">
        <TextField id="seo-name" label="Name field (not the username)" value={name} onChange={setName} placeholder="Asha | Yoga Teacher Pune" maxLength={90} />
        <TextField id="seo-user" label="Username" value={username} onChange={setUsername} placeholder="asha.yoga" maxLength={40} />
        <TextField id="seo-bio" label="Bio" value={bio} onChange={setBio} multiline rows={4} maxLength={300} />
        <TextField id="seo-cap" label="A recent caption (optional)" value={caption} onChange={setCaption} multiline rows={5} maxLength={2500} />
      </Panel>
      {r.total > 0 && (
        <Panel title={`${r.passed} of ${r.total} checks passed`}>
          <CheckList checks={r.checks} />
          <p className="au-muted" style={{ fontSize: 12 }}>Instagram does not publish how search ranks accounts. These checks follow its public advice to use clear keywords in your name, bio and captions.</p>
        </Panel>
      )}
      <Lead slug="instagram-seo-checker" context={`seo ${r.passed}/${r.total}`} />
    </>
  )
}
