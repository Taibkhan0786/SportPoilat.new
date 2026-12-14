/**
 * Multi-platform publishing — the "Approve & Publish to ALL" path.
 *
 * When a video is approved (PATCH /api/v1/videos/[id] status=APPROVED), this
 * publishes the finished MP4 to every connected social account in one go:
 *   - Facebook Page  (publishFacebookPost — real Graph API video upload)
 *   - Instagram      (publishInstagramReel — real 2-step media container flow)
 *   - LinkedIn       (publishLinkedInPost — real Posts API)
 *   - YouTube        (PublishingJob platform="youtube" — picked up by the worker,
 *                     which does the resumable YouTube Data API upload)
 *
 * WhatsApp is intentionally NOT a publish target here: the WhatsApp Cloud API
 * is 1:1/business messaging, not a broadcast channel. Use /api/v1/whatsapp to
 * send individual messages.
 *
 * Each platform is tried independently — one failing does not stop the others.
 * The video is marked PUBLISHED if at least one platform succeeds (or a
 * PublishingJob is queued for YouTube); the user gets a notification with the
 * per-platform breakdown.
 */
import { db } from "@/lib/db";
import { notify } from "@/lib/notify";
import { publishFacebookPost } from "@/lib/facebook";
import { publishInstagramReel } from "@/lib/instagram";
import { publishLinkedInPost } from "@/lib/linkedin";

export type PlatformPublishResult = {
  platform: "facebook" | "instagram" | "linkedin" | "youtube";
  status: "published" | "mock_published" | "queued" | "not_connected" | "failed" | "skipped";
  externalId?: string;
  externalUrl?: string;
  error?: string;
};

export type PublishAllResult = {
  videoId: string;
  title: string;
  anySuccess: boolean;
  results: PlatformPublishResult[];
};

function buildMessage(video: { title: string; description: string | null; hashtags: string | null }): string {
  const parts = [video.title];
  if (video.description) parts.push(video.description);
  if (video.hashtags) parts.push(video.hashtags);
  return parts.join("\n\n").slice(0, 4000);
}

export async function publishVideoToAllPlatforms(
  userId: string,
  videoId: string,
): Promise<PublishAllResult> {
  const video = await db.video.findUnique({
    where: { id: videoId },
    select: {
      id: true,
      title: true,
      description: true,
      hashtags: true,
      videoUrl: true,
      channelId: true,
    },
  });
  if (!video) throw new Error("Video not found");

  const results: PlatformPublishResult[] = [];
  const message = buildMessage(video);

  // Gate: need a rendered video to publish (YouTube is uploaded from videoUrl;
  // FB/IG/LinkedIn post the videoUrl as a public link the platform can fetch).
  if (!video.videoUrl) {
    const r: PlatformPublishResult = {
      platform: "youtube",
      status: "skipped",
      error: "Video has no rendered videoUrl yet — finish rendering first.",
    };
    await notify(
      userId,
      "generation_failed",
      `Cannot publish "${video.title}" yet`,
      "The video has no rendered file. Wait for the render job to finish, then approve again.",
      { videoId },
      `videos:${videoId}`,
    );
    return { videoId, title: video.title, anySuccess: false, results: [r] };
  }

  // ── Run FB / IG / LinkedIn in parallel (each checks its own connected account) ──
  const [fb, ig, li] = await Promise.all([
    publishFacebookPost({ userId, videoUrl: video.videoUrl, message }).catch(
      (e): PlatformPublishResult => ({
        platform: "facebook",
        status: "failed",
        error: e instanceof Error ? e.message.slice(0, 200) : "facebook error",
      }),
    ),
    publishInstagramReel({ userId, videoUrl: video.videoUrl, caption: message }).catch(
      (e): PlatformPublishResult => ({
        platform: "instagram",
        status: "failed",
        error: e instanceof Error ? e.message.slice(0, 200) : "instagram error",
      }),
    ),
    publishLinkedInPost({ userId, text: message, mediaUrl: video.videoUrl }).catch(
      (e): PlatformPublishResult => ({
        platform: "linkedin",
        status: "failed",
        error: e instanceof Error ? e.message.slice(0, 200) : "linkedin error",
      }),
    ),
  ]);

  // Normalize the three platform-specific result shapes into PlatformPublishResult.
  results.push({
    platform: "facebook",
    status: (fb as PlatformPublishResult).status ?? "failed",
    externalId: (fb as { externalId?: string }).externalId,
    externalUrl: (fb as { externalUrl?: string }).externalUrl,
    error: (fb as PlatformPublishResult).error,
  });
  results.push({
    platform: "instagram",
    status: (ig as PlatformPublishResult).status ?? "failed",
    externalId: (ig as { externalId?: string }).externalId,
    externalUrl: (ig as { externalUrl?: string }).externalUrl,
    error: (ig as PlatformPublishResult).error,
  });
  results.push({
    platform: "linkedin",
    status: (li as PlatformPublishResult).status ?? "failed",
    externalId: (li as { externalId?: string }).externalId,
    externalUrl: (li as { externalUrl?: string }).externalUrl,
    error: (li as PlatformPublishResult).error,
  });

  // ── YouTube: queue a PublishingJob the worker will upload (needs a channel) ──
  if (video.channelId) {
    try {
      const key = `${video.id}:${video.channelId}:youtube`;
      const existing = await db.publishingJob.findUnique({ where: { idempotencyKey: key } });
      if (existing) {
        results.push({
          platform: "youtube",
          status: existing.uploadStatus === "DONE" ? "published" : "queued",
          externalId: existing.youtubeVideoId ?? undefined,
          externalUrl: existing.youtubeUrl ?? undefined,
        });
      } else {
        await db.publishingJob.create({
          data: {
            videoId: video.id,
            channelId: video.channelId,
            platform: "youtube",
            uploadStatus: "PENDING",
            idempotencyKey: key,
          },
        });
        results.push({ platform: "youtube", status: "queued" });
      }
    } catch (e) {
      results.push({
        platform: "youtube",
        status: "failed",
        error: e instanceof Error ? e.message.slice(0, 200) : "youtube job error",
      });
    }
  } else {
    results.push({
      platform: "youtube",
      status: "not_connected",
      error: "No YouTube channel assigned — connect one + assign it to the video.",
    });
  }

  const anySuccess = results.some(
    (r) => r.status === "published" || r.status === "mock_published" || r.status === "queued",
  );

  // Mark the video PUBLISHED if at least one platform accepted it.
  if (anySuccess) {
    await db.video.update({
      where: { id: video.id },
      data: { status: "PUBLISHED", publishedAt: new Date(), statusMessage: "Published to connected platforms" },
    });
  }

  // Human-readable summary notification.
  const lines = results.map((r) => {
    const label = r.platform[0].toUpperCase() + r.platform.slice(1);
    if (r.status === "published" || r.status === "mock_published" || r.status === "queued") {
      return `• ${label}: ${r.status === "queued" ? "queued for upload" : "published"}${r.externalUrl ? ` — ${r.externalUrl}` : ""}`;
    }
    return `• ${label}: ${r.status}${r.error ? ` — ${r.error}` : ""}`;
  });
  await notify(
    userId,
    anySuccess ? "info" : "generation_failed",
    anySuccess ? `Published "${video.title}"` : `Publish failed: ${video.title}`,
    lines.join("\n"),
    { videoId, results },
    `videos:${videoId}`,
  );

  return { videoId, title: video.title, anySuccess, results };
}
