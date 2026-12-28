import type React from "react"
import type { Metadata } from "next"
import { Geist, Geist_Mono, Outfit } from "next/font/google"
import { Analytics } from "@vercel/analytics/next"
import "./globals.css"
import { Toaster } from "@/components/ui/sonner"
import { ThemeProvider } from "@/components/theme-provider"
import { getSiteUrl, BRAND_NAME } from "@/lib/site"

const geistSans = Geist({ subsets: ["latin"], variable: "--font-geist-sans", display: "swap" })
const geistMono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono", display: "swap" })
const outfit = Outfit({ subsets: ["latin"], variable: "--font-outfit", display: "swap" })

export const metadata: Metadata = {
  metadataBase: new URL(getSiteUrl()),
  title: {
    default: `${BRAND_NAME}: AI sales system for Instagram`,
    template: `%s | ${BRAND_NAME}`,
  },
  description:
    `${BRAND_NAME} is the AI sales system for businesses that sell on Instagram. It answers every comment and DM, collects leads and sends booking or payment links, through the official Instagram API.`,
  keywords: [
    "Instagram automation",
    "Instagram auto reply",
    "Instagram DM automation",
    "auto reply Instagram comments",
    "Instagram bot",
    "Instagram growth tool",
    "Instagram marketing automation",
    "Instagram keyword trigger",
    "auto DM Instagram",
    "Instagram business automation",
    "social media automation",    
    "instagram comment auto reply",
    "instagram auto comment reply",
    "instagram auto message",
    "instagram automation tool free",
    "instagram automation India",
    "instagram auto reply bot",
    "instagram dm bot",
    "instagram auto dm sender",
    "instagram follower growth tool",
    "instagram autopilot",
  ],
  authors: [{ name: BRAND_NAME }],
  creator: BRAND_NAME,
  publisher: BRAND_NAME,
  // No root-level canonical: each page sets its own, otherwise every page would claim the homepage as canonical.
  openGraph: {
    type: "website",
    locale: "en_US",
    url: getSiteUrl(),
    siteName: BRAND_NAME,
    title: `${BRAND_NAME}: Every comment, a customer`,
    description:
      "The AI sales system for businesses that sell on Instagram. Celra answers every comment and DM, collects the lead and sends the booking or payment link.",
  },
  twitter: {
    card: "summary_large_image",
    title: `${BRAND_NAME}: Every comment, a customer`,
    description:
      "The AI sales system for businesses that sell on Instagram.",
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-video-preview": -1,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
  other: {
    "application-name": BRAND_NAME,
    "msapplication-TileColor": "#0B5C6E",
    "theme-color": "#0B5C6E",
  },
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "any" },
      { url: "/icon.svg", type: "image/svg+xml" },
    ],
    apple: "/apple-icon.png",
  },
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className={`${geistSans.variable} ${geistMono.variable} ${outfit.variable} font-sans antialiased`}>
        <ThemeProvider
          attribute="class"
          defaultTheme="light"
          enableSystem={false}
          disableTransitionOnChange
        >
          {children}
          <Analytics />
          <Toaster />
        </ThemeProvider>
      </body>
    </html>
  )
}

