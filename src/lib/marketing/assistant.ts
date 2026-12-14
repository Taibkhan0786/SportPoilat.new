import { chat, chatJson, type LlmMessage } from "@/lib/ai/llm";

/**
 * Marketing assistant brain — two jobs:
 *   1. draftReply()        — auto-reply to an inbound social query (DM/comment).
 *   2. generateCampaignPosts() — turn ONE marketing brief into platform-tailored
 *      captions for youtube / instagram / facebook / linkedin / whatsapp.
 *
 * Uses the shared LLM chain (z-ai → Gemini fallback) from @/lib/ai/llm.
 */

/** Draft a short, warm, on-brand reply to an inbound social message. */
export async function draftReply(opts: {
  message: string;
  senderName?: string;
  context?: string;
}): Promise<string> {
  const ctx = opts.context ? `\nBrand/context: ${opts.context.slice(0, 400)}` : "";
  const messages: LlmMessage[] = [
    {
      role: "user",
      content: `You are a friendly, on-brand social-media support assistant.${ctx}\n\nSender: ${opts.senderName ?? "a follower"}\nMessage: "${opts.message.slice(0, 500)}"\n\nWrite a short, warm, helpful public reply (2-3 sentences, max 280 characters). No hashtags, no links unless explicitly asked. Be concise.`,
    },
  ];
  try {
    const reply = await chat(messages, { temperature: 0.6 });
    return reply.trim().slice(0, 600);
  } catch {
    return "Thanks for reaching out! We'll get back to you shortly. 🙏";
  }
}

export type PlatformPost = { platform: string; caption: string; hashtags: string };

const PLATFORM_BRIEF: Record<string, { max: number; style: string }> = {
  youtube: { max: 4800, style: "YouTube description — detailed and SEO-rich, lead with a strong hook" },
  instagram: { max: 2100, style: "Instagram caption — hook on the first line, light emojis, hashtags grouped at the end" },
  facebook: { max: 4500, style: "Facebook post — conversational and story-driven, invite comments" },
  linkedin: { max: 2800, style: "LinkedIn post — professional and insight-driven, no emojis" },
  whatsapp: { max: 900, style: "WhatsApp broadcast — short, direct, friendly, one clear CTA" },
};

/** Generate a platform-tailored caption + hashtags per platform from a single brief. */
export async function generateCampaignPosts(opts: {
  brief: string;
  platforms: string[];
  tone: string;
  language: string;
}): Promise<PlatformPost[]> {
  const out: PlatformPost[] = [];
  await Promise.all(
    opts.platforms.map(async (platform) => {
      const limit = PLATFORM_BRIEF[platform] ?? { max: 2000, style: "social post" };
      const messages: LlmMessage[] = [
        {
          role: "user",
          content: `Write a ${opts.tone} ${limit.style} in ${opts.language} for the marketing brief below. Respond ONLY with JSON: {"caption":"...","hashtags":"tag1,tag2,tag3"}. The caption MUST be under ${limit.max} characters.\n\nBrief: ${opts.brief.slice(0, 800)}`,
        },
      ];
      try {
        const parsed = await chatJson<{ caption?: string; hashtags?: string }>(messages, { temperature: 0.7 });
        out.push({
          platform,
          caption: (parsed.caption ?? opts.brief.slice(0, limit.max)).slice(0, limit.max),
          hashtags: (parsed.hashtags ?? "").slice(0, 400),
        });
      } catch {
        out.push({ platform, caption: opts.brief.slice(0, limit.max), hashtags: "" });
      }
    })
  );
  return out;
}
