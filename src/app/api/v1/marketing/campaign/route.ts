import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { requireUser, HttpError } from "@/lib/auth";
import { handler, ok, parseBody } from "@/lib/api";
import { z } from "zod";
import { audit } from "@/lib/notify";
import { generateCampaignPosts } from "@/lib/marketing/assistant";

const createSchema = z.object({
  title: z.string().min(3).max(200),
  brief: z.string().min(5).max(2000),
  platforms: z.array(z.enum(["youtube", "instagram", "facebook", "linkedin", "whatsapp"])).min(1),
  audience: z.string().optional(),
  tone: z.string().default("educational"),
  language: z.string().default("English"),
  videoId: z.string().optional(),
  scheduleAt: z.string().datetime().optional(),
});

/**
 * GET  /api/v1/marketing/campaign — list the tenant's campaigns.
 * POST /api/v1/marketing/campaign — create a campaign from ONE brief. Generates a
 *      platform-tailored caption + hashtags per selected platform (LLM), stores
 *      CampaignPost rows, leaves them PENDING for review/publish.
 */
export const GET = handler(async (req: NextRequest) => {
  const user = await requireUser(req);
  const campaigns = await db.marketingCampaign.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: "desc" },
    take: 100,
    include: {
      posts: true,
      video: { select: { id: true, title: true, videoUrl: true } },
    },
  });
  return ok({ campaigns });
});

export const POST = handler(async (req: NextRequest) => {
  const user = await requireUser(req);
  const body = await parseBody(req, createSchema);

  const campaign = await db.marketingCampaign.create({
    data: {
      userId: user.id,
      title: body.title,
      brief: body.brief,
      platforms: JSON.stringify(body.platforms),
      audience: body.audience ?? null,
      tone: body.tone,
      language: body.language,
      videoId: body.videoId ?? null,
      status: "GENERATING",
      scheduleAt: body.scheduleAt ? new Date(body.scheduleAt) : null,
    },
  });

  try {
    const posts = await generateCampaignPosts({
      brief: body.brief,
      platforms: body.platforms,
      tone: body.tone,
      language: body.language,
    });
    for (const p of posts) {
      await db.campaignPost.create({
        data: {
          campaignId: campaign.id,
          platform: p.platform,
          caption: p.caption,
          hashtags: p.hashtags,
          status: "PENDING",
        },
      });
    }
    await db.marketingCampaign.update({ where: { id: campaign.id }, data: { status: "READY" } });
  } catch (e) {
    await db.marketingCampaign.update({ where: { id: campaign.id }, data: { status: "FAILED" } });
    throw new HttpError(502, `Campaign generation failed: ${e instanceof Error ? e.message.slice(0, 140) : e}`);
  }

  await audit(user, "marketing.create", "marketingCampaign", campaign.id, { platforms: body.platforms });
  return ok({ campaign: { id: campaign.id, status: "READY" } }, 201);
});
