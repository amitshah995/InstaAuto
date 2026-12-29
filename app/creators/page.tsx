import type { Metadata } from "next"
import Link from "next/link"
import { BadgeIndianRupee, CheckCircle2, FileVideo, Link2, ShieldCheck, UserRound } from "lucide-react"
import { PageShell } from "@/components/marketing/page-shell"
import { Pill, container } from "@/components/marketing/ui"
import { JoinCreatorButton } from "@/components/creators/JoinButton"
import { BRAND_NAME } from "@/lib/site"

export const metadata: Metadata = {
  title: "For creators: paid brand collaborations",
  description: `Join ${BRAND_NAME} Creators: get invited to paid brand campaigns, send drafts for review, post from your own Instagram account and track your earnings.`,
  alternates: { canonical: "/creators" },
}

const STEPS = [
  { icon: UserRound, t: "Connect and build your profile", b: "Log in with Instagram. Your followers and engagement are read from your own account, so brands see real numbers. Add your niches, city and rates." },
  { icon: FileVideo, t: "Apply or accept invites", b: "Browse open campaigns with a match score, or accept invites from brands. Each one has a clear brief, fee and usage rights before you say yes." },
  { icon: ShieldCheck, t: "Send a draft, then post", b: "Upload your draft for the brand to review. Once approved, post it from your own account with #ad and the Paid partnership label." },
  { icon: BadgeIndianRupee, t: "Get paid and see every payment", b: "Brands pay you directly by UPI or bank transfer. Every payment is recorded in your earnings, and you confirm when it arrives." },
]

const PROMISES = [
  "You always post from your own account. We never post for you.",
  "You see the fee, brief and usage rights before you accept.",
  "No fake followers, likes or comments, ever.",
  "Your UPI id is shown only to a brand that owes you money.",
]

export default function CreatorsPage() {
  return (
    <PageShell>
      <section className="mx-auto w-full max-w-[900px] px-4 pt-[50px] text-center sm:px-6">
        <div className="flex justify-center"><Pill>{BRAND_NAME} Creators</Pill></div>
        <h1 className="mt-5 font-display text-[2.25rem] font-semibold leading-[1.1] tracking-tight sm:text-5xl">Paid brand collaborations, on your terms</h1>
        <p className="mx-auto mt-4 max-w-[620px] text-base leading-relaxed text-c-muted sm:text-lg">Get invited to campaigns that fit your niche, send drafts for review, post from your own Instagram account, and keep track of every payment.</p>
        <div className="mt-7 flex justify-center"><JoinCreatorButton /></div>
        <p className="mt-3 text-xs text-c-muted">Free for creators. You need an Instagram professional account (Creator or Business).</p>
      </section>
      <section className={`${container} pt-[56px]`} aria-labelledby="how-h">
        <h2 id="how-h" className="font-display text-2xl font-semibold sm:text-3xl">How it works</h2>
        <ol className="mt-5 grid gap-4 md:grid-cols-2">
          {STEPS.map((s, i) => (
            <li key={s.t} className="rounded-xl border border-c-line bg-c-surface p-6">
              <div className="flex items-center gap-3"><span className="grid h-8 w-8 place-items-center rounded-full bg-c-brand text-sm font-bold text-white">{i + 1}</span><s.icon className="h-6 w-6 text-c-brand" aria-hidden /></div>
              <h3 className="mt-4 font-display text-xl font-semibold">{s.t}</h3>
              <p className="mt-1.5 text-[15px] leading-relaxed text-c-muted">{s.b}</p>
            </li>
          ))}
        </ol>
      </section>
      <section className={`${container} pt-[56px]`} aria-labelledby="promise-h">
        <h2 id="promise-h" className="font-display text-2xl font-semibold sm:text-3xl">What we promise creators</h2>
        <ul className="mt-5 grid gap-3 md:grid-cols-2">
          {PROMISES.map((p) => <li key={p} className="flex items-start gap-3 rounded-xl border border-c-line bg-c-brand-soft p-5 text-[15px] font-semibold"><CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-c-brand" aria-hidden />{p}</li>)}
        </ul>
      </section>
      <section className={`${container} pt-[56px] pb-4`}>
        <div className="rounded-2xl border border-c-line bg-c-soft p-8 text-center">
          <Link2 className="mx-auto h-7 w-7 text-c-brand" aria-hidden />
          <h2 className="mt-3 font-display text-2xl font-semibold">Are you a brand?</h2>
          <p className="mx-auto mt-2 max-w-[560px] text-[15px] text-c-muted">Create a campaign in the {BRAND_NAME} dashboard under Creators: write the brief with AI, invite creators, review drafts and track clicks and sales from every post.</p>
        </div>
      </section>
    </PageShell>
  )
}
