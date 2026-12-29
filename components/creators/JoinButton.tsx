"use client"

/**
 * "Join as a creator": remembers that this visitor wants the creator portal, then starts the normal Instagram login.
 * hooks/use-instagram-session.ts reads the flag after login and opens /dashboard/creator.
 */
import { ArrowRight } from "lucide-react"
import { INSTAGRAM_AUTH_URL } from "@/lib/instagram-auth"
import { btnPrimary } from "@/components/marketing/ui"

export function JoinCreatorButton({ label = "Join as a creator" }: { label?: string }) {
  return (
    <a href={INSTAGRAM_AUTH_URL} onClick={() => { try { localStorage.setItem("pending_creator_signup", "1") } catch {} }} className={`${btnPrimary} !min-h-12 !px-7`}>
      {label} <ArrowRight className="h-4 w-4" aria-hidden />
    </a>
  )
}
