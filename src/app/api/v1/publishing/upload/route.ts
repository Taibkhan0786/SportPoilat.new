import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { requireUser, HttpError } from "@/lib/auth";
import { handler, ok, parseBody } from "@/lib/api";
import { audit } from "@/lib/notify";
import { processPublishingJob } from "@/lib/pipeline/jobs";
import { z } from "zod";

const schema = z.object({
  videoId: z.string().min(5),
  scheduledAt: z.string().datetime().optional(),
  platform: z.enum(["youtube", "instagram", "both"]).default("youtube"),
});

/**
 * Ensure the user has a YouTube channel row to publish to. In sandbox mode
 * (no real OAuth connected) we create/reuse a "Sandbox channel" so publishing
 * can proceed end-to-end — the processPublishingJob adapter simulates the
 * upload regardless of channel mode.
 */
async function ensureSandboxChannel(userId: string): Promise<string> {
  const existing = await db.youTubeChannel.findFirst({ where: { userId } });
  if (existing) return existing.id;
  const ch = await db.youTubeChannel.create({
    data: {
      userId,
      channelTitle: "Sandbox Channel",
      channelId: `sandbox_${userId.slice(-8)}`,
      mode: "handle", // read-only handle mode (no OAuth needed for sandbox)
      handle: "sandboxchannel",
    },
  });
  return ch.id;
}

/**
 * POST /api/v1/publishing/upload
 * Queue a video for publishing to YouTube, Instagram, or both. Accepts an
 * optional ISO `scheduledAt` for scheduled publishing.
 *
 * `platform` (default "youtube"):
 *   - "youtube"   → publish to YouTube only (sandbox adapter: simulates upload)
 *   - "instagram" → publish an IG Reel via the Meta Content Publishing API
 *                   (sandbox adapter: simulates publish with a mock media id)
 *   - "both"      → publish to YouTube and Instagram in sequence
 *
 * Flow:
 *   1. video must have a rendered videoUrl
 *   2. ensure the user has a channel (create a sandbox channel if none) when
 *      publishing to YouTube
 *   3. mark the video APPROVED (now) or SCHEDULED (later)
 *   4. create a PublishingJob (idempotency-keyed per video + platform)
 *   5. run processPublishingJob inline so the publish finishes within this
 *      request — the user sees the result immediately
 */
export const POST = handler(async (req: NextRequest) => {
  const user = await requireUser(req);
  const body = await parseBody(req, schema);

  const video = await db.video.findUnique({ where: { id: body.videoId } });
  if (!video || video.userId !== user.id) throw new HttpError(404, "Video not found");
  if (!video.videoUrl) throw new HttpError(400, "Render the video first");

  // Only ensure a YouTube channel when we actually need to publish to YT.
  const publishToYoutube = body.platform === "youtube" || body.platform === "both";
  let channelId: string | null = video.channelId ?? null;
  if (!channelId && publishToYoutube) {
    channelId = await ensureSandboxChannel(user.id);
    await db.video.update({ where: { id: video.id }, data: { channelId } });
  }

  const scheduled = body.scheduledAt ? new Date(body.scheduledAt) : null;
  const due = scheduled && scheduled.getTime() > Date.now() + 60_000; // >1min in future = scheduled

  const statusMessage =
    body.platform === "instagram"
      ? "Publishing to Instagram"
      : body.platform === "both"
        ? "Publishing to YouTube + Instagram"
        : "Publishing to YouTube";

  // mark video APPROVED (publish now) or SCHEDULED (publish later)
  await db.video.update({
    where: { id: video.id },
    data: {
      status: due ? "SCHEDULED" : "APPROVED",
      scheduledAt: scheduled,
      statusMessage: due ? `Scheduled for ${scheduled.toISOString()}` : statusMessage,
    },
  });

  // idempotency key so the same video can't be double-published at the same
  // time (per platform so re-publishing to a different platform is allowed)
  const key = `${video.id}:${body.platform}:${scheduled?.getTime() ?? "now"}`;
  const job = await db.publishingJob.create({
    data: {
      videoId: video.id,
      channelId: channelId ?? undefined,
      platform: body.platform,
      uploadStatus: "PENDING",
      scheduledAt: scheduled,
      idempotencyKey: key,
    },
  });
  await audit(user, "video.publish", "video", video.id, { platform: body.platform });

  // If due in the future, leave it queued — the worker picks it up at the
  // scheduled time. Otherwise run the publish inline so the caller gets the
  // final result in this response.
  if (!due) {
    await processPublishingJob(job.id).catch((e) => console.error("[publish]", e));
  }

  const updated = await db.publishingJob.findUnique({ where: { id: job.id } });
  const updatedVideo = await db.video.findUnique({ where: { id: video.id } });
  return ok({
    jobId: job.id,
    platform: body.platform,
    status: updated?.uploadStatus ?? "PENDING",
    youtubeUrl: updated?.youtubeUrl ?? null,
    youtubeVideoId: updated?.youtubeVideoId ?? null,
    instagramMediaId: updated?.instagramMediaId ?? null,
    instagramUrl: updated?.instagramUrl ?? null,
    videoStatus: updatedVideo?.status,
    scheduledAt: scheduled,
  }, due ? 202 : 200);
});
