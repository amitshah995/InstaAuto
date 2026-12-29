import fs from "node:fs"
import path from "node:path"

/**
 * Feature image for a tool, if one has been added.
 * Drop a file named after the tool's slug into public/tools/ (for example
 * public/tools/instagram-grid-maker.webp). Pages are built ahead of time, so a new
 * image shows after the next deploy. No code change is needed.
 */
const EXTS = ["webp", "png", "jpg", "jpeg"] as const

export function toolImage(slug: string): string | null {
  if (!/^[a-z0-9-]+$/.test(slug)) return null
  for (const ext of EXTS) {
    if (fs.existsSync(path.join(process.cwd(), "public", "tools", `${slug}.${ext}`))) return `/tools/${slug}.${ext}`
  }
  return null
}
