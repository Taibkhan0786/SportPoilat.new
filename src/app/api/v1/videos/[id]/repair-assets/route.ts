import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { requireUser, HttpError } from "@/lib/auth";
import { handler, ok } from "@/lib/api";
import { chargeCredits } from "@/lib/usage";
import { generateVoiceoverForScenes } from "@/lib/pipeline/voice";
import { generateVisualsForScenes } from "@/lib/pipeline/visuals";
import { safeJsonParse } from "@/lib/api";
import { audit } from "@/lib/notify";

/**
 * POST /api/v1/videos/[id]/repair-assets — rebuild the scene images + voiceover
 * for an existing video whose assets were deleted from disk (the "Clear Cache"
 * / "Reset All Media" case). The video's scenes row already hold narration +
 * visual prompts, so we can regenerate BOTH in parallel without re-running the
 * LLM script step.
 *
 * Body: { voice?: string } — the TTS voice to use (defaults to the profile voice).
 *
 * After this returns, the scenes' assetUrl + audioUrl point at fresh files on
 * disk, and the user can click "Render" again.
 */
export const POST = handler(async (req: NextRequest, ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const body = await req.json().catch(() => ({})) as { voice?: string };

  const video = await db.video.findUnique({
    where: { id },
    include: { scenes: { orderBy: { sceneNumber: "asc" } }, script: true },
  });
  if (!video || video.userId !== user.id) throw new HttpError(404, "Video not found");
  if (!video.script) throw new HttpError(400, "Video has no script — cannot repair");

  // charge credits for the rebuild (visuals per scene + one voiceover)
  const sceneCount = video.scenes.length;
  await chargeCredits(user.id, "visual_per_scene", `Repair visuals — ${video.title}`, video.scriptId ?? undefined, sceneCount);
  await chargeCredits(user.id, "voiceover", `Repair voiceover — ${video.title}`);

  // pull the per-scene prompts + narration from the script's stored scenes
  const scriptScenes = safeJsonParse<{ sceneNumber: number; narration: string; visualPrompt: string; caption?: string }[]>(
    video.script.scenes,
    []
  );
  if (scriptScenes.length === 0) throw new HttpError(400, "Script has no scenes — cannot repair");

  const profile = await db.userProfile.findUnique({ where: { userId: user.id } });
  const voice = body.voice || profile?.voiceId || "tongtong";

  // regenerate voice + visuals in parallel (same speed win as text-to-video)
  const visualPrompts = scriptScenes.map((s) => ({
    sceneNumber: s.sceneNumber,
    visualPrompt: s.visualPrompt || s.narration.slice(0, 160),
    narration: s.narration,
    caption: s.caption ?? "",
  }));

  let vo: { fullAudioUrl: string; duration: number; sceneAudio: { sceneNumber: number; url: string; duration: number }[] };
  let visuals: { sceneNumber: number; url: string; prompt: string; bytes: number }[];

  const [voResult, visResult] = await Promise.allSettled([
    generateVoiceoverForScenes({ narrations: scriptScenes.map((s) => s.narration), voice, speed: 1.0 }),
    generateVisualsForScenes({ prompts: visualPrompts, style: "cinematic", concurrency: 4, topic: video.script.topic }),
  ]);

  if (voResult.status === "rejected") {
    throw new HttpError(502, `Voiceover rebuild failed: ${voResult.reason instanceof Error ? voResult.reason.message.slice(0, 140) : voResult.reason}`);
  }
  if (visResult.status === "rejected" || visResult.value.visuals.length === 0) {
    throw new HttpError(502, "Visual rebuild failed — the image provider may be busy. Try again in a moment.");
  }
  vo = voResult.value;
  visuals = visResult.value.visuals;

  // persist the rebuilt voiceover record
  await db.voiceover.create({
    data: {
      scriptId: video.script.id,
      provider: "gemini-tts",
      voiceId: voice,
      speed: 1.0,
      audioUrl: vo.fullAudioUrl,
      duration: vo.duration,
      cost: 4,
      status: "READY",
      sceneAudio: JSON.stringify(vo.sceneAudio),
    },
  });

  // persist rebuilt visual assets + re-link every scene's assetUrl + audioUrl
  const audioByScene = new Map(vo.sceneAudio.map((a) => [a.sceneNumber, a]));
  const assetByScene = new Map(visuals.map((v) => [v.sceneNumber, v.url]));
  for (const v of visuals) {
    await db.mediaAsset.create({
      data: {
        userId: user.id,
        scriptId: video.script.id,
        type: "image",
        sceneNumber: v.sceneNumber,
        source: "generated",
        provider: "zai-image",
        assetUrl: v.url,
        prompt: v.prompt,
        metadata: JSON.stringify({ repaired: true, scriptTopic: video.script.topic }),
      },
    });
  }
  for (const s of video.scenes) {
    const audio = audioByScene.get(s.sceneNumber);
    const asset = assetByScene.get(s.sceneNumber);
    await db.videoScene.update({
      where: { id: s.id },
      data: {
        assetUrl: asset ?? s.assetUrl,
        audioUrl: audio?.url ?? s.audioUrl,
      },
    });
  }

  // update the video's master audio + reset state so the user can render
  await db.video.update({
    where: { id: video.id },
    data: {
      audioUrl: vo.fullAudioUrl,
      duration: vo.duration,
      status: "DRAFT",
      statusMessage: "Assets repaired — ready to render",
      progress: 0,
      error: null,
    },
  });

  await audit(user, "video.repair_assets", "video", video.id, { scenes: sceneCount });
  return ok({ repaired: true, scenes: sceneCount, message: "Visuals + voiceover rebuilt. You can render now." });
});
