"use client"

/** Celra Creators, creator side: profile, open campaigns, collaborations and earnings. */
import { Sparkles } from "lucide-react"
import { SectionShell } from "@/components/creators/ui"

const TABS = [
  { href: "/dashboard/creator", label: "Profile", exact: true },
  { href: "/dashboard/creator/campaigns", label: "Campaigns" },
  { href: "/dashboard/creator/collabs", label: "My collaborations" },
  { href: "/dashboard/creator/earnings", label: "Earnings" },
]

export default function CreatorLayout({ children }: { children: React.ReactNode }) {
  return <SectionShell icon={<Sparkles className="h-5 w-5" />} title="Creator portal" subtitle="Get paid collaborations from brands. You post from your own account; brands pay you directly." tabs={TABS}>{children}</SectionShell>
}
