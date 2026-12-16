import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { requireUser, HttpError } from "@/lib/auth";
import { handler, ok, parseBody } from "@/lib/api";
import { chatJson } from "@/lib/ai/llm";
import { getGeminiTunables } from "@/lib/ai/config";
import { type SceneSpec, validateScript } from "@/lib/engine/content";
import { generateVoiceoverForScenes } from "@/lib/pipeline/voice";
import { generateVisualsForScenes } from "@/lib/pipeline/visuals";
import { isValidVoice } from "@/lib/ai/tts";
import { chargeCredits, logUsage, assertCanCreateVideo } from "@/lib/usage";
import { audit, notify } from "@/lib/notify";
import { z } from "zod";

/**
 * POST /api/v1/videos/text-to-video — ONE-SHOT "Text to Video".
 *
 * The user pastes a script (or any text), picks a video model + voice, and the
 * platform produces a render-ready Video in a single action — NO manual
 * step-by-step (Idea → Script → Voice → Visuals → Render) clicking:
 *   1. Structure the text into scenes (LLM, local split fallback)
 *   2. Generate the voiceover (Google Gemini TTS voices)
 *   3. Generate one vertical image per scene (z-ai / Pollinations)
 *   4. Assemble the Video + VideoScene rows (asset + audio per scene)
 * The selected `model` is stored on the Video and applied when the client
 * calls POST /api/v1/videos/[id]/render { model } right after.
 */

const schema = z.object({
  scriptText: z.string().min(30).max(20000),
  title: z.string().min(2).max(150).optional(),
  language: z.string().max(60).optional(),
  tone: z.enum(["educational", "storytelling", "commentary", "entertainment"]).optional(),
  voice: z.string().max(40),
  duration: z.number().int().min(15).max(600).optional(),
  model: z.string().max(120).optional(),
  style: z.enum(["cinematic", "realistic", "cartoon", "minimalist", "2d", "3d", "anime"]).optional(),
});

type StructuredScenes = { scenes: { narration: string; visualPrompt?: string; motion?: string; caption?: string }[] };

/** Deterministic scene split (fallback when the LLM is unavailable). */
function localSplitScenes(text: string): SceneSpec[] {
  const chunks: string[] = [];
  const paragraphs = text
    .split(/\n\s*\n|\n(?=[-•*]|\d+[.)]\s)/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  if (paragraphs.length > 1) {
    chunks.push(...paragraphs);
  } else {
    const sentences = text.match(/[^.!?]+[.!?]+(\s|$)/g) ?? [text];
    let cur = "";
    for (const s of sentences) {
      if ((cur + " " + s).trim().split(/\s+/).length > 34) {
        if (cur.trim()) chunks.push(cur.trim());
        cur = s;
      } else {
        cur = (cur + " " + s).trim();
      }
    }
    if (cur.trim()) chunks.push(cur.trim());
  }
  return chunks.slice(0, 40).map((narration, i) => ({
    sceneNumber: i + 1,
    narration,
    visualPrompt: "",
    motion: "",
    caption: narration.split(/\s+/).slice(0, 6).join(" "),
  }));
}

export const POST = handler(async (req: NextRequest) => {
  const user = await requireUser(req);
  const body = await parseBody(req, schema);
  if (!isValidVoice(body.voice)) throw new HttpError(400, `Unknown voice: ${body.voice}`);
  await assertCanCreateVideo(user.id);

  const profile = await db.userProfile.findUnique({ where: { userId: user.id } });
  const language = body.language || profile?.language || "English";
  const tone = body.tone || profile?.scriptStyle || "storytelling";
  const style = body.style || profile?.visualStyle || "cinematic";
  const words = body.scriptText.trim().split(/\s+/).length;
  const duration = Math.min(600, Math.max(15, body.duration ?? Math.round(words / 2.5)));
  const topic = (body.title || body.scriptText.replace(/\s+/g, " ").slice(0, 70)).trim();

  // 1) structure the script into scenes (charge script credits)
  await chargeCredits(user.id, "script", `Text-to-Video script — ${topic}`);
  let scenes: SceneSpec[] = [];
  let warnings: string[] = [];
  try {
    const tunables = await getGeminiTunables();
    const result = await chatJson<StructuredScenes>(
      [
        {
          role: "assistant",
          content:
            "You structure a user's video script into scenes WITHOUT changing their words. " +
            "Split into 3-30 scene-sized narration chunks (1-3 short spoken sentences each). " +
            "Preserve the user's wording — only remove markdown and fix obvious typos. " +
            "For each scene write a detailed vertical 9:16 visualPrompt and a cinematic motion direction. " +
            "Respond ONLY with valid JSON.",
        },
        {
          role: "user",
          content: `Structure this ${language} script (tone: ${tone}) into scenes.

USER SCRIPT (do not rewrite the narration, only split it):
"""
${body.scriptText}
"""

Respond with JSON only:
{ "scenes": [ { "narration": "user's words", "visualPrompt": "...", "motion": "...", "caption": "max 8 words" } ] }`,
        },
      ],
      { retries: 2, temperature: Math.min(tunables.temperature, 0.6), minTokens: Math.min(16384, words * 4 + 500) }
    );
    scenes = (result.scenes || [])
      .map((s, i) => ({
        sceneNumber: i + 1,
        narration: String(s.narration || "").trim(),
        visualPrompt: String(s.visualPrompt || "").trim(),
        motion: String(s.motion || "").trim().slice(0, 300),
        caption: String(s.caption || "").trim().slice(0, 60),
      }))
      .filter((s) => s.narration);
  } catch (e) {
    console.error("[text-to-video] LLM structuring failed, using local split:", e instanceof Error ? e.message : e);
  }
  if (scenes.length === 0) {
    scenes = localSplitScenes(body.scriptText);
    warnings.push("Structured locally (AI structuring unavailable) — narration preserved.");
  }
  warnings = [...warnings, ...validateScript({ scenes, duration })];
  if (scenes.length === 0) throw new HttpError(400, "Could not derive any scenes from the text");

  // 2) persist the Script (approved — goes straight to render)
  const script = await db.script.create({
    data: {
      userId: user.id,
      topic,
      language,
      tone,
      duration,
      version: 1,
      hook: scenes[0]?.narration.slice(0, 300) ?? "",
      scenes: JSON.stringify(scenes),
      cta: scenes[scenes.length - 1]?.narration.slice(0, 300) ?? "",
      status: "APPROVED",
      model: "text-to-video",
      warnings: JSON.stringify([...new Set(warnings)]),
    },
  });

  // 3) + 4) voiceover AND scene visuals IN PARALLEL.
  // Both depend only on `scenes` (not on each other), so running them
  // concurrently roughly HALVES the generate time (the old sequential flow
  // waited for the full voiceover to finish before starting image gen).
  await chargeCredits(user.id, "voiceover", `Text-to-Video voiceover — ${topic}`);
  await chargeCredits(user.id, "visual_per_scene", `Text-to-Video visuals — ${topic}`, script.id, scenes.length);
  const visualPrompts = scenes.map((s) => ({
    sceneNumber: s.sceneNumber,
    visualPrompt: s.visualPrompt || s.narration.slice(0, 160),
    narration: s.narration,
    caption: s.caption,
  }));

  let vo: { fullAudioUrl: string; duration: number; sceneAudio: { sceneNumber: number; url: string; duration: number }[] };
  let visuals: { sceneNumber: number; url: string; prompt: string; bytes: number }[] = [];
  let visualsFailed = false;
  let voiceoverFailed = false;

  await Promise.all([
    (async () => {
      try {
        vo = await generateVoiceoverForScenes({ narrations: scenes.map((s) => s.narration), voice: body.voice, speed: 1.0 });
      } catch (e) {
        voiceoverFailed = true;
        console.error("[text-to-video] voiceover failed:", e instanceof Error ? e.message : e);
        throw e;
      }
    })(),
    (async () => {
      try {
        const res = await generateVisualsForScenes({ prompts: visualPrompts, style, concurrency: 4, topic });
        visuals = res.visuals;
        // persist each visual asset (fire-and-forget but awaited so failures surface)
        for (const v of visuals) {
          await db.mediaAsset.create({
            data: {
              userId: user.id,
              scriptId: script.id,
              type: "image",
              sceneNumber: v.sceneNumber,
              source: "generated",
              provider: "zai-image",
              assetUrl: v.url,
              prompt: v.prompt,
              metadata: JSON.stringify({ scriptTopic: topic }),
            },
          });
        }
      } catch (e) {
        visualsFailed = true;
        console.error("[text-to-video] visuals failed:", e instanceof Error ? e.message : e);
      }
    })(),
  ]);

  if (voiceoverFailed) throw new HttpError(502, "Voiceover generation failed — try again (the TTS provider may be busy)");
  if (visuals.length === 0) {
    throw new HttpError(502, "Scene image generation failed — try again (the image provider may be busy)");
  }

  // persist the voiceover record (kept out of the parallel block so a DB write
  // failure doesn't fail the generation that already succeeded)
  const voiceover = await db.voiceover.create({
    data: {
      scriptId: script.id,
      provider: "gemini-tts",
      voiceId: body.voice,
      speed: 1.0,
      audioUrl: vo.fullAudioUrl,
      duration: vo.duration,
      cost: 4,
      status: "READY",
      sceneAudio: JSON.stringify(vo.sceneAudio),
    },
  });

  // 5) assemble the Video + scenes
  const video = await db.video.create({
    data: {
      userId: user.id,
      scriptId: script.id,
      title: topic.slice(0, 100),
      description: scenes[0]?.narration.slice(0, 300) ?? topic,
      hashtags: ["#shorts", "#ai"].join(" "),
      tags: ["text-to-video", "shorts"].join(","),
      status: "DRAFT",
      statusMessage: "Ready to render — click Generate to start",
      audioUrl: vo.fullAudioUrl,
      duration: vo.duration,
    },
  });

  const audioByScene = new Map(vo.sceneAudio.map((a) => [a.sceneNumber, a]));
  const assetByScene = new Map(visuals.map((v) => [v.sceneNumber, v.url]));
  let t = 0;
  for (const s of scenes) {
    const a = audioByScene.get(s.sceneNumber);
    const start = t;
    const end = t + (a?.duration ?? 0);
    t = end;
    await db.videoScene.create({
      data: {
        videoId: video.id,
        sceneNumber: s.sceneNumber,
        narration: s.narration,
        assetUrl: assetByScene.get(s.sceneNumber) ?? visuals[0].url,
        audioUrl: a?.url ?? "",
        caption: s.caption,
        motionPrompt: s.motion,
        startTime: start,
        endTime: end,
      },
    });
  }

  await logUsage(user.id, "llm", "text-to-video", { estimatedCost: 6 + scenes.length });
  await audit(user, "video.text_to_video", "video", video.id);
  await notify(
    user.id,
    "render_started",
    `Text-to-Video ready: ${topic}`,
    "Your script was structured, narrated and visualised — click Generate to render the final video.",
    { videoId: video.id },
    `videos:${video.id}`
  );

  return ok({ video, script, voiceover, model: body.model || "auto" }, 201);
});
