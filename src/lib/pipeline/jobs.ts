import { db } from "@/lib/db";
import fs from "fs/promises";
import path from "path";
import { renderShort, audioDuration } from "@/lib/pipeline/render";
import { uploadPath, urlToAbs } from "@/lib/storage";
import { notify } from "@/lib/notify";
import { releaseCredits, shouldWatermark } from "@/lib/usage";
import { buildMotionPrompt } from "@/lib/ai/veo";
import { generateMotionClip, getMotionEngine, describeMotionEngine } from "@/lib/ai/motion";
import { publishInstagramReel } from "@/lib/instagram";

/** Process a queued RenderJob: scenes → MP4 → quality checks → approval state. */
export async function processRenderJob(jobId: string) {
  const job = await db.renderJob.findUnique({
    where: { id: jobId },
    include: { video: { include: { scenes: { orderBy: { sceneNumber: "asc" } } } } },
  });
  if (!job || job.status !== "QUEUED") return;

  const video = job.video;
  const claimed = await db.renderJob.updateMany({
    where: { id: job.id, status: "QUEUED" }, // claim idempotently
    data: { status: "RUNNING", startedAt: new Date(), attempts: { increment: 1 }, worker: "inline" },
  });
  if (claimed.count === 0) return;

  await db.video.update({
    where: { id: video.id },
    data: { status: "RENDERING", progress: 5, statusMessage: "Render started", error: null },
  });
  await notify(video.userId, "render_started", `Rendering "${video.title}"`, "Your Short is being rendered.", undefined, `videos:${video.id}`);

  try {
    const usable = video.scenes.filter((s) => s.assetUrl && s.audioUrl);
    if (usable.length === 0) {
      throw new Error("No renderable scenes: missing scene images or voiceover audio. Generate visuals and voice first.");
    }
    const missing = video.scenes.length - usable.length;
    if (missing > 0) {
      await db.video.update({
        where: { id: video.id },
        data: { statusMessage: `${missing} scene(s) missing assets — rendering ${usable.length} scene(s)` },
      });
    }

    // Watermark decision (PRD §6.9): admin override > admin role > free trial
    // > plan.watermark. Centralised in lib/usage.ts so the render pipeline,
    // the render API and the Studio UI all agree on the same rule.
    const watermark = await shouldWatermark(video.userId);

    // ---- AI motion (Flow-style REAL character/scene video) ----
    // Only runs when the user picked "cinematic" motion mode at render time.
    // "fast" mode (the default) skips this entirely and renders with the
    // built-in cinematic zoom-pan → a 4-scene video finishes in ~30-60s
    // instead of 8-12 minutes (z-ai CogVideoX is ~2-3 min/clip + rate-limited).
    //
    // Engine chain (Admin → API & Integrations → Video motion engine):
    //   auto : z-ai CogVideoX (free) → fal.ai (paid FAL key) → Google Veo → zoom
    //   zai / fal / veo : force one engine;  off : always cinematic zoom-pan
    // Any per-scene failure falls back to the built-in cinematic zoom-pan.
    const motionClips: (string | null)[] = usable.map(() => null);
    const motionWarnings: string[] = [];
    const motionEngine = await getMotionEngine();
    // A user-selected model (from the Studio model selector) forces real AI
    // motion even when motionMode is "fast" — the whole point of picking a
    // specific Kling / Veo / Hailuo model is to use it.
    const jobModel = (job as { model?: string | null }).model ?? null;
    const modelForced = Boolean(jobModel) && jobModel !== "auto";
    const wantCinematic = (job.motionMode === "cinematic" || modelForced) && motionEngine !== "off";
    let motionDir: string | null = null;
    if (wantCinematic) {
      const engineLabel = await describeMotionEngine();
      motionDir = uploadPath("tmp", `motion_${job.id}`);
      await fs.mkdir(motionDir, { recursive: true });
      // PARALLEL motion generation (concurrency 2): ~2x faster than serial while
      // staying under the z-ai rate limit. A shared "rate-limited" flag lets the
      // remaining scenes abort early (fail fast to zoom-pan) once the engine
      // starts returning 429s — no point waiting 2-3 min per scene just to get
      // another 429. This turns an 8-12 min cinematic render into 3-5 min.
      let completed = 0;
      let rateLimited = false;
      let cursor = 0;
      const workers = Array.from({ length: Math.min(2, usable.length) }, async () => {
        while (cursor < usable.length) {
          const i = cursor++;
          if (rateLimited) { completed++; continue; } // skip remaining → zoom-pan
          const s = usable[i];
          try {
            const image = await fs.readFile(urlToAbs(s.assetUrl!));
            const mime = image[0] === 0xff && image[1] === 0xd8 ? "image/jpeg" : "image/png";
            const motionPrompt = buildMotionPrompt({
              caption: s.caption,
              narration: s.narration,
              extra: s.motionPrompt,
            });
            let sceneSeconds = 5;
            try {
              const aud = urlToAbs(s.audioUrl!);
              const dur = await audioDuration(aud);
              if (dur > 0) sceneSeconds = dur >= 8 ? 10 : 5;
            } catch { /* keep default 5s */ }
            const { video: clip } = await generateMotionClip({
              image,
              mimeType: mime,
              prompt: motionPrompt,
              seconds: sceneSeconds,
              model: jobModel ?? undefined,
            });
            const clipPath = path.join(motionDir, `motion_${i}.mp4`);
            await fs.writeFile(clipPath, clip);
            motionClips[i] = clipPath;
          } catch (e) {
            const msg = e instanceof Error ? e.message.slice(0, 140) : "Motion clip failed";
            console.error(`[render] motion scene ${i + 1} failed: ${msg}`);
            // If the engine is rate-limited, abort remaining scenes → fast zoom-pan
            if (/429|too many requests|rate limit/i.test(msg)) {
              rateLimited = true;
              motionWarnings.push(`AI motion rate-limited — remaining scenes use cinematic zoom for speed.`);
            } else {
              motionWarnings.push(`Scene ${i + 1} AI motion unavailable — cinematic zoom used.`);
            }
          }
          completed++;
          const stage = `AI motion (${engineLabel}) — ${completed}/${usable.length}`;
          const pct = 5 + Math.round((completed / usable.length) * 28);
          await db.renderJob.update({ where: { id: job.id }, data: { progress: pct, stage } }).catch(() => {});
          await db.video.update({ where: { id: video.id }, data: { progress: pct, statusMessage: stage } }).catch(() => {});
        }
      });
      await Promise.all(workers);
      if (motionClips.some(Boolean)) {
        await db.video.update({
          where: { id: video.id },
          data: { statusMessage: `AI motion ready (${engineLabel}) — rendering cinematic video` },
        });
      }
      const motionUsed = motionClips.filter(Boolean).length;
      if (motionUsed > 0) {
        await db.video.update({
          where: { id: video.id },
          data: { statusMessage: `AI motion used on ${motionUsed}/${usable.length} scenes (${engineLabel})` },
        }).catch(() => {});
      }
    }

    // NOTE: the motion tmp dir is cleaned up AFTER renderShort — deleting it
    // earlier races the renderer's ffmpeg open() and clips get lost (ENOENT).
    const result = await renderShort(
      usable.map((s, idx) => ({
        sceneNumber: s.sceneNumber,
        assetUrl: s.assetUrl!,
        audioUrl: s.audioUrl!,
        caption: s.caption,
        motionClip: motionClips[idx],
      })),
      {
        watermark,
        // job.captions may be undefined on an unmigrated DB — default to true
        // (burn subtitles) so captions keep working for users who haven't run db:push
        captions: (job as { captions?: boolean }).captions !== false,
        // job.style holds the visual style; job.aspectRatio holds the output ratio
        aspectRatio: (job as { aspectRatio?: string }).aspectRatio || video.aspectRatio || "9:16",
        onProgress: async (p, stage) => {
          await db.renderJob.update({ where: { id: job.id }, data: { progress: p, stage } });
          await db.video.update({ where: { id: video.id }, data: { progress: p, statusMessage: stage } });
        },
      }
    );
    if (motionWarnings.length > 0) {
      result.warnings.unshift(...motionWarnings.slice(0, 4));
    }
    if (motionDir) {
      void fs.rm(motionDir, { recursive: true, force: true }).catch(() => {});
    }

    // final status: approval queue unless automatic publishing is enabled
    const automation = await db.automationRule.findUnique({ where: { userId: video.userId } });
    const autoPublish = automation?.enabled && automation.mode === "automatic" && video.channelId;
    const nextStatus = autoPublish ? "APPROVED" : "PENDING_APPROVAL";

    await db.renderJob.update({
      where: { id: job.id },
      data: { status: "DONE", progress: 100, stage: "Done", completedAt: new Date(), error: null },
    });
    await db.video.update({
      where: { id: video.id },
      data: {
        status: nextStatus,
        progress: 100,
        statusMessage:
          result.warnings.length > 0
            ? `Rendered with warnings: ${result.warnings.join(" ")}`
            : "Render complete — ready for review",
        videoUrl: result.videoUrl,
        thumbnailUrl: result.thumbnailUrl,
        audioUrl: null,
        duration: result.duration,
        width: result.width,
        height: result.height,
        error: null,
      },
    });
    await notify(
      video.userId,
      "video_ready",
      `Video ready: ${video.title}`,
      nextStatus === "PENDING_APPROVAL"
        ? "Your Short passed quality checks and is waiting for your approval."
        : "Your Short passed quality checks and will be published automatically.",
      { videoId: video.id, warnings: result.warnings },
      `videos:${video.id}`
    );

    if (autoPublish && video.channelId) {
      const key = `${video.id}:${video.channelId}`;
      await db.publishingJob.create({
        data: {
          videoId: video.id,
          channelId: video.channelId,
          uploadStatus: "PENDING",
          idempotencyKey: key,
        },
      });
    }
  } catch (e) {
    const message = e instanceof Error ? e.message.slice(0, 400) : "Render failed";
    // clean up any motion temp clips (best-effort; video.id may be undefined early)
    try {
      const dirs = await fs.readdir(uploadPath("tmp")).catch(() => [] as string[]);
      for (const d of dirs.filter((x) => x.startsWith(`motion_`))) {
        void fs.rm(uploadPath("tmp", d), { recursive: true, force: true }).catch(() => {});
      }
    } catch { /* best effort */ }
    await db.renderJob.update({
      where: { id: job.id },
      data: { status: "FAILED", error: message, completedAt: new Date(), stage: "Failed" },
    });
    await db.video.update({
      where: { id: video.id },
      data: { status: "FAILED", error: message, statusMessage: "Render failed", progress: 0 },
    });
    // release render credits on failure (PRD §6.19)
    await releaseCredits(video.userId, 3, `Render failed refund — ${video.title}`, video.id).catch(() => {});
    await notify(video.userId, "generation_failed", `Render failed: ${video.title}`, message, { videoId: video.id }, `videos:${video.id}`);
  }
}

/** Build an Instagram caption from the video's title/description/hashtags. */
function buildIgCaption(video: {
  title: string;
  description?: string | null;
  hashtags?: string | null;
}): string {
  const parts: string[] = [video.title];
  if (video.description) parts.push(video.description);
  if (video.hashtags) parts.push(video.hashtags);
  return parts.join("\n\n").slice(0, 2200);
}

/**
 * Process a publishing job. Routes to the YouTube adapter (sandbox), the
 * Instagram adapter (Meta Graph API Content Publishing), or both based on
 * job.platform ("youtube" | "instagram" | "both"). Stages:
 * UPLOADING → PROCESSING → DONE.
 */
export async function processPublishingJob(jobId: string) {
  const job = await db.publishingJob.findUnique({
    where: { id: jobId },
    include: { video: true, channel: true },
  });
  if (!job) return;
  if (["DONE", "CANCELLED"].includes(job.uploadStatus)) return;
  if (job.scheduledAt && job.scheduledAt > new Date()) return; // not due yet

  const claimed = await db.publishingJob.updateMany({
    where: { id: job.id, uploadStatus: { in: ["PENDING", "UPLOADING", "PROCESSING"] } },
    data: { uploadStatus: "UPLOADING", startedAt: job.startedAt ?? new Date(), attempts: { increment: 1 } },
  });
  if (claimed.count === 0) return;

  const video = job.video;
  try {
    if (!video.videoUrl) throw new Error("Video file not ready for upload");
    if (!["APPROVED", "SCHEDULED"].includes(video.status)) {
      throw new Error(`Video status is ${video.status}; must be APPROVED or SCHEDULED to publish`);
    }

    const publishToYoutube = job.platform === "youtube" || job.platform === "both";
    const publishToInstagram = job.platform === "instagram" || job.platform === "both";

    // duplicate-upload protection (PRD §6.14): reuse any already-published
    // platform results so we never upload the same video twice to the same
    // platform.
    const priorDone = await db.publishingJob.findFirst({
      where: { videoId: video.id, uploadStatus: "DONE", id: { not: job.id } },
    });
    let youtubeVideoId: string | null = priorDone?.youtubeVideoId ?? null;
    let youtubeUrl: string | null = priorDone?.youtubeUrl ?? null;
    let instagramMediaId: string | null = priorDone?.instagramMediaId ?? null;
    let instagramUrl: string | null = priorDone?.instagramUrl ?? null;

    // Short-circuit if every requested platform has already been published.
    if (
      priorDone &&
      (!publishToYoutube || youtubeVideoId) &&
      (!publishToInstagram || instagramMediaId)
    ) {
      await db.publishingJob.update({
        where: { id: job.id },
        data: {
          uploadStatus: "DONE",
          youtubeVideoId,
          youtubeUrl,
          instagramMediaId,
          instagramUrl,
          completedAt: new Date(),
        },
      });
      return;
    }

    const publishedPlatforms: string[] = [];

    // ---- YouTube adapter: sandbox mode ----
    // With the Admin-configured Google OAuth client (Admin → API & Integrations)
    // plus a connected OAuth channel this would perform a resumable videos.insert
    // upload. In sandbox mode we simulate the upload session.
    if (publishToYoutube && !youtubeVideoId) {
      await db.video.update({ where: { id: video.id }, data: { status: "SCHEDULED", statusMessage: "Uploading to YouTube" } });
      await notify(video.userId, "upload_started", `Uploading "${video.title}"`, "Your approved Short is uploading to YouTube.", undefined, `videos:${video.id}`);

      await new Promise((r) => setTimeout(r, 2500));
      await db.publishingJob.update({ where: { id: job.id }, data: { uploadStatus: "PROCESSING" } });
      await db.video.update({ where: { id: video.id }, data: { statusMessage: "YouTube is processing the upload" } });
      await new Promise((r) => setTimeout(r, 3000));

      youtubeVideoId = `sp_${video.id.replace(/[^a-z0-9]/gi, "").slice(0, 11).toLowerCase()}`;
      youtubeUrl = `https://youtube.com/shorts/${youtubeVideoId}`;
      publishedPlatforms.push("YouTube");
    }

    // ---- Instagram adapter (Meta Graph API — Content Publishing API) ----
    // Real mode: 2-step /media → /media_publish flow via publishInstagramReel.
    // Sandbox mode (no INSTAGRAM_APP_ID): simulate publish with a mock id.
    if (publishToInstagram && !instagramMediaId) {
      await db.video.update({
        where: { id: video.id },
        data: {
          statusMessage: publishedPlatforms.length > 0 ? "Publishing to Instagram" : "Uploading to Instagram",
        },
      });
      const igResult = await publishInstagramReel({
        userId: video.userId,
        videoUrl: video.videoUrl,
        caption: buildIgCaption(video),
      });
      if (igResult.status === "not_connected") {
        // For "both" we tolerate IG missing if YT already succeeded. For
        // "instagram" only we fail loudly.
        if (!publishToYoutube || publishedPlatforms.length === 0) {
          throw new Error(igResult.error ?? "Instagram account not connected");
        }
        // else: skip IG silently — YT result still gets persisted below
      } else if (igResult.status === "failed") {
        throw new Error(igResult.error ?? "Instagram publish failed");
      } else {
        instagramMediaId = igResult.instagramMediaId ?? null;
        instagramUrl = igResult.instagramUrl ?? null;
        publishedPlatforms.push("Instagram");
      }
    }

    const publishedTo = publishedPlatforms.join(" + ") || "YouTube";

    await db.publishingJob.update({
      where: { id: job.id },
      data: {
        uploadStatus: "DONE",
        youtubeVideoId,
        youtubeUrl,
        instagramMediaId,
        instagramUrl,
        completedAt: new Date(),
        error: null,
      },
    });
    await db.video.update({
      where: { id: video.id },
      data: {
        status: "PUBLISHED",
        statusMessage: `Published to ${publishedTo}`,
        publishedAt: new Date(),
        ...(youtubeVideoId ? { youtubeVideoId, youtubeUrl } : {}),
      },
    });
    await notify(
      video.userId,
      "upload_success",
      `Published: ${video.title}`,
      `Your Short is live (${publishedTo}).`,
      { videoId: video.id, youtubeUrl, instagramUrl },
      `videos:${video.id}`
    );
  } catch (e) {
    const message = e instanceof Error ? e.message.slice(0, 400) : "Upload failed";
    const attempts = job.attempts + 1;
    await db.publishingJob.update({
      where: { id: job.id },
      data: {
        uploadStatus: attempts >= 3 ? "FAILED" : "PENDING",
        error: message,
        completedAt: attempts >= 3 ? new Date() : null,
      },
    });
    if (attempts >= 3) {
      await db.video.update({
        where: { id: video.id },
        data: { status: "FAILED", error: `Publish failed: ${message}`, statusMessage: "Publish failed" },
      });
      await notify(video.userId, "generation_failed", `Publish failed: ${video.title}`, message, { videoId: video.id }, `videos:${video.id}`);
    }
  }
}

/** Analytics sync worker (PRD §6.15). Sandbox: simulates metrics for published Shorts. */
export async function syncAnalytics() {
  const published = await db.video.findMany({
    where: { status: "PUBLISHED" },
    select: { id: true, publishedAt: true, duration: true, title: true },
  });
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  for (const v of published) {
    const publishedAt = v.publishedAt ?? new Date();
    const daysLive = Math.max(1, Math.ceil((Date.now() - publishedAt.getTime()) / 86400000));

    const last = await db.videoAnalytics.findFirst({
      where: { videoId: v.id },
      orderBy: { date: "desc" },
    });
    const lastViews = last?.views ?? 0;
    // decay curve: early days stronger, then tapering
    const base = 180 + (v.id.charCodeAt(v.id.length - 1) % 90);
    const growth = Math.round((base / daysLive) * (1 + Math.random() * 0.5));
    const newViews = lastViews + growth;
    const views = newViews;
    const likes = Math.round(views * (0.05 + Math.random() * 0.03));
    const comments = Math.round(views * (0.006 + Math.random() * 0.004));
    const subs = Math.round(views * 0.004);
    const watchTime = Math.round(views * (v.duration || 40) * 0.6);
    const avgViewDuration = Math.round((v.duration || 40) * 0.6);

    const existingToday = await db.videoAnalytics.findFirst({ where: { videoId: v.id, date: today } });
    if (existingToday) {
      await db.videoAnalytics.update({
        where: { id: existingToday.id },
        data: { views, likes, comments, subscribersGained: subs, watchTime, avgViewDuration },
      });
    } else {
      await db.videoAnalytics.create({
        data: { videoId: v.id, date: today, views, likes, comments, subscribersGained: subs, watchTime, avgViewDuration },
      });
    }
  }
}
