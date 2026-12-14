import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { requireUser, HttpError } from "@/lib/auth";
import { handler, ok, parseBody, safeJsonParse } from "@/lib/api";
import { chargeCredits, logUsage, releaseCredits } from "@/lib/usage";
import { audit } from "@/lib/notify";
import { generateMotionClip, getMotionEngine } from "@/lib/ai/motion";
import { renderShort, audioDuration } from "@/lib/pipeline/render";
import { saveBuffer, uploadPath } from "@/lib/storage";
import { ffmpegBin } from "@/lib/pipeline/ffmpeg-bin";
import { run } from "@/lib/pipeline/render";
import { z } from "zod";
import fs from "fs/promises";
import path from "path";

const schema = z.object({
  image: z.string().min(100), // base64 data URI of the uploaded image
  prompt: z.string().max(800).optional(), // motion prompt (what should happen)
  duration: z.number().int().min(5).max(60).optional(), // desired video length (s)
  voice: z.string().max(40).optional(), // optional voiceover
  narration: z.string().max(2000).optional(), // optional narration text for TTS
  title: z.string().max(200).optional(),
  captions: z.boolean().optional(),
});

/**
 * POST /api/v1/videos/image-to-video
 * Advanced image-to-video feature (influencer-style): user uploads ONE image
 * (e.g. an influencer's photo), writes a motion prompt ("she smiles and waves,
 * camera pushes in"), and the endpoint:
 *   1. saves the image
 *   2. runs AI image-to-video (z-ai CogVideoX / fal.ai / Veo chain) → motion clip
 *   3. (optional) generates a voiceover from narration text
 *   4. renders the final MP4 (motion clip stretched to duration + audio + captions)
 *
 * This is the "upload image → get an animated story video" flow the user asked
 * for — the image becomes a REAL animated video, not a static photo with zoom.
 */
export const POST = handler(async (req: NextRequest) => {
  const user = await requireUser(req);
  const body = await parseBody(req, schema);

  // decode the base64 image
  const dataUri = body.image;
  const m = dataUri.match(/^data:(image\/(jpeg|jpg|png|webp));base64,(.+)$/i);
  if (!m) throw new HttpError(400, "Invalid image (must be a base64 data URI)");
  const mime = m[1].replace("jpg", "jpeg");
  const imageBuf = Buffer.from(m[3], "base64");
  if (imageBuf.length < 2000) throw new HttpError(400, "Image too small / empty");

  const duration = Math.min(60, Math.max(5, body.duration ?? 10));
  const motionPrompt = body.prompt || "subtle realistic motion, the subject comes alive, gentle camera push-in, natural breathing and micro-expressions, photorealistic cinematic shot";
  const title = body.title?.trim() || "Image to Video";
  const wantCaptions = body.captions !== false;

  await chargeCredits(user.id, "render", `Image-to-video — ${title}`);

  // 1. save the uploaded image
  const imgExt = mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg";
  const imgSave = await saveBuffer("images", `itv_${Date.now()}.${imgExt}`, imageBuf);

  let videoId: string | null = null;
  try {
    // 2. generate AI motion clip (image → animated video)
    const engine = await getMotionEngine();
    if (engine === "off") throw new Error("AI motion engine is off — enable it in Admin settings.");
    const { video: clipBuf, engine: engLabel, model } = await generateMotionClip({
      image: imageBuf,
      mimeType: mime,
      prompt: motionPrompt,
      seconds: duration >= 10 ? 10 : 5,
    });
    // save the motion clip
    const motionDir = uploadPath("tmp", `itv_${Date.now()}`);
    await fs.mkdir(motionDir, { recursive: true });
    const clipPath = path.join(motionDir, "motion.mp4");
    await fs.writeFile(clipPath, clipBuf);

    // 3. (optional) voiceover from narration
    let audioUrl = "";
    let audioAbs = "";
    if (body.narration && body.narration.trim() && body.voice) {
      try {
        const { ttsBuffer } = await import("@/lib/ai/tts");
        const wav = await ttsBuffer(body.narration.slice(0, 1500), body.voice, 1.0);
        const audSave = await saveBuffer("audio", `itv_${Date.now()}.wav`, wav);
        audioUrl = audSave.url;
        audioAbs = audSave.abs;
      } catch (e) {
        console.error("[itv] voiceover failed, continuing without audio:", e instanceof Error ? e.message : e);
      }
    }

    // 4. if no narration audio, generate a silent audio track of the right duration
    //    (ffmpeg needs an audio stream for the standard render pipeline)
    if (!audioAbs) {
      const silentPath = path.join(motionDir, "silent.wav");
      await run(ffmpegBin(), ["-y", "-f", "lavfi", "-i", `anullsrc=channel_layout=mono:sample_rate=44100`, "-t", String(duration), silentPath], 15000, { label: "silent audio" });
      audioUrl = `/uploads/tmp/${path.basename(motionDir)}/silent.wav`;
      audioAbs = silentPath;
    }

    const realAudioDur = Math.max(2, await audioDuration(audioAbs).catch(() => duration));
    const finalDur = Math.max(duration, realAudioDur);

    // 5. create the video row + a single scene
    const script = await db.script.create({
      data: {
        userId: user.id,
        topic: title,
        language: "English",
        tone: "storytelling",
        duration: finalDur,
        version: 1,
        hook: title,
        scenes: JSON.stringify([{ sceneNumber: 1, narration: body.narration || "", visualPrompt: motionPrompt, caption: body.narration?.slice(0, 40) || "", motion: motionPrompt }]),
        cta: "",
        model: `image-to-video (${engLabel}/${model})`,
        warnings: "[]",
      },
    });
    const video = await db.video.create({
      data: {
        userId: user.id,
        scriptId: script.id,
        title,
        description: body.narration?.slice(0, 200) || motionPrompt.slice(0, 200),
        hashtags: "#shorts",
        tags: "",
        status: "RENDERING",
        statusMessage: `AI motion (${engLabel})`,
      },
    });
    videoId = video.id;
    await db.videoScene.create({
      data: {
        videoId: video.id,
        sceneNumber: 1,
        narration: body.narration || "",
        assetUrl: imgSave.url,
        audioUrl,
        caption: wantCaptions ? (body.narration?.slice(0, 40) || "") : "",
        motionPrompt,
        startTime: 0,
        endTime: finalDur,
      },
    });

    // 6. render: motion clip stretched to the full duration + audio + captions
    const result = await renderShort(
      [{ sceneNumber: 1, assetUrl: imgSave.url, audioUrl, caption: wantCaptions ? (body.narration?.slice(0, 40) || "") : "", motionClip: clipPath }],
      { captions: wantCaptions, watermark: false }
    );

    await db.video.update({
      where: { id: video.id },
      data: {
        status: "PENDING_APPROVAL",
        progress: 100,
        statusMessage: "Image-to-video ready",
        videoUrl: result.videoUrl,
        thumbnailUrl: result.thumbnailUrl,
        duration: result.duration,
        width: result.width,
        height: result.height,
        error: null,
      },
    });
    await logUsage(user.id, "video", "image-to-video", { units: 1, estimatedCost: 3 });

    // cleanup tmp
    void fs.rm(motionDir, { recursive: true, force: true }).catch(() => {});

    await audit(user, "video.image_to_video", "video", video.id);
    return ok({ videoId: video.id, videoUrl: result.videoUrl, thumbnailUrl: result.thumbnailUrl, duration: result.duration, engine: engLabel, model }, 201);
  } catch (e) {
    const msg = e instanceof Error ? e.message.slice(0, 300) : "Image-to-video failed";
    if (videoId) {
      await db.video.update({ where: { id: videoId }, data: { status: "FAILED", error: msg, statusMessage: "Failed" } }).catch(() => {});
    }
    await releaseCredits(user.id, 3, `Image-to-video failed — ${title}`, videoId || "itv").catch(() => {});
    throw new HttpError(500, msg);
  }
});
