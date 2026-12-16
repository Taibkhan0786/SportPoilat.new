import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { requireUser, HttpError } from "@/lib/auth";
import { handler, ok } from "@/lib/api";
import { chatJson } from "@/lib/ai/llm";
import { getGeminiTunables } from "@/lib/ai/config";
import { researchTopic } from "@/lib/ai/search";
import { chargeCredits, logUsage } from "@/lib/usage";
import { audit } from "@/lib/notify";

type Idea = {
  topic: string;
  hook: string;
  angle: string;
  duration: number;
  score: number;
  rationale?: string;
};

/**
 * POST /api/v1/channels/[id]/analyze-and-suggest
 *
 * Analyzes a connected channel's recent uploads + stats and generates content
 * ideas that MATCH the channel's proven style (so the user can keep growing
 * the same audience instead of starting a random topic from scratch).
 *
 * Works for:
 *  - YouTube channels (uses ytVideos + stats from the dashboard sync)
 *  - Instagram accounts (uses recent posts if connected)
 *  - Sandbox channels (uses the channel title + description as the "seed")
 *
 * Returns: { ideas, channelSummary, sources }
 *   - ideas: 5-8 tailored content ideas with hooks + angles
 *   - channelSummary: a short profile the LLM derived (niche, tone, audience)
 *   - sources: web research backing the trend suggestions
 */
export const POST = handler(async (req: NextRequest, ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;

  const channel = await db.youTubeChannel.findUnique({
    where: { id },
    include: {
      ytVideos: { orderBy: { publishedAt: "desc" }, take: 20 },
    },
  });
  if (!channel || channel.userId !== user.id) throw new HttpError(404, "Channel not found");

  // gather the channel's recent content as the analysis seed
  const recentVideoTitles = channel.ytVideos.map((v) => ({
    title: v.title,
    views: v.views,
    likes: v.likes,
    comments: v.comments,
  }));
  const topVideos = [...recentVideoTitles].sort((a, b) => b.views - a.views).slice(0, 8);

  // also pull the user's connected Instagram accounts (separate from YouTube)
  // so the LLM knows the cross-platform footprint
  const igAccounts = await db.instagramAccount.findMany({
    where: { userId: user.id, status: "CONNECTED" },
    select: { username: true, name: true, followers: true, mediaCount: true },
    take: 3,
  }).catch(() => []);

  await chargeCredits(user.id, "script", `Channel analysis — ${channel.channelTitle}`);

  // build the channel profile the LLM will reason about
  const channelProfile = {
    title: channel.channelTitle,
    description: channel.description?.slice(0, 800),
    subscribers: channel.subscribers,
    totalViews: channel.viewCount,
    videoCount: channel.videoCount,
    country: channel.country,
    recentTopVideos: topVideos,
    recentVideoTitles: recentVideoTitles.map((v) => v.title).slice(0, 12),
    instagramConnected: igAccounts.length > 0,
    instagramAccounts: igAccounts.map((a) => ({ username: a.username, name: a.name, followers: a.followers, posts: a.mediaCount })),
  };

  // optional web research on the channel's niche to ground the suggestions
  const nicheSeed = channel.description?.slice(0, 120) || channel.channelTitle;
  const r = await researchTopic(`${nicheSeed} content trends 2026`).catch(() => ({ notes: "", sources: [] as { title: string; url: string }[] }));
  const researchBlock = r.notes ? `\nUse this verified trend research as grounding:\n${r.notes}` : "";

  const tunables = await getGeminiTunables();

  const result = await chatJson<{ ideas: Idea[]; channelSummary: { niche: string; tone: string; audience: string; contentStyle: string } }>(
    [
      {
        role: "assistant",
        content:
          "You are a senior content strategist. You analyze a creator's existing channel and propose NEW video ideas that match their proven style so they keep growing the same audience — never off-topic ideas. " +
          "Respond ONLY with valid JSON.",
      },
      {
        role: "user",
        content: `Analyze this channel and suggest 6 content ideas that fit its proven style.

CHANNEL PROFILE:
${JSON.stringify(channelProfile, null, 2)}
${researchBlock}

Your task:
1. Derive a short channelSummary: what niche, tone, audience and content style this channel has (based on titles + stats — top videos by views show what works).
2. Propose 6 NEW video ideas that match this channel's style. Each idea should:
   - Fit the channel's niche + tone (don't suggest a cooking idea for a tech channel)
   - Have a scroll-stopping hook (first 3 seconds)
   - Have a unique angle (not a copy of an existing video)
   - Be 30-60s (Shorts/Reels length)
   - Have a score 0-100 (how well it fits the channel's proven winners)
   - Include a one-line rationale explaining WHY it fits

Respond with JSON only:
{
  "channelSummary": { "niche": "string", "tone": "string", "audience": "string", "contentStyle": "string" },
  "ideas": [
    { "topic": "string", "hook": "string", "angle": "string", "duration": 45, "score": 88, "rationale": "string" }
  ]
}`,
      },
    ],
    { retries: 2, temperature: Math.min(tunables.temperature, 0.8), minTokens: 4096 }
  );

  const ideas = (result.ideas || [])
    .map((i) => ({
      topic: String(i.topic || "").trim().slice(0, 200),
      hook: String(i.hook || "").trim().slice(0, 300),
      angle: String(i.angle || "").trim().slice(0, 300),
      duration: Math.min(60, Math.max(15, Number(i.duration) || 45)),
      score: Math.min(100, Math.max(0, Number(i.score) || 70)),
      rationale: String(i.rationale || "").trim().slice(0, 300),
    }))
    .filter((i) => i.topic);

  await logUsage(user.id, "llm", "channel-analysis", { channelCount: 1, ideas: ideas.length });
  await audit(user, "channel.analyze", "youtubeChannel", channel.id, { ideas: ideas.length });

  return ok({
    channelSummary: result.channelSummary,
    ideas,
    sources: r.sources,
    analyzedFrom: {
      channelId: channel.id,
      channelTitle: channel.channelTitle,
      videosAnalyzed: recentVideoTitles.length,
      instagramConnected: igAccounts.length > 0,
    },
  });
});
