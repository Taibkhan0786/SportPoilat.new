import { NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { handler, ok, parseBody } from "@/lib/api";
import { audit } from "@/lib/notify";

/**
 * Homepage content CMS — lets the admin edit the marketing landing page
 * (hero headline/subtitle/CTA, badge text, the reviews/testimonials list,
 * the "free trial" footnote) WITHOUT touching code or redeploying. Stored
 * as a single JSON blob in AppSetting under key "homepage_content".
 */

export const HOMEPAGE_KEY = "homepage_content";

export type Review = {
  id: string;
  name: string;
  role: string;
  avatar?: string; // emoji or initials
  rating: number; // 1-5
  text: string;
};

export type HomepageContent = {
  badge: string;          // hero badge, e.g. "AI marketing assistant · 5 platforms"
  headline: string;       // hero H1
  headlineAccent: string; // the gradient-colored span inside H1
  subtitle: string;       // hero paragraph
  primaryCta: string;     // "Start creating free"
  secondaryCta: string;   // "Sign in"
  trialNote: string;      // "Free trial: 3 Shorts · No credit card required"
  reviewsHeading: string; // "Loved by creators"
  reviewsSubheading: string;
  reviews: Review[];
};

/** Defaults — match the hard-coded copy in Landing.tsx so the page is unchanged
 *  until the admin actually edits something. */
export const DEFAULT_HOMEPAGE_CONTENT: HomepageContent = {
  badge: "AI marketing assistant · 5 platforms",
  headline: "One brief to every",
  headlineAccent: "social platform",
  subtitle:
    "Your full AI marketing assistant — research ideas, write scripts, generate cinematic voiceovers & visuals, render vertical videos with character motion, then publish & auto-engage across YouTube, Instagram, Facebook, LinkedIn & WhatsApp from one dashboard.",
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

/** Read the homepage content, merging with defaults so missing keys never
 *  break the page. Public — no auth. Short cache (60s) so edits show fast. */
export async function getHomepageContent(): Promise<HomepageContent> {
  const row = await db.appSetting.findUnique({ where: { key: HOMEPAGE_KEY } }).catch(() => null);
  if (!row) return DEFAULT_HOMEPAGE_CONTENT;
  try {
    const parsed = JSON.parse(row.value) as Partial<HomepageContent>;
    return { ...DEFAULT_HOMEPAGE_CONTENT, ...parsed };
  } catch {
    return DEFAULT_HOMEPAGE_CONTENT;
  }
}

const reviewSchema = z.object({
  id: z.string(),
  name: z.string().min(1).max(80),
  role: z.string().min(1).max(120),
  avatar: z.string().max(20).optional(),
  rating: z.number().int().min(1).max(5),
  text: z.string().min(1).max(400),
});

const contentSchema = z.object({
  badge: z.string().max(120),
  headline: z.string().max(120),
  headlineAccent: z.string().max(80),
  subtitle: z.string().max(600),
  primaryCta: z.string().max(40),
  secondaryCta: z.string().max(40),
  trialNote: z.string().max(120),
  reviewsHeading: z.string().max(120),
  reviewsSubheading: z.string().max(200),
  reviews: z.array(reviewSchema).max(24),
});

/** GET /api/v1/admin/content — current homepage content (admin only). */
export const GET = handler(async (req: NextRequest) => {
  await requireAdmin(req);
  const content = await getHomepageContent();
  return ok({ content, defaults: DEFAULT_HOMEPAGE_CONTENT });
});

/** PUT /api/v1/admin/content — save homepage content (admin only). */
export const PUT = handler(async (req: NextRequest) => {
  const admin = await requireAdmin(req);
  const body = await parseBody(req, contentSchema);
  await db.appSetting.upsert({
    where: { key: HOMEPAGE_KEY },
    create: { key: HOMEPAGE_KEY, value: JSON.stringify(body) },
    update: { value: JSON.stringify(body) },
  });
  await audit(admin, "admin.content.update", "appSetting", HOMEPAGE_KEY, { reviewCount: body.reviews.length });
  return ok({ saved: true });
});

/** POST /api/v1/admin/content/reset — restore defaults (admin only). */
export const POST = handler(async (req: NextRequest) => {
  const admin = await requireAdmin(req);
  await db.appSetting.delete({ where: { key: HOMEPAGE_KEY } }).catch(() => {});
  await audit(admin, "admin.content.reset", "appSetting", HOMEPAGE_KEY, {});
  return ok({ reset: true });
});
