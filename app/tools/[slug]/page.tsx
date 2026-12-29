import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { TOOLS, toolBySlug } from "@/lib/tools/registry"
import { TOOL_COMPONENTS } from "@/components/tools"
import { ToolShell } from "@/components/tools/tool-shell"
import { toolImage } from "@/lib/tools/images"

export const dynamicParams = false

export function generateStaticParams() {
  return TOOLS.map((t) => ({ slug: t.slug }))
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params
  const tool = toolBySlug(slug)
  if (!tool) return {}
  const image = toolImage(tool.slug)
  const images = image ? [{ url: image, width: 1200, height: 630, alt: tool.name }] : undefined
  return {
    title: tool.title,
    description: tool.intro,
    alternates: { canonical: `/tools/${tool.slug}` },
    openGraph: { title: tool.title, description: tool.intro, url: `/tools/${tool.slug}`, type: "website", images },
    twitter: image ? { card: "summary_large_image", images: [image] } : undefined,
  }
}

export default async function ToolPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const tool = toolBySlug(slug)
  const Tool = TOOL_COMPONENTS[slug]
  if (!tool || !Tool) notFound()
  return (
    <ToolShell tool={tool}>
      <Tool />
    </ToolShell>
  )
}
