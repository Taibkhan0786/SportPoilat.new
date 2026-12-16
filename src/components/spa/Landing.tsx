"use client";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { useApp } from "./store";
import { PLAN_FALLBACK } from "./landing-data";
import { Rocket, Sparkles, Mic, ImageIcon, CalendarClock, BarChart3, ShieldCheck, Check, Zap, Youtube, Layers, Megaphone, MessageSquare, Share2, MessageCircle, Bot, Clapperboard, Star, Quote } from "lucide-react";
import Image from "next/image";
import { useState, useEffect } from "react";
import { api } from "./api";

type Review = { id: string; name: string; role: string; avatar?: string; rating: number; text: string };
type HomepageContent = {
  badge: string; headline: string; headlineAccent: string; subtitle: string;
  primaryCta: string; secondaryCta: string; trialNote: string;
  reviewsHeading: string; reviewsSubheading: string; reviews: Review[];
};
// Inline defaults so the page renders instantly before the API responds (the
// fetch is just a freshness check; if it fails the page still shows full copy).
const DEFAULT_CONTENT: HomepageContent = {
  badge: "AI marketing assistant · 5 platforms",
  headline: "One brief to every",
  headlineAccent: "social platform",
  subtitle: "Your full AI marketing assistant — research ideas, write scripts, generate cinematic voiceovers & visuals, render vertical videos with character motion, then publish & auto-engage across YouTube, Instagram, Facebook, LinkedIn & WhatsApp from one dashboard.",
  primaryCta: "Start creating free",
  secondaryCta: "Sign in",
  trialNote: "Free trial: 3 Shorts · No credit card required",
  reviewsHeading: "Loved by creators and brands",
  reviewsSubheading: "Real results from marketers using ShortsPilot AI to ship every day.",
  reviews: [
    { id: "r1", name: "Aarav Mehta", role: "YouTube creator · 480K subs", avatar: "🦊", rating: 5, text: "Went from 2 Shorts a week to 2 a day. The scene-accurate visuals finally match the script — my retention jumped 18%." },
    { id: "r2", name: "Sofia Alvarez", role: "Performance marketer", avatar: "🚀", rating: 5, text: "One brief, five platforms, done in a coffee break. The auto-reply inbox alone saves me an hour a day." },
    { id: "r3", name: "Daniel Okafor", role: "Agency owner", avatar: "🎯", rating: 5, text: "We onboarded 9 clients in a month. The credit system + approval queue makes client work predictable." },
    { id: "r4", name: "Priya Nair", role: "DTC brand founder", avatar: "💡", rating: 5, text: "The image-ad flow is gold — drop a product photo, get a narrated cinematic ad. My CTR doubled on Reels." },
    { id: "r5", name: "Liam Carter", role: "Faceless channel", avatar: "🎬", rating: 5, text: "Fully automated. Ideas, scripts, voice, render, publish — all on a schedule. I just approve and it ships." },
    { id: "r6", name: "Mei Tanaka", role: "Solopreneur", avatar: "✨", rating: 4, text: "The Veo cinematic motion is unreal for a SaaS. Wish there were more anime styles, but what's there is great." },
  ],
};

export function Landing() {
  const { setAuthMode } = useApp();
  const [plans, setPlans] = useState(PLAN_FALLBACK);
  const [content, setContent] = useState<HomepageContent>(DEFAULT_CONTENT);

  useEffect(() => {
    api.get<{ plans: typeof PLAN_FALLBACK }>("/api/v1/billing/plans")
      .then((d) => setPlans(d.plans))
      .catch(() => {});
    // load admin-editable homepage copy + reviews (non-blocking; defaults shown meanwhile)
    api.get<HomepageContent>("/api/v1/content")
      .then(setContent)
      .catch(() => {});
  }, []);

  return (
    <div className="flex min-h-screen flex-col bg-background">
      {/* Nav */}
      <header className="sticky top-0 z-40 border-b border-border/60 bg-background/80 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-rose-500 to-violet-600">
              <Rocket className="h-4 w-4 text-white" />
            </div>
            <span className="text-lg font-bold tracking-tight">ShortsPilot<span className="text-primary"> AI</span></span>
          </div>
          <nav className="hidden items-center gap-6 text-sm text-muted-foreground md:flex" aria-label="Main">
            <a href="#features" className="transition-colors hover:text-foreground">Features</a>
            <a href="#platforms" className="transition-colors hover:text-foreground">Platforms</a>
            <a href="#how" className="transition-colors hover:text-foreground">How it works</a>
            <a href="#reviews" className="transition-colors hover:text-foreground">Reviews</a>
            <a href="#pricing" className="transition-colors hover:text-foreground">Pricing</a>
          </nav>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={() => setAuthMode("login")}>Sign in</Button>
            <Button size="sm" onClick={() => setAuthMode("register")}>Start free</Button>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* Hero */}
        <section className="relative overflow-hidden">
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_50%_at_50%_0%,rgba(244,63,94,0.13),transparent),radial-gradient(40%_40%_at_80%_20%,rgba(139,92,246,0.12),transparent)]" />
          <div className="mx-auto grid max-w-6xl gap-10 px-4 py-16 sm:px-6 sm:py-24 lg:grid-cols-2 lg:items-center">
            <div>
              <Badge variant="outline" className="mb-5 gap-1.5 border-primary/40 bg-primary/10 text-primary">
                <Sparkles className="h-3 w-3" /> {content.badge}
              </Badge>
              <h1 className="text-4xl font-extrabold leading-tight tracking-tight sm:text-5xl">
                {content.headline}{" "}
                <span className="bg-gradient-to-r from-rose-500 to-violet-500 bg-clip-text text-transparent">{content.headlineAccent}</span>{" "}
                — on autopilot.
              </h1>
              <p className="mt-5 max-w-xl text-base text-muted-foreground sm:text-lg">
                {content.subtitle}
              </p>
              <div className="mt-8 flex flex-wrap items-center gap-3">
                <Button size="lg" className="gap-2" onClick={() => setAuthMode("register")}>
                  <Zap className="h-4 w-4" /> {content.primaryCta}
                </Button>
                <Button size="lg" variant="outline" onClick={() => setAuthMode("login")}>
                  {content.secondaryCta}
                </Button>
              </div>
              <p className="mt-4 text-xs text-muted-foreground">{content.trialNote}</p>
            </div>
            <div className="relative">
              <div className="overflow-hidden rounded-2xl border border-border/60 shadow-2xl shadow-rose-500/5">
                <Image
                  src="/hero.png"
                  alt="ShortsPilot AI dashboard preview"
                  width={1344}
                  height={768}
                  className="h-auto w-full"
                  priority
                />
              </div>
            </div>
          </div>
        </section>

        {/* Features */}
        <section id="features" className="border-t border-border/60 py-16 sm:py-20">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="mx-auto mb-12 max-w-2xl text-center">
              <h2 className="text-2xl font-bold sm:text-3xl">A full marketing assistant, not just a video tool</h2>
              <p className="mt-3 text-muted-foreground">From one brief to every platform — create, publish and reply on autopilot.</p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {[
                { icon: Megaphone, title: "Marketing assistant", desc: "One brief → AI writes platform-tailored captions for YouTube, Instagram, Facebook, LinkedIn & WhatsApp, then publishes them in a single click." },
                { icon: Sparkles, title: "AI idea engine", desc: "Trend-aware content ideas with hooks and angles, grounded in live web research with source tracking." },
                { icon: Layers, title: "Scene-matched scripts", desc: "Scene-level scripts with narration, visual prompts, captions and CTAs — and visuals that follow the script, not drift from it." },
                { icon: Mic, title: "AI voiceovers", desc: "7+ neural voice personas with speed control. Preview, generate and regenerate per scene." },
                { icon: ImageIcon, title: "Script-accurate visuals", desc: "Vertical AI visuals generated from each scene's narration — cinematic, cartoon, realistic, 2D, 3D or anime." },
                { icon: Clapperboard, title: "Cinematic video + motion", desc: "1080×1920 H.264 with synced audio, captions, eased Ken-Burns motion and optional Veo/CogVideoX character animation." },
                { icon: Share2, title: "5-platform publishing", desc: "Push to YouTube, Instagram, Facebook, LinkedIn & WhatsApp — OAuth or sandbox, with idempotency, retries and scheduling." },
                { icon: MessageSquare, title: "Inbound inbox + AI replies", desc: "DMs and comments from every platform land in one inbox. The AI drafts on-brand replies automatically." },
                { icon: Bot, title: "Automation & workflows", desc: "Approval or fully automatic publishing on your days, times and timezone — plus n8n-style visual workflows." },
                { icon: BarChart3, title: "Analytics & optimizer", desc: "Track views, likes, watch time and growth across channels; get evidence-based AI recommendations." },
                { icon: CalendarClock, title: "Calendar & scheduling", desc: "Plan, schedule and queue content across platforms with a unified content calendar." },
                { icon: ShieldCheck, title: "Secure multi-tenant SaaS", desc: "Isolated tenant data, AES-256-GCM encrypted tokens, audit logs, credit governance and RBAC." },
              ].map((f) => (
                <Card key={f.title} className="border-border/60 bg-card/60 transition-colors hover:border-primary/30">
                  <CardContent className="p-5">
                    <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                      <f.icon className="h-5 w-5" />
                    </div>
                    <h3 className="font-semibold">{f.title}</h3>
                    <p className="mt-1.5 text-sm text-muted-foreground">{f.desc}</p>
                  </CardContent>
                </Card>
              ))}
            </div>
          </div>
        </section>

        {/* Platforms */}
        <section id="platforms" className="border-t border-border/60 py-16 sm:py-20">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="mx-auto mb-12 max-w-2xl text-center">
              <h2 className="text-2xl font-bold sm:text-3xl">One dashboard, every platform</h2>
              <p className="mt-3 text-muted-foreground">Connect once, publish and engage everywhere.</p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
              {[
                { icon: Youtube, name: "YouTube", desc: "OAuth uploads + live channel stats" },
                { icon: MessageCircle, name: "Instagram", desc: "Reels via Content Publishing API" },
                { icon: Share2, name: "Facebook", desc: "Page posts, photos & videos" },
                { icon: MessageSquare, name: "LinkedIn", desc: "Professional feed posts" },
                { icon: MessageCircle, name: "WhatsApp", desc: "Cloud API broadcasts + replies" },
              ].map((p) => (
                <Card key={p.name} className="border-border/60 bg-background">
                  <CardContent className="p-5 text-center">
                    <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                      <p.icon className="h-5 w-5" />
                    </div>
                    <h3 className="font-semibold">{p.name}</h3>
                    <p className="mt-1 text-xs text-muted-foreground">{p.desc}</p>
                  </CardContent>
                </Card>
              ))}
            </div>
          </div>
        </section>

        {/* How it works */}
        <section id="how" className="border-t border-border/60 bg-card/30 py-16 sm:py-20">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="mx-auto mb-12 max-w-2xl text-center">
              <h2 className="text-2xl font-bold sm:text-3xl">From brief to published in minutes</h2>
              <p className="mt-3 text-muted-foreground">The automated journey, step by step.</p>
            </div>
            <ol className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
              {[
                { n: "01", title: "Configure", desc: "Pick your niche, audience, language, voice, visual style and schedule." },
                { n: "02", title: "Generate", desc: "AI researches the topic, writes the script, records the voice and paints every scene." },
                { n: "03", title: "Review", desc: "Preview the rendered Short with captions. Approve, tweak, or regenerate any part." },
                { n: "04", title: "Publish", desc: "Upload instantly or schedule. Automation can run the whole loop for you." },
              ].map((s) => (
                <li key={s.n} className="relative rounded-xl border border-border/60 bg-background p-5">
                  <span className="text-sm font-bold text-primary">{s.n}</span>
                  <h3 className="mt-2 font-semibold">{s.title}</h3>
                  <p className="mt-1 text-sm text-muted-foreground">{s.desc}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* Reviews / testimonials */}
        <section id="reviews" className="border-t border-border/60 bg-card/30 py-16 sm:py-20">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="mx-auto mb-12 max-w-2xl text-center">
              <h2 className="text-2xl font-bold sm:text-3xl">{content.reviewsHeading}</h2>
              <p className="mt-3 text-muted-foreground">{content.reviewsSubheading}</p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {content.reviews.map((r) => (
                <Card key={r.id} className="border-border/60 bg-background">
                  <CardContent className="flex h-full flex-col p-5">
                    <div className="mb-3 flex items-center justify-between">
                      <Quote className="h-6 w-6 text-primary/40" />
                      <div className="flex gap-0.5">
                        {Array.from({ length: 5 }).map((_, i) => (
                          <Star key={i} className={`h-3.5 w-3.5 ${i < r.rating ? "fill-amber-400 text-amber-400" : "text-muted-foreground/30"}`} />
                        ))}
                      </div>
                    </div>
                    <p className="flex-1 text-sm leading-relaxed text-foreground/90">&ldquo;{r.text}&rdquo;</p>
                    <div className="mt-4 flex items-center gap-3 border-t border-border/60 pt-3">
                      <div className="flex h-9 w-9 items-center justify-center rounded-full bg-primary/10 text-lg">{r.avatar || r.name.slice(0, 1)}</div>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">{r.name}</p>
                        <p className="truncate text-xs text-muted-foreground">{r.role}</p>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          </div>
        </section>

        {/* Pricing */}
        <section id="pricing" className="border-t border-border/60 py-16 sm:py-20">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="mx-auto mb-12 max-w-2xl text-center">
              <h2 className="text-2xl font-bold sm:text-3xl">Simple, scalable pricing</h2>
              <p className="mt-3 text-muted-foreground">Start free. Upgrade when your channels grow.</p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {plans.map((p) => (
                <Card key={p.id} className={`flex flex-col border-border/60 ${p.id === "pro" ? "border-primary/60 shadow-lg shadow-primary/10" : ""}`}>
                  <CardContent className="flex flex-1 flex-col p-6">
                    {p.id === "pro" && <Badge className="mb-3 w-fit bg-primary text-primary-foreground">Most popular</Badge>}
                    <h3 className="font-semibold">{p.name}</h3>
                    <div className="mt-2 flex items-baseline gap-1">
                      <span className="text-3xl font-bold">${p.price}</span>
                      <span className="text-sm text-muted-foreground">/month</span>
                    </div>
                    <ul className="mt-5 flex-1 space-y-2.5 text-sm">
                      {(p.features as string[]).map((f) => (
                        <li key={f} className="flex items-start gap-2 text-muted-foreground">
                          <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" /> {f}
                        </li>
                      ))}
                    </ul>
                    <Button className="mt-6 w-full" variant={p.id === "pro" ? "default" : "outline"} onClick={() => setAuthMode("register")}>
                      Get started
                    </Button>
                  </CardContent>
                </Card>
              ))}
            </div>
          </div>
        </section>
      </main>

      {/* Sticky footer (natural push on overflow) */}
      <footer className="mt-auto border-t border-border/60 py-8">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-4 text-sm text-muted-foreground sm:flex-row sm:px-6">
          <div className="flex items-center gap-2">
            <Rocket className="h-4 w-4 text-primary" /> ShortsPilot AI — full marketing assistant
          </div>
          <div className="flex items-center gap-5">
            <span className="inline-flex items-center gap-1.5"><Share2 className="h-3.5 w-3.5" /> YouTube · Instagram · Facebook · LinkedIn · WhatsApp</span>
            <a href="#features" className="hover:text-foreground">Features</a>
            <a href="#pricing" className="hover:text-foreground">Pricing</a>
          </div>
        </div>
      </footer>
    </div>
  );
}
