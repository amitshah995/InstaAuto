"use client"

import * as React from "react"
import { cn } from "@/lib/utils"
import {
  Zap,
  MessageSquare,
  BarChart3,
  Settings,
  LogOut,
  Sun,
  Moon,
  Menu,
  X,
  Compass,
  Users,
  Link2, Clapperboard,
  ClipboardCheck,
  Wrench,
  CreditCard,
  Bot,
  Wand2,
  Sparkles,
} from "lucide-react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { useTheme } from "next-themes"
import { CelraLogo } from "@/components/ui/celra-logo"
import { INSTAGRAM_AUTH_URL } from "@/lib/instagram-auth"
import { useWorkspaceRole } from "@/hooks/use-workspace-role"
import type { Permission } from "@/lib/roles/matrix"

interface TopNavbarProps {
  username?: string
  profilePictureUrl?: string
  onLogout?: () => void
  isConnected?: boolean
}

/** `perm`: agency role needed to see the entry (lib/roles/matrix.ts); `agency`: only for people with client workspaces. */
type NavEntry = { href: string; icon: React.ReactNode; label: string; exact?: boolean; also?: string[]; badge?: string; perm?: Permission; agency?: boolean }

const navItems: NavEntry[] = [
  { href: "/dashboard", icon: <Zap className="w-4 h-4" />, label: "Home", exact: true, perm: "dashboard.read" },
  { href: "/dashboard/automations", icon: <Zap className="w-4 h-4" />, label: "Automations", perm: "dashboard.read" },
  { href: "/dashboard/inbox", icon: <MessageSquare className="w-4 h-4" />, label: "Inbox", perm: "inbox.read" },
  { href: "/dashboard/ai-agent", icon: <Bot className="w-4 h-4" />, label: "AI Sales Agent", badge: "New", perm: "dashboard.read" },
  { href: "/dashboard/contacts", icon: <Users className="w-4 h-4" />, label: "Contacts", perm: "dashboard.read" },
  { href: "/dashboard/links", icon: <Link2 className="w-4 h-4" />, label: "Links", perm: "dashboard.read" },
  { href: "/dashboard/studio", icon: <Clapperboard className="w-4 h-4" />, label: "Studio", perm: "dashboard.read" },
  { href: "/dashboard/ai-studio", icon: <Wand2 className="w-4 h-4" />, label: "AI Studio", badge: "New", perm: "dashboard.read" },
  { href: "/dashboard/creators", icon: <Sparkles className="w-4 h-4" />, label: "Creators", also: ["/dashboard/creator"], badge: "New", perm: "dashboard.read" },
  { href: "/dashboard/analytics", icon: <BarChart3 className="w-4 h-4" />, label: "Analytics", perm: "dashboard.read" },
  { href: "/dashboard/reports", icon: <BarChart3 className="w-4 h-4" />, label: "Reports", perm: "dashboard.read" },
  { href: "/instagram-audit", icon: <ClipboardCheck className="w-4 h-4" />, label: "Audit", also: ["/audit"] },
  { href: "/tools", icon: <Wrench className="w-4 h-4" />, label: "Tools" },
  { href: "/dashboard/clients", icon: <Users className="w-4 h-4" />, label: "Clients", agency: true },
  { href: "/dashboard/billing", icon: <CreditCard className="w-4 h-4" />, label: "Billing", perm: "billing.manage" },
  { href: "/dashboard/settings", icon: <Settings className="w-4 h-4" />, label: "Settings" },
]

export function TopNavbar({ username = "User", profilePictureUrl, onLogout, isConnected = true }: TopNavbarProps) {
  const pathname = usePathname()
  const { theme, setTheme } = useTheme()
  const [mounted, setMounted] = React.useState(false)
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false)

  React.useEffect(() => { setMounted(true) }, [])

  const team = useWorkspaceRole()
  // Hide entries the current role cannot use (cosmetic: the API enforces roles). "Clients" only for agency users.
  const visibleItems = navItems.filter((i) => (!i.perm || team.can(i.perm)) && (!i.agency || team.workspaces > 0 || team.acting))

  const isActive = (item: NavEntry) => {
    if (item.exact) return pathname === item.href
    const extra = item.also ?? []
    return [item.href, ...extra].some((p) => pathname === p || pathname.startsWith(p + "/"))
  }

  return (
    <>
      <nav className="h-14 border-b border-border bg-card sticky top-0 z-50 flex items-center px-4 md:px-6 gap-1 select-none">
        {/* Logo */}
        <Link href={isConnected ? "/dashboard" : "/"} className="flex items-center shrink-0 mr-4 md:mr-8 hover:opacity-90 transition-opacity">
          <CelraLogo variant="full" size={30} className="text-foreground" />
        </Link>

        {/* Desktop Nav Tabs */}
        <div className="hidden md:flex items-center gap-0.5 flex-1 min-w-0 overflow-x-auto whitespace-nowrap [scrollbar-width:none]">
          {isConnected ? (
            <>
              {visibleItems.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    "relative shrink-0 px-3 py-2 rounded-md text-sm font-medium transition-colors duration-200",
                    isActive(item)
                      ? "text-brand bg-brand/10"
                      : "text-muted-foreground hover:text-foreground hover:bg-accent"
                  )}
                >
                  {item.label}
                  {item.badge && <span className="ml-1.5 rounded-full bg-primary px-1.5 py-0.5 align-middle text-[10px] font-bold leading-none text-primary-foreground">{item.badge}</span>}
                </Link>
              ))}
              <Link
                href="/dashboard/help"
                className={cn(
                  "relative px-4 py-2 rounded-md text-sm font-medium transition-colors duration-200",
                  pathname.startsWith("/dashboard/help")
                    ? "text-brand bg-brand/10"
                    : "text-muted-foreground hover:text-foreground hover:bg-accent"
                )}
              >
                Help
              </Link>
            </>
          ) : null}
        </div>

        {/* Right Side — Theme + Auth / Connect */}
        <div className="ml-auto flex items-center gap-2">
          {/* Theme Toggle */}
          <button
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            className="w-9 h-9 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-accent transition-colors cursor-pointer"
            title="Toggle theme"
          >
            {mounted && theme === "dark" ? (
              <Sun className="w-[18px] h-[18px]" />
            ) : (
              <Moon className="w-[18px] h-[18px]" />
            )}
          </button>

          {/* Connect Button or Profile Avatar */}
          {!isConnected ? (
            <a
              href={INSTAGRAM_AUTH_URL}
              className="flex items-center gap-1.5 px-4 py-1.5 rounded-md bg-primary text-primary-foreground text-xs sm:text-sm font-semibold transition-colors hover:bg-primary/90 cursor-pointer"
            >
              <span>Connect</span>
            </a>
          ) : (
            <>
              {/* Profile Avatar */}
              <div className="w-8 h-8 rounded-full bg-secondary border border-border flex items-center justify-center overflow-hidden shrink-0">
                {profilePictureUrl ? (
                  <img src={profilePictureUrl} alt={username} className="w-full h-full object-cover" />
                ) : (
                  <span className="text-xs font-bold text-foreground">{username.charAt(0).toUpperCase()}</span>
                )}
              </div>

              {/* Logout (Desktop only — on mobile it is inside the hamburger drawer) */}
              <button
                onClick={onLogout}
                className="w-9 h-9 rounded-full hidden sm:flex items-center justify-center text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors cursor-pointer"
                title="Logout"
              >
                <LogOut className="w-[18px] h-[18px]" />
              </button>
            </>
          )}

          {/* Mobile Hamburger (if connected) */}
          {isConnected && (
            <button
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              className="w-9 h-9 rounded-full flex md:hidden items-center justify-center text-muted-foreground hover:text-foreground hover:bg-accent transition-colors cursor-pointer ml-1"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          )}
        </div>
      </nav>

      {/* Mobile Dropdown Menu */}
      {mobileMenuOpen && (
        <div className="md:hidden fixed inset-x-0 top-14 z-40 bg-card border-b border-border shadow-lg animate-in fade-in slide-in-from-top-2 duration-200">
          <div className="flex flex-col p-2 gap-0.5">
            {visibleItems.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileMenuOpen(false)}
                className={cn(
                  "flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium transition-colors",
                  isActive(item)
                    ? "text-brand bg-brand/10"
                    : "text-muted-foreground hover:text-foreground hover:bg-secondary/50"
                )}
              >
                {item.icon}
                {item.label}
                {item.badge && <span className="rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-bold leading-none text-primary-foreground">{item.badge}</span>}
              </Link>
            ))}
            <Link
              href="/dashboard/help"
              onClick={() => setMobileMenuOpen(false)}
              className={cn(
                "flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium transition-colors",
                pathname.startsWith("/dashboard/help")
                  ? "text-brand bg-brand/10"
                  : "text-muted-foreground hover:text-foreground hover:bg-secondary/50"
              )}
            >
              <Compass className="w-4 h-4" />
              Help
            </Link>
            {/* Mobile Drawer Logout */}
            <button
              onClick={() => {
                setMobileMenuOpen(false)
                onLogout?.()
              }}
              className="flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium text-destructive hover:bg-destructive/10 transition-colors w-full text-left"
            >
              <LogOut className="w-4 h-4" />
              Logout ({username})
            </button>
          </div>
        </div>
      )}
    </>
  )
}
