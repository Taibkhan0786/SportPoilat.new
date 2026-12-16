import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { requireUser, HttpError } from "@/lib/auth";
import { handler, ok, parseBody } from "@/lib/api";
import { chargeCredits, releaseCredits, renderCreditsForDuration } from "@/lib/usage";
import { audit } from "@/lib/notify";
import { z } from "zod";
import fs from "fs/promises";
import path from "path";

const bodySchema = z.object({
  /** "fast" = cinematic zoom-pan only (renders in ~30-60s).
   *  "cinematic" = real AI video motion per scene (Flow/Veo quality, slow). */
  motionMode: z.enum(["fast", "cinematic"]).optional(),
  /** Burn captions (subtitles) into the video? Default true. */
  captions: z.boolean().optional(),
  /** Visual style for scene images. */
  style: z.enum(["cinematic", "realistic", "cartoon", "minimalist", "2d", "3d", "anime"]).optional(),
  /** User-selected video model id (from the Studio model selector). When set,
   *  the render job forces the matching engine + model for AI motion. */
  model: z.string().max(120).optional(),
  /** Output aspect ratio (9:16 / 16:9 / 1:1 / 4:5). */
  aspectRatio: z.enum(["9:16", "16:9", "1:1", "4:5"]).optional(),
}).optional();

/** Convert a public /uploads/... or /audio/... asset URL to an absolute disk
 *  path so we can check it actually exists before queuing a render. */
function assetUrlToDisk(url: string): string {
  // strip query/hash, take the path part
  const rel = url.replace(/^https?:\/\/[^/]+/, "").replace(/\?.*$/, "").replace(/#.*$/, "");
  // rel is like "/uploads/images/scene_1.png" or "/audio/vo_xxx.mp3"
  const clean = rel.replace(/^\//, "");
  // resolve relative to the standalone process CWD (uploads/ sits at project root)
  return path.resolve(process.cwd(), clean);
}

/** Pre-validate that every scene's image + audio file still exists on disk.
 *  After a "Clear Cache" / "Reset All Media" the DB may still hold scenes whose
 *  asset files were deleted — rendering those fails mid-way with a confusing
 *  "Scene X image is missing on disk" error from ffmpeg. Fail fast here with a
 *  clear message + a hint to regenerate. */
async function findMissingAssets(
  scenes: { sceneNumber: number; assetUrl: string | null; audioUrl: string | null }[]
): Promise<{ missing: { sceneNumber: number; kind: "image" | "audio"; url: string }[]; total: number }> {
  const missing: { sceneNumber: number; kind: "image" | "audio"; url: string }[] = [];
  for (const s of scenes) {
    if (!s.assetUrl || !s.audioUrl) continue; // already filtered as non-renderable upstream
    try {
      await fs.access(assetUrlToDisk(s.assetUrl));
    } catch {
      missing.push({ sceneNumber: s.sceneNumber, kind: "image", url: s.assetUrl });
    }
    try {
      await fs.access(assetUrlToDisk(s.audioUrl));
    } catch {
      missing.push({ sceneNumber: s.sceneNumber, kind: "audio", url: s.audioUrl });
    }
  }
  return { missing, total: scenes.filter((s) => s.assetUrl && s.audioUrl).length };
}

/**
 * POST /api/v1/videos/[id]/render — queue an async render job (PRD §6.9/§12).
 * Rendering never runs inside the HTTP request; the background worker picks it up.
 * Body: { motionMode?, captions?, style? }
 *
 * ROBUST: tries to write the `captions` + `style` columns (added in v7); if the
 * user's local DB hasn't been migrated yet, silently drops those fields so the
 * render still works instead of crashing with "Unknown argument". The captions
 * default (true) is applied in the render pipeline itself.
 */
export const POST = handler(async (req: NextRequest, ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const body = await parseBody(req, bodySchema).catch(() => ({}));
  const motionMode = body?.motionMode === "cinematic" ? "cinematic" : "fast";
  const captions = body?.captions !== false; // default true
  const style = body?.style || "cinematic";
  const model = body?.model?.trim() || null;
  const aspectRatio = body?.aspectRatio || "9:16";

  const video = await db.video.findUnique({ where: { id }, include: { scenes: true } });
  if (!video || video.userId !== user.id) throw new HttpError(404, "Video not found");

  // Stuck-render recovery: if the video says RENDERING but no render job is
  // actually RUNNING (the worker crashed / container restarted mid-render and
  // never flipped it to FAILED), unblock it so the user can retry instead of
  // getting 409 "Already rendering" forever (the "button stays disabled" bug).
  if (video.status === "RENDERING") {
    const live = await db.renderJob.findFirst({
      where: { videoId: video.id, status: "RUNNING" },
      select: { id: true },
    });
    if (live) throw new HttpError(409, "Already rendering");
    // No live worker — it's a stale lock. Clear it and allow the retry.
    await db.renderJob.updateMany({
      where: { videoId: video.id, status: { in: ["QUEUED", "RUNNING"] } },
      data: { status: "FAILED", error: "Cleared on retry (no live worker)", completedAt: new Date() },
    }).catch(() => {});
    await db.video.update({
      where: { id: video.id },
      data: { status: "READY", statusMessage: "Previous render was stuck — retrying", progress: 0 },
    }).catch(() => {});
  }

  const renderable = video.scenes.filter((s) => s.assetUrl && s.audioUrl);
  if (renderable.length === 0) {
    throw new HttpError(400, "No renderable scenes — generate voiceover and visuals first");
  }

  // Pre-validate: every renderable scene's image + audio must still exist on
  // disk. After "Clear Cache" / "Reset All Media" the DB can hold scenes whose
  // files were deleted — rendering those fails deep in ffmpeg with a cryptic
  // "Scene X image is missing on disk" error and the video looks stuck. Fail
  // fast here with a clear, actionable message instead.
  const { missing, total } = await findMissingAssets(video.scenes);
  if (missing.length > 0) {
    const imgMissing = missing.filter((m) => m.kind === "image").length;
    const audMissing = missing.filter((m) => m.kind === "audio").length;
    const parts: string[] = [];
    if (imgMissing) parts.push(`${imgMissing} image(s)`);
    if (audMissing) parts.push(`${audMissing} audio clip(s)`);
    throw new HttpError(
      409,
      `Cannot render — ${parts.join(" + ")} were deleted from the server (this happens after "Clear Cache" or "Reset All Media"). ` +
      `Open the video in AI Studio and click "Regenerate visuals & voice" to rebuild them, then render again.`
    );
  }

  // Duration-based credit calculation: (duration / 10) × 15 credits.
  // Prevents double-deduction: skip charging if a prior render job for this
  // video already charged credits (retry case).
  const existingCharge = await db.creditLedger.findFirst({
    where: { userId: user.id, type: "CHARGE", referenceId: video.id, description: { contains: "Render" } },
  });
  const renderCredits = renderCreditsForDuration(video.duration || 15);
  if (!existingCharge) {
    await chargeCredits(user.id, "render", `Render — ${video.title} (${Math.round(video.duration || 15)}s)`, video.id, renderCredits);
  }

  // Try with the new captions/style columns; fall back to the old schema if the
  // user's DB hasn't been migrated (bun run db:push) — prevents "Unknown argument" crashes.
  let job;
  try {
    job = await db.renderJob.create({
      data: { videoId: video.id, status: "QUEUED", motionMode, captions, style, model },
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/unknown argument|captions|style|model/i.test(msg)) {
      // old DB schema — write without the new fields (defaults apply)
      job = await db.renderJob.create({
        data: { videoId: video.id, status: "QUEUED", motionMode },
      });
    } else {
      throw e;
    }
  }

  // If the model implies real AI motion (a specific video model was chosen),
  // upgrade to cinematic so the selected engine actually runs.
  const effectiveMotion = model && model !== "auto" ? "cinematic" : motionMode;

  await db.video.update({
    where: { id: video.id },
    data: { status: "RENDERING", progress: 2, statusMessage: effectiveMotion === "cinematic" ? "Queued (Cinematic AI motion)" : "Queued (Fast render)", error: null },
  });
  await audit(user, "video.render", "video", id);
  return ok({ jobId: job.id, status: "QUEUED", motionMode: effectiveMotion, model, captions, style, aspectRatio, creditsCharged: existingCharge ? 0 : renderCredits }, 202);
});
