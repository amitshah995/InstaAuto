import Link from "next/link"
import type { ToolMeta } from "@/lib/tools/registry"
import { ToolIcon } from "./tool-icon"

/** Card for a tool in the hub and in "More free tools". Shows the feature image when one exists. */
export function ToolCard({ tool, image, compact }: { tool: ToolMeta; image: string | null; compact?: boolean }) {
  return (
    <Link href={`/tools/${tool.slug}`} className={`au-toolcard${image ? " has-img" : ""}`}>
      {image && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={image} alt="" width={1200} height={630} loading="lazy" decoding="async" className="au-toolimg" />
      )}
      <span className="au-icon red"><ToolIcon name={tool.icon} size={16} /></span>
      <b className="au-head" style={{ fontSize: compact ? 16 : 17 }}>{tool.name}</b>
      <span className="au-muted" style={{ fontSize: compact ? 13 : 14 }}>{tool.short}</span>
    </Link>
  )
}
