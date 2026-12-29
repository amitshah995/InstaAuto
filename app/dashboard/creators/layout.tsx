"use client"

/** Celra Creators, brand side: campaigns, creator directory and the content library. */
import { Users } from "lucide-react"
import { SectionShell } from "@/components/creators/ui"

const TABS = [
  { href: "/dashboard/creators", label: "Campaigns", exact: true },
  { href: "/dashboard/creators/find", label: "Find creators" },
  { href: "/dashboard/creators/library", label: "Content library" },
]

export default function CreatorsLayout({ children }: { children: React.ReactNode }) {
  return <SectionShell icon={<Users className="h-5 w-5" />} title="Creators" subtitle="Brief creators, review drafts before they post, and keep a record of what you paid." tabs={TABS}>{children}</SectionShell>
}
