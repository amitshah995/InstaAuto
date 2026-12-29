"use client"

/** Celra AI Studio: Reel scripts, AI images, picture-to-video and a library. Outputs are labelled AI-generated. */
import { Wand2 } from "lucide-react"
import { SectionShell } from "@/components/creators/ui"

const TABS = [
  { href: "/dashboard/ai-studio", label: "Scripts", exact: true },
  { href: "/dashboard/ai-studio/images", label: "Images" },
  { href: "/dashboard/ai-studio/videos", label: "Videos" },
  { href: "/dashboard/ai-studio/library", label: "Library" },
]

export default function AiStudioLayout({ children }: { children: React.ReactNode }) {
  return <SectionShell icon={<Wand2 className="h-5 w-5" />} title="AI Studio" subtitle="Write Reel scripts and make AI images and short videos. Label AI content when you post it." tabs={TABS}>{children}</SectionShell>
}
