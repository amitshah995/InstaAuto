"use client"

/**
 * Shared UI for Celra Creators (brand and creator sides) and AI Studio: the section shell with tabs, labelled fields,
 * a list input, a status pill and a stat tile. Styling follows components/ai-agent/shared.tsx.
 */
import Link from "next/link"
import { usePathname } from "next/navigation"
import type { ReactNode } from "react"
import { cn } from "@/lib/utils"
import { HEADING, field } from "@/components/ai-agent/shared"
import { STATUS_LABEL, type CollabStatus } from "@/lib/creators/model"

export function SectionShell({ icon, title, subtitle, tabs, children }: {
  icon: ReactNode; title: string; subtitle: string; tabs: { href: string; label: string; exact?: boolean }[]; children: ReactNode
}) {
  const pathname = usePathname()
  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6 sm:py-8">
      <div className="flex items-center gap-3">
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand text-brand-foreground">{icon}</span>
        <div>
          <h1 className={`${HEADING} text-2xl font-bold text-foreground sm:text-3xl`}>{title}</h1>
          <p className="text-sm text-muted-foreground">{subtitle}</p>
        </div>
      </div>
      <nav aria-label={`${title} sections`} className="-mx-4 mt-5 flex gap-1 overflow-x-auto border-b border-border px-4 sm:mx-0 sm:px-0">
        {tabs.map((t) => {
          const active = t.exact ? pathname === t.href : pathname.startsWith(t.href)
          return (
            <Link key={t.href} href={t.href} aria-current={active ? "page" : undefined} className={cn("shrink-0 border-b-2 px-3 py-2.5 text-sm font-semibold transition-colors", active ? "border-brand text-brand" : "border-transparent text-muted-foreground hover:text-foreground")}>
              {t.label}
            </Link>
          )
        })}
      </nav>
      <div className="mt-6">{children}</div>
    </div>
  )
}

export function Field({ label, hint, htmlFor, children }: { label: string; hint?: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={htmlFor} className="block text-sm font-semibold text-foreground">{label}</label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}

/** One item per line. Stored as a string while editing, split on save. */
export function ListInput({ id, value, onChange, placeholder, rows = 3 }: { id: string; value: string[]; onChange: (v: string[]) => void; placeholder?: string; rows?: number }) {
  return (
    <textarea id={id} rows={rows} className={field} placeholder={placeholder} value={value.join("\n")}
      onChange={(e) => onChange(e.target.value.split("\n").map((s) => s.slice(0, 200)).slice(0, 10))} />
  )
}

/** Toggle chips for a fixed set of options. */
export function Chips<T extends string>({ options, value, onChange, labels, max }: { options: readonly T[]; value: T[]; onChange: (v: T[]) => void; labels?: Partial<Record<T, string>>; max?: number }) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((o) => {
        const on = value.includes(o)
        return (
          <button key={o} type="button" aria-pressed={on}
            onClick={() => onChange(on ? value.filter((v) => v !== o) : max && value.length >= max ? value : [...value, o])}
            className={cn("rounded-full border px-3 py-1 text-xs font-semibold transition-colors", !labels?.[o] && "capitalize", on ? "border-brand bg-brand text-brand-foreground" : "border-border bg-card text-muted-foreground hover:text-foreground")}>
            {labels?.[o] ?? o}
          </button>
        )
      })}
    </div>
  )
}

const PILL: Partial<Record<CollabStatus, string>> = {
  invited: "bg-secondary text-foreground", applied: "bg-accent text-accent-foreground", accepted: "bg-brand/15 text-brand",
  draft_submitted: "bg-[#FFF6F1] text-foreground border border-primary/50", changes_requested: "bg-[#FFF6F1] text-foreground",
  approved: "bg-brand/15 text-brand", posted: "bg-brand text-brand-foreground", completed: "bg-brand text-brand-foreground",
}
export function CollabPill({ status }: { status: CollabStatus }) {
  return <span className={cn("inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold", PILL[status] ?? "bg-secondary text-muted-foreground")}>{STATUS_LABEL[status] ?? status}</span>
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: string }) {
  return (
    <div className="rounded-xl border border-border bg-card p-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={`${HEADING} mt-1 text-xl font-bold text-foreground`}>{value}</p>
      {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
    </div>
  )
}

export const compact = (n: number | null | undefined) =>
  n === null || n === undefined ? "—" : n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}K` : String(n)

/** Uploads a file to a one-time signed URL from our API, with progress. */
export function uploadToSignedUrl(url: string, file: File, onProgress?: (pct: number) => void): Promise<boolean> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest()
    xhr.open("PUT", url)
    xhr.setRequestHeader("content-type", file.type)
    xhr.setRequestHeader("x-upsert", "false")
    xhr.upload.onprogress = (e) => { if (e.lengthComputable && onProgress) onProgress(Math.round((e.loaded / e.total) * 100)) }
    xhr.onload = () => resolve(xhr.status >= 200 && xhr.status < 300)
    xhr.onerror = () => resolve(false)
    xhr.send(file)
  })
}
