import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { requireUser, HttpError } from "@/lib/auth";
import { handler, ok } from "@/lib/api";
import { audit, notify } from "@/lib/notify";
import { publishCampaign } from "@/lib/marketing/publish";

/**
 * GET  /api/v1/marketing/campaign/[id] — campaign details with per-platform posts.
 * POST /api/v1/marketing/campaign/[id] — publish every PENDING post to its platform.
 */
export const GET = handler(async (req: NextRequest, ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const campaign = await db.marketingCampaign.findUnique({
    where: { id },
    include: {
      posts: true,
      video: { select: { id: true, title: true, videoUrl: true } },
    },
  });
  if (!campaign || campaign.userId !== user.id) throw new HttpError(404, "Campaign not found");
  return ok({ campaign });
});

export const POST = handler(async (req: NextRequest, ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const campaign = await db.marketingCampaign.findUnique({ where: { id } });
  if (!campaign || campaign.userId !== user.id) throw new HttpError(404, "Campaign not found");

  const { published, failed } = await publishCampaign(id);
  await audit(user, "marketing.publish", "marketingCampaign", id, { published, failed });
  await notify(
    user.id,
    "info",
    `Campaign published: ${campaign.title}`,
    `${published} platform(s) published, ${failed} failed.`,
    undefined,
    `marketing:${id}`
  );
  return ok({ published, failed });
});
