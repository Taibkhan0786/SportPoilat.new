import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Toaster } from "sonner";
import { ThemeProvider } from "@/components/theme-provider";
import { PWARegister } from "@/components/pwa-register";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "ShortsPilot AI — Full Marketing Assistant",
  description:
    "AI marketing assistant that turns one brief into platform-tailored content across YouTube, Instagram, Facebook, LinkedIn & WhatsApp — research, scripts, cinematic video, publishing and auto-reply on autopilot.",
  keywords: ["AI marketing", "YouTube Shorts", "Instagram", "Facebook", "LinkedIn", "WhatsApp", "AI video", "automation", "ShortsPilot"],
  authors: [{ name: "ShortsPilot AI" }],
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "ShortsPilot AI",
  },
  icons: {
    icon: [{ url: "/logo.svg", type: "image/svg+xml" }, { url: "/icons/favicon-32.png", sizes: "32x32", type: "image/png" }],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180" }],
  },
};

export const viewport: Viewport = {
  themeColor: "#0f0f12",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Warm up connections early so the first font/asset request doesn't
            pay the DNS+TLS round-trip — noticeably faster first paint on
            mobile. Google Fonts (self-hosted via next/font, but the CSS fetch
            still hits gstatic) + the hero image host. */}
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link rel="dns-prefetch" href="https://fonts.gstatic.com" />
      </head>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased bg-background text-foreground`}
      >
        <ThemeProvider attribute="class" defaultTheme="dark" enableSystem disableTransitionOnChange>
          {children}
          <Toaster position="top-right" richColors closeButton />
        </ThemeProvider>
        <PWARegister />
      </body>
    </html>
  );
}
