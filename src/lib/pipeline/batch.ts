import { db } from "@/lib/db";
import { generateScript, generateMetadata } from "@/lib/engine/content";
import { generateVoiceoverForScenes } from "@/lib/pipeline/voice";
import { generateVisualsForScenes } from "@/lib/pipeline/visuals";
import { processRenderJob } from "@/lib/pipeline/jobs";
import { chargeCredits, logUsage } from "@/lib/usage";
import { notify } from "@/lib/notify";
import { releaseCredits } from "@/lib/usage";

/**
 * BATCH RENDER PIPELINE — turn an approved content idea into a finished MP4
 * in one shot, without the user having to click through 5 separate steps.
 *
 * Flow per idea:
 *   1. generate a structured scene-level script (with character consistency)
 *   2. generate per-scene voiceover audio
 *   3. generate per-scene visual images (z-ai image, 8-concurrent)
 *   4. create the Video row with scene rows
 *   5. queue a render job (fast zoom-pan by default)
 *   6. run the render inline (so the batch finishes in this process)
 *
 * Errors on one idea never stop the others — each idea is tried independently
 * and the batch returns a per-idea status array.
 *
 * Used by: POST /api/v1/ideas/batch-render
 */
export type BatchRenderResult = {
  ideaId: string;
  topic: string;
  status: "done" | "failed";
  videoId?: string;
  error?: string;
};

export async function renderIdeaToVideo(opts: {
  ideaId: string;
  userId: string;
  voice?: string;
  style?: string;
  motionMode?: "fast" | "cinematic";
}): Promise<BatchRenderResult> {
  const { ideaId, userId, voice = "g-kore", style = "cinematic", motionMode = "fast" } = opts;

  const idea = await db.contentIdea.findUnique({ where: { id: ideaId } });
  if (!idea || idea.userId !== userId) return { ideaId, topic: "", status: "failed", error: "Idea not found" };

  const profile = await db.userProfile.findUnique({ where: { userId } });
  const language = idea.language || profile?.language || "English";
  const tone = profile?.scriptStyle || "educational";
  const duration = idea.duration || 45;

  try {
    // 1. SCRIPT
    await chargeCredits(userId, "script", `Batch script — ${idea.topic}`);
    const spec = await generateScript({
      topic: idea.topic,
      language,
      tone,
      duration,
      audience: profile?.audience,
      niche: profile?.niche,
    });
    const script = await db.script.create({
      data: {
        ideaId: idea.id,
        userId,
        topic: idea.topic,
        language,
        tone,
        duration,
        version: 1 + (await db.script.count({ where: { userId, topic: idea.topic } })),
        hook: spec.hook,
        scenes: JSON.stringify(spec.scenes),
        cta: spec.cta,
        model: "glm",
        warnings: JSON.stringify(spec.warnings),
      },
    });

    // 2. VOICEOVER (per scene)
    const vo = await generateVoiceoverForScenes({
      narrations: spec.scenes.map((s) => s.narration),
      voice,
      speed: profile?.voiceSpeed || 1.0,
      concurrency: 3,
    });
    const voiceover = await db.voiceover.create({
      data: {
        scriptId: script.id,
        voiceId: voice,
        speed: profile?.voiceSpeed || 1.0,
        audioUrl: vo.fullAudioUrl,
        duration: vo.duration,
        sceneAudio: JSON.stringify(vo.sceneAudio),
        status: "READY",
      },
    });

    // 3. VISUALS (per scene, 8-concurrent)
    const { visuals, failures } = await generateVisualsForScenes({
      prompts: spec.scenes.map((s) => ({ sceneNumber: s.sceneNumber, visualPrompt: s.visualPrompt, narration: s.narration, caption: s.caption })),
      style,
      concurrency: 4,
      topic: idea.topic,
    });
    for (const v of visuals) {
      await db.mediaAsset.create({
        data: {
          userId,
          scriptId: script.id,
          type: "image",
          sceneNumber: v.sceneNumber,
          source: "generated",
          provider: "zai-image",
          assetUrl: v.url,
          prompt: v.prompt,
          metadata: JSON.stringify({ scriptTopic: idea.topic }),
        },
      });
    }
    if (visuals.length === 0) throw new Error(`All visuals failed: ${failures[0]?.error ?? "unknown"}`);

    // 4. CREATE VIDEO + scenes
    let meta = { title: idea.topic.slice(0, 100), description: idea.hook, hashtags: ["#shorts"], tags: [] as string[] };
    try {
      meta = await generateMetadata({ title: idea.topic, topic: `${idea.hook} ${spec.cta}`, language });
    } catch { /* keep defaults */ }

    const video = await db.video.create({
      data: {
        userId,
        scriptId: script.id,
        title: meta.title,
        description: meta.description,
        hashtags: meta.hashtags.join(" "),
        tags: meta.tags.join(","),
        status: "DRAFT",
        statusMessage: "Batch render queued",
        audioUrl: voiceover.audioUrl,
        duration: voiceover.duration,
      },
    });

    const audioByScene = new Map(vo.sceneAudio.map((s) => [s.sceneNumber, s]));
    const assetByScene = new Map<number, string>();
    for (const v of visuals) assetByScene.set(v.sceneNumber, v.url);

    let t = 0;
    for (const s of spec.scenes) {
      const a = audioByScene.get(s.sceneNumber);
      const start = t;
      const end = t + (a?.duration ?? 0);
      t = end;
      await db.videoScene.create({
        data: {
          videoId: video.id,
          sceneNumber: s.sceneNumber,
          narration: s.narration,
          assetUrl: assetByScene.get(s.sceneNumber) ?? "",
          audioUrl: a?.url ?? "",
          caption: s.caption,
          motionPrompt: s.motion || null,
          startTime: start,
          endTime: end,
        },
      });
    }

    // 5. QUEUE + RUN render job inline (so the batch finishes in this process)
    await chargeCredits(userId, "render", `Batch render — ${idea.topic}`);
    const job = await db.renderJob.create({
      data: { videoId: video.id, status: "QUEUED", motionMode },
    });
    // mark idea as USED
    await db.contentIdea.update({ where: { id: idea.id }, data: { status: "USED" } });

    // run the render (inline — the worker would also pick it up, but we want
    // the batch to finish within this call so the caller gets final status)
    await processRenderJob(job.id);

    const final = await db.video.findUnique({ where: { id: video.id }, select: { status: true, videoUrl: true } });
    if (final?.videoUrl) {
      await notify(userId, "batch_render_done", `Video ready: ${idea.topic}`, "Your batch-rendered Short is ready for review.", { videoId: video.id }, `videos:${video.id}`);
      return { ideaId, topic: idea.topic, status: "done", videoId: video.id };
    }
    return { ideaId, topic: idea.topic, status: "failed", error: "Render did not produce a video file" };
  } catch (e) {
    const msg = e instanceof Error ? e.message.slice(0, 200) : "Batch render failed";
    console.error(`[batch] idea ${idea.topic} failed: ${msg}`);
    await releaseCredits(userId, 3, `Batch render failed refund — ${idea.topic}`, ideaId).catch(() => {});
    return { ideaId, topic: idea.topic, status: "failed", error: msg };
  }
}

/**
 * Batch render multiple approved ideas into finished videos.
 * Runs ideas SEQUENTIALLY (one at a time) so render resources (CPU + AI motion
 * rate-limits) are not overwhelmed. Each idea is independent — one failure
 * never stops the rest.
 */
export async function batchRenderIdeas(opts: {
  ideaIds: string[];
  userId: string;
  voice?: string;
  style?: string;
  motionMode?: "fast" | "cinematic";
  onProgress?: (done: number, total: number, current: string) => void;
}): Promise<BatchRenderResult[]> {
  const { ideaIds, userId, voice, style, motionMode, onProgress } = opts;
  const results: BatchRenderResult[] = [];
  let done = 0;
  for (const id of ideaIds) {
    const idea = await db.contentIdea.findUnique({ where: { id }, select: { topic: true } });
    onProgress?.(done, ideaIds.length, idea?.topic || "...");
    const r = await renderIdeaToVideo({ ideaId: id, userId, voice, style, motionMode });
    results.push(r);
    done++;
    onProgress?.(done, ideaIds.length, r.topic);
  }
  return results;
}
