import { NextRequest } from "next/server";
import { z } from "zod";
import fs from "fs/promises";
import path from "path";
import { db } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { handler, ok, fail } from "@/lib/api";
import { audit } from "@/lib/notify";
import { UPLOAD_ROOT } from "@/lib/storage";

/**
 * POST /api/v1/admin/maintenance — self-heal / reset controls for the admin.
 * Body: { action: "clear_cache" | "reset_stuck_jobs" | "reset_media" | "reset_all_data", confirm?: string }
 *
 * These are the "the site glitched, fix it from the backend" buttons:
 *   clear_cache       — delete generated media files on disk (images/audio/videos/thumbs/tmp)
 *                       so stale/corrupt assets are regenerated on next render. DB rows stay.
 *   reset_stuck_jobs  — force-fail every QUEUED/RUNNING render + UPLOADING/PROCESSING publish,
 *                       and unblock their videos (READY). Fixes the "button disabled forever" bug
 *                       instantly without waiting for the 5-min worker reaper.
 *   reset_media       — clear_cache + delete all MediaAsset / Voiceover / RenderJob / PublishingJob
 *                       rows (videos + scripts + scenes kept). Use when media is broken but the
 *                       scripts/ideas are good and you want to regenerate everything.
 *   reset_all_data    — WIPE everything except plans + the admin account + app settings, then
 *                       re-seed. Nuclear option. Requires confirm === "DELETE EVERYTHING".
 */
const schema = z.object({
  action: z.enum(["clear_cache", "reset_stuck_jobs", "reset_media", "reset_all_data"]),
  confirm: z.string().optional(),
});

async function clearDiskMedia(): Promise<{ cleared: string[] }> {
  const cleared: string[] = [];
  for (const d of ["audio", "images", "videos", "thumbs", "tmp"]) {
    const dir = path.join(UPLOAD_ROOT, d);
    try {
      const entries = await fs.readdir(dir);
      await Promise.all(entries.map((e) => fs.rm(path.join(dir, e), { recursive: true, force: true })));
      cleared.push(`${d}/ (${entries.length} entries)`);
    } catch {
      /* dir may not exist yet */
    }
  }
  return { cleared };
}

export const POST = handler(async (req: NextRequest) => {
  const admin = await requireAdmin(req);
  const body = await (async () => {
    try { return schema.parse(await req.json()); }
    catch { throw new Error("Invalid action. Use: clear_cache | reset_stuck_jobs | reset_media | reset_all_data"); }
  })();

  // ---- clear_cache: delete generated media files on disk ----
  if (body.action === "clear_cache") {
    const res = await clearDiskMedia();
    await audit(admin, "admin.maintenance.clear_cache", "appSetting", "media-cache", { cleared: res.cleared });
    return ok({ action: "clear_cache", ...res, message: "Cleared generated media cache. Assets regenerate on next render." });
  }

  // ---- reset_stuck_jobs: force-fail stuck renders + publishes, unblock videos ----
  if (body.action === "reset_stuck_jobs") {
    const stuckRenders = await db.renderJob.findMany({
      where: { status: { in: ["QUEUED", "RUNNING"] } },
      select: { id: true, videoId: true },
    });
    const stuckPublishes = await db.publishingJob.findMany({
      where: { uploadStatus: { in: ["PENDING", "UPLOADING", "PROCESSING"] } },
      select: { id: true, videoId: true },
    });
    await db.renderJob.updateMany({
      where: { status: { in: ["QUEUED", "RUNNING"] } },
      data: { status: "FAILED", error: "Force-failed by admin (reset_stuck_jobs)", completedAt: new Date(), stage: "Admin reset" },
    });
    await db.publishingJob.updateMany({
      where: { uploadStatus: { in: ["PENDING", "UPLOADING", "PROCESSING"] } },
      data: { uploadStatus: "FAILED", error: "Force-failed by admin (reset_stuck_jobs)", completedAt: new Date() },
    });
    // Unblock the affected videos back to READY so users can retry.
    const videoIds = Array.from(new Set([...stuckRenders.map((r) => r.videoId), ...stuckPublishes.map((p) => p.videoId)].filter(Boolean))) as string[];
    if (videoIds.length) {
      await db.video.updateMany({
        where: { id: { in: videoIds }, status: { in: ["RENDERING", "UPLOADING", "PROCESSING", "SCHEDULED"] } },
        data: { status: "READY", statusMessage: "Unblocked by admin — retry from Studio", progress: 0 },
      });
    }
    await audit(admin, "admin.maintenance.reset_stuck_jobs", "appSetting", "jobs", { renders: stuckRenders.length, publishes: stuckPublishes.length });
    return ok({
      action: "reset_stuck_jobs",
      rendersFailed: stuckRenders.length,
      publishesFailed: stuckPublishes.length,
      videosUnblocked: videoIds.length,
      message: `Force-failed ${stuckRenders.length} render(s) + ${stuckPublishes.length} publish(es). ${videoIds.length} video(s) unblocked.`,
    });
  }

  // ---- reset_media: clear disk + delete media rows (keep videos/scripts/ideas) ----
  if (body.action === "reset_media") {
    const disk = await clearDiskMedia();
    const counts = {
      mediaAssets: await db.mediaAsset.deleteMany({}),
      voiceovers: await db.voiceover.deleteMany({}),
      renderJobs: await db.renderJob.deleteMany({}),
      publishingJobs: await db.publishingJob.deleteMany({}),
    };
    // Reset videos that depended on the now-deleted media back to DRAFT so the
    // studio regenerates voiceover + visuals before rendering again.
    // Video model has no assetUrl column — clear the three real media URL fields.
    await db.video.updateMany({ where: { status: { not: "DRAFT" } }, data: { status: "DRAFT", progress: 0, statusMessage: "Media reset by admin", videoUrl: null, thumbnailUrl: null, audioUrl: null, duration: 0 } });
    await audit(admin, "admin.maintenance.reset_media", "appSetting", "media", { disk: disk.cleared, counts });
    return ok({
      action: "reset_media",
      disk: disk.cleared,
      deleted: {
        mediaAssets: counts.mediaAssets.count,
        voiceovers: counts.voiceovers.count,
        renderJobs: counts.renderJobs.count,
        publishingJobs: counts.publishingJobs.count,
      },
      message: "Cleared all media (disk + DB). Videos reset to DRAFT — regenerate voiceover + visuals in Studio.",
    });
  }

  // ---- reset_all_data: nuclear wipe (keep plans + admin + app settings) ----
  if (body.action === "reset_all_data") {
    if (body.confirm !== "DELETE EVERYTHING") {
      return fail(400, "Confirmation required: send confirm: 'DELETE EVERYTHING' to wipe all data.");
    }
    // Find the admin account to preserve (first ADMIN user).
    const adminUser = await db.user.findFirst({ where: { role: "ADMIN" }, select: { id: true, email: true } });
    if (!adminUser) return fail(500, "No admin user found — cannot reset safely.");

    // Order matters for FK constraints: children first.
    await db.campaignPost.deleteMany({});
    await db.marketingCampaign.deleteMany({});
    await db.inboundMessage.deleteMany({});
    await db.conversation.deleteMany({});
    await db.whatsAppAccount.deleteMany({});
    await db.linkedInAccount.deleteMany({});
    await db.facebookAccount.deleteMany({});
    await db.instagramAccount.deleteMany({});
    await db.workflowRun.deleteMany({});
    await db.workflow.deleteMany({});
    await db.auditLog.deleteMany({});
    await db.notification.deleteMany({});
    await db.usageLog.deleteMany({});
    await db.creditLedger.deleteMany({});
    await db.videoAnalytics.deleteMany({});
    await db.publishingJob.deleteMany({});
    await db.renderJob.deleteMany({});
    await db.videoScene.deleteMany({});
    await db.video.deleteMany({});
    await db.mediaAsset.deleteMany({});
    await db.voiceover.deleteMany({});
    await db.visualJob.deleteMany({});
    await db.script.deleteMany({});
    await db.contentIdea.deleteMany({});
    await db.automationRule.deleteMany({});
    await db.channelSettings.deleteMany({});
    await db.channelStat.deleteMany({});
    await db.youTubeVideo.deleteMany({});
    await db.youTubeChannel.deleteMany({});
    await db.invoice.deleteMany({});
    await db.subscription.deleteMany({});
    await db.userProfile.deleteMany({});
    // Delete sessions + non-admin users.
    await db.session.deleteMany({});
    await db.user.deleteMany({ where: { id: { not: adminUser.id } } });
    // Clear generated media on disk too.
    const disk = await clearDiskMedia();

    await audit(admin, "admin.maintenance.reset_all_data", "appSetting", "database", { preservedAdmin: adminUser.email });
    return ok({
      action: "reset_all_data",
      preservedAdmin: adminUser.email,
      disk: disk.cleared,
      message: "All data wiped. Plans + admin account + app settings preserved. Re-seed runs on next container boot.",
    });
  }

  return fail(400, "Unknown action");
});

/** GET /api/v1/admin/maintenance — counts of stuck jobs + cache size for the UI. */
export const GET = handler(async (req: NextRequest) => {
  await requireAdmin(req);
  const [stuckRenders, stuckPublishes, totalVideos, totalUsers, mediaAssets, renderJobs] = await Promise.all([
    db.renderJob.count({ where: { status: { in: ["QUEUED", "RUNNING"] } } }),
    db.publishingJob.count({ where: { uploadStatus: { in: ["PENDING", "UPLOADING", "PROCESSING"] } } }),
    db.video.count(),
    db.user.count(),
    db.mediaAsset.count(),
    db.renderJob.count(),
  ]);
  // disk cache size (best-effort)
  let cacheSizeBytes = 0;
  try {
    for (const d of ["audio", "images", "videos", "thumbs", "tmp"]) {
      const dir = path.join(UPLOAD_ROOT, d);
      try {
        const entries = await fs.readdir(dir);
        for (const e of entries) {
          try { cacheSizeBytes += (await fs.stat(path.join(dir, e))).size; } catch {}
        }
      } catch {}
    }
  } catch {}
  return ok({
    stuckRenders, stuckPublishes, totalVideos, totalUsers, mediaAssets, renderJobs,
    cacheSizeBytes,
    cacheSizeMB: Math.round((cacheSizeBytes / 1024 / 1024) * 10) / 10,
  });
});
