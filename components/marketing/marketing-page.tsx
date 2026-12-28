import Link from "next/link"
import { ArrowRight, Check, CircleAlert, TrendingUp } from "lucide-react"
import { getPage, type SectionKey } from "@/lib/marketing-nav"
import { INDUSTRY_STORIES, type IndustryStory } from "@/lib/industry-stories"
import { INSTAGRAM_AUTH_URL } from "@/lib/instagram-auth"
import { PageShell } from "./page-shell"
import { CtaCard } from "./sections/cta-card"
import { Pill, btnOutline, btnPrimary, container, focusRing } from "./ui"

/** Generic page for /product/[slug], /features/[slug], /industries/[slug], /resources/[slug], /integrations/[slug]. */
export function MarketingPage({ section, slug }: { section: SectionKey; slug: string }) {
  const found = getPage(section, slug)
  if (!found || !found.item.page) return null
  const { item, menu } = found
  const page = item.page!
  const related = menu.items.filter((i) => i.href !== item.href)
  const story = INDUSTRY_STORIES[item.href]
  return (
    <PageShell>
      <section className="mx-auto w-full max-w-[1000px] px-4 pt-[50px] text-center sm:px-6">
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Pill>{menu.label}</Pill>
          {page.status && <span className="rounded-full bg-c-accent px-3 py-1 text-xs font-bold text-c-accent-ink">{page.status}</span>}
        </div>
        <span className="mx-auto mt-6 grid h-14 w-14 place-items-center rounded-xl bg-c-brand-soft text-c-brand" aria-hidden><item.icon className="h-7 w-7" /></span>
        <h1 className="mx-auto mt-5 max-w-[860px] font-display text-[2.25rem] font-semibold leading-[1.1] tracking-tight sm:text-5xl">{page.heading}</h1>
        <p className="mx-auto mt-4 max-w-[640px] text-base leading-relaxed text-c-muted sm:text-lg">{page.lead}</p>
        <div className="mt-7 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
          <a href={INSTAGRAM_AUTH_URL} className={`${btnPrimary} !min-h-12 !px-7`}>Start for free <ArrowRight className="h-4 w-4" aria-hidden /></a>
          <Link href="/" className={`${btnOutline} !min-h-12 !px-7`}>Back to home</Link>
        </div>
      </section>

      <section className={`${container} pt-[56px]`} aria-label="Highlights">
        <ul className="grid gap-4 md:grid-cols-3">
          {page.points.map((pt) => (
            <li key={pt} className="flex items-start gap-3 rounded-xl border border-c-line bg-c-surface p-6">
              <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-c-brand-soft text-c-brand" aria-hidden><Check className="h-4 w-4" strokeWidth={3} /></span>
              <h2 className="font-display text-lg font-semibold leading-snug">{pt}</h2>
            </li>
          ))}
        </ul>
      </section>

      {story && <IndustryStorySections story={story} />}

      <section className={`${container} pt-[56px]`} aria-labelledby="related-h">
        <h2 id="related-h" className="font-display text-2xl font-semibold">More in {menu.label}</h2>
        <ul className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {related.map((r) => (
            <li key={r.href + r.title}>
              <Link href={r.href} className={`flex h-full items-start gap-3 rounded-xl border border-c-line bg-c-surface p-4 hover:bg-c-soft ${focusRing}`}>
                <r.icon className="mt-0.5 h-6 w-6 shrink-0 text-c-brand" aria-hidden />
                <span><span className="block text-sm font-bold">{r.title}</span><span className="mt-0.5 block text-xs text-c-muted">{r.sub}</span></span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
      <CtaCard />
    </PageShell>
  )
}


/** Problem → how Celra handles it → what changes. Only on industry pages that have a story. */
function IndustryStorySections({ story }: { story: IndustryStory }) {
  return (
    <>
      <section className={`${container} pt-[64px]`} aria-labelledby="pain-h">
        <h2 id="pain-h" className="font-display text-2xl font-semibold sm:text-3xl">The problem</h2>
        <ul className="mt-5 grid gap-4 md:grid-cols-3">
          {story.pains.map((pain) => (
            <li key={pain} className="flex items-start gap-3 rounded-xl border border-c-line bg-c-surface p-6">
              <CircleAlert className="mt-0.5 h-5 w-5 shrink-0 text-c-accent" aria-hidden />
              <p className="text-[15px] leading-relaxed">{pain}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className={`${container} pt-[64px]`} aria-labelledby="flow-h">
        <h2 id="flow-h" className="font-display text-2xl font-semibold sm:text-3xl">How Celra handles one comment</h2>
        <div className="mt-5 grid items-start gap-6 lg:grid-cols-[1fr_340px]">
          <ol className="space-y-3">
            {story.flow.map((step, i) => (
              <li key={step.title} className="flex items-start gap-4 rounded-xl border border-c-line bg-c-surface p-5">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-c-brand text-sm font-bold text-white" aria-hidden>{i + 1}</span>
                <span>
                  <h3 className="font-display text-lg font-semibold leading-snug">{step.title}</h3>
                  <p className="mt-1 text-[15px] leading-relaxed text-c-muted">{step.body}</p>
                </span>
              </li>
            ))}
          </ol>
          <figure className="rounded-2xl border border-c-line bg-c-soft p-5" aria-label="Sample conversation">
            <p className="text-xs font-bold uppercase tracking-wide text-c-muted">Comment</p>
            <p className="mt-2 inline-block rounded-xl bg-c-surface px-3 py-2 text-sm font-semibold">{story.sample.comment}</p>
            <p className="mt-5 text-xs font-bold uppercase tracking-wide text-c-muted">DM from your account</p>
            <p className="mt-2 rounded-xl bg-c-brand px-4 py-3 text-sm leading-relaxed text-white">{story.sample.dm}</p>
            <figcaption className="mt-4 text-xs text-c-muted">Sample conversation. Names and details are examples.</figcaption>
          </figure>
        </div>
      </section>

      <section className={`${container} pt-[64px]`} aria-labelledby="result-h">
        <h2 id="result-h" className="font-display text-2xl font-semibold sm:text-3xl">What changes</h2>
        <ul className="mt-5 grid gap-4 md:grid-cols-3">
          {story.results.map((r) => (
            <li key={r} className="flex items-start gap-3 rounded-xl border border-c-line bg-c-brand-soft p-6">
              <TrendingUp className="mt-0.5 h-5 w-5 shrink-0 text-c-brand" aria-hidden />
              <p className="text-[15px] font-semibold leading-relaxed">{r}</p>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-c-muted">Results depend on your offer, your content and your audience.</p>
      </section>
    </>
  )
}
