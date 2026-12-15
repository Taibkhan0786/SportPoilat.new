import { generateImageFile } from "@/lib/ai/image";
import { db } from "@/lib/db";
import { logUsage, releaseCredits } from "@/lib/usage";

export type SceneVisual = { sceneNumber: number; url: string; prompt: string; bytes: number };

const styleDirective = (style: string) =>
  style === "cartoon"
    ? "colorful 3D cartoon illustration style, vibrant, playful, high detail"
    : style === "realistic"
      ? "photorealistic, professional photography, natural lighting, shallow depth of field, ultra sharp focus, professional color grading, high resolution"
      : style === "minimalist"
        ? "minimalist flat design, clean composition, generous negative space"
        : style === "2d"
          ? "flat 2D animation style, bold clean vector illustration, vibrant cel-shaded colors, clean linework, professional motion-graphic look"
          : style === "3d"
            ? "high-quality 3D rendered CGI, Pixar-quality character modeling, soft global illumination, subsurface scattering skin, cinematic 3D animation still"
            : style === "anime"
              ? "anime style illustration, cel-shaded, expressive eyes, clean line art, vibrant colors, Japanese animation aesthetic"
              : "cinematic film still, dramatic lighting with rim light and atmospheric haze, shallow depth of field, anamorphic lens flare, professional color grading, rich film grain, photorealistic detail, strong character presence with expressive face and body language, dynamic composition with depth and parallax-ready foreground, ultra sharp subject, high detail";

/**
 * Generate one vertical image per scene from its visual prompt (PRD §6.8).
 * TWO-PASS so EVERY scene gets its image:
 *   Pass 1: bounded concurrency (4) — fast but stays under z-ai rate-limits so
 *           the Pollinations fallback (which can 402 under bursts) is rarely hit.
 *   Pass 2: every failed scene is retried SEQUENTIALLY (concurrency 1) with
 *           fresh backoff — recovers almost all stragglers. The job only reports
 *           a scene as failed when both passes fail.
 */
export async function generateVisualsForScenes(opts: {
  prompts: { sceneNumber: number; visualPrompt: string; narration?: string; caption?: string }[];
  style: string;
  topic?: string;
  concurrency?: number;
  onProgress?: (pct: number, stage: string, created: number, failed: number) => void;
}): Promise<{ visuals: SceneVisual[]; failures: { sceneNumber: number; error: string }[] }> {
  const { prompts, style, topic, onProgress, concurrency = 4 } = opts;
  const directive = styleDirective(style);

  const visuals: SceneVisual[] = [];
  let failures: { sceneNumber: number; error: string }[] = [];

  const done = (pctDone: number) => {
    try {
      onProgress?.(
        Math.round((pctDone / prompts.length) * 100),
        `Generating visual ${pctDone}/${prompts.length}`,
        visuals.length,
        prompts.length - pctDone < 0 ? 0 : pctDone - visuals.length
      );
    } catch {
      /* ignore */
    }
  };

  // FIX: fold the scene NARRATION (what the scene actually depicts) into the image
  // prompt so visuals match the script. Previously only `visualPrompt` was used, so
  // stills drifted from the narration/caption — the #1 reported visual/script mismatch.
  // The motion pipeline (veo.ts buildMotionPrompt) already did this; now stills do too.
  //
  // The SUBJECT (what to actually draw) goes FIRST and most emphatic — image models
  // weight the opening of the prompt most heavily, so leading with narration ensures
  // the on-screen image shows what the scene is about instead of generic filler.
  // `topic` (the video's overall subject) is injected as anchoring context so every
  // scene stays on-topic even when narration is short.
  const topicCtx = topic?.trim() ? ` This is for a video about: "${topic.trim().slice(0, 160)}".` : "";
  const buildPrompt = (p: { visualPrompt: string; narration?: string; caption?: string }) => {
    const narration = p.narration?.trim();
    const visual = p.visualPrompt?.trim();
    const subject = narration
      ? `EXACT SCENE TO DEPICT (most important — draw exactly this): ${narration.slice(0, 300)}`
      : visual
        ? `EXACT SCENE TO DEPICT (most important — draw exactly this): ${visual.slice(0, 300)}`
        : "";
    const direction = visual && narration ? ` Additional visual direction: ${visual.slice(0, 180)}.` : "";
    const captionCtx = p.caption?.trim() ? ` On-screen caption context: "${p.caption.trim().slice(0, 100)}".` : "";
    return `${subject}${topicCtx}${direction}${captionCtx} ${directive}, vertical 9:16 cinematic composition, no text in image, no watermarks, no logos.`;
  };

  const runScene = async (p: { sceneNumber: number; visualPrompt: string; narration?: string; caption?: string }) => {
    const img = await generateImageFile(buildPrompt(p), { size: "768x1344", prefix: "scene", retries: 3 });
    visuals.push({ sceneNumber: p.sceneNumber, url: img.url, prompt: buildPrompt(p), bytes: img.bytes });
  };

  // ---- PASS 1: fast concurrent generation ----
  const todo = prompts.filter((p) => p.visualPrompt);
  failures.push(...prompts.filter((p) => !p.visualPrompt).map((p) => ({ sceneNumber: p.sceneNumber, error: "Missing visual prompt" })));

  let doneCount = 0;
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, todo.length) }, async () => {
    while (cursor < todo.length) {
      const p = todo[cursor++];
      try {
        await runScene(p);
      } catch (e) {
        failures.push({
          sceneNumber: p.sceneNumber,
          error: e instanceof Error ? e.message.slice(0, 200) : "Image generation failed",
        });
      }
      doneCount++;
      done(doneCount);
    }
  });
  await Promise.all(workers);

  // ---- PASS 2: gentle sequential retry for every scene that failed ----
  const missing = prompts.filter(
    (p) => p.visualPrompt && !visuals.some((v) => v.sceneNumber === p.sceneNumber)
  );
  if (missing.length > 0) {
    console.error(`[visuals] pass 2: retrying ${missing.length} failed scene(s) sequentially`);
    for (const p of missing) {
      await new Promise((r) => setTimeout(r, 1000)); // short cool down after the burst
      try {
        await runScene(p);
        failures = failures.filter((f) => f.sceneNumber !== p.sceneNumber);
        console.error(`[visuals] pass 2 recovered scene ${p.sceneNumber}`);
      } catch (e) {
        const msg = e instanceof Error ? e.message.slice(0, 160) : "Image generation failed";
        failures = failures.filter((f) => f.sceneNumber !== p.sceneNumber);
        failures.push({ sceneNumber: p.sceneNumber, error: msg });
        console.error(`[visuals] pass 2 could not recover scene ${p.sceneNumber}: ${msg}`);
      }
      doneCount++;
      done(doneCount);
    }
  }

  // ---- PASS 3: final aggressive retry — every still-missing scene retried with
  // a longer backoff and more attempts. This catches the last few stragglers
  // that failed both passes (transient provider outages). Never leaves a scene
  // without an image unless it has failed 5+ times across all passes.
  const stillMissing = prompts.filter(
    (p) => p.visualPrompt && !visuals.some((v) => v.sceneNumber === p.sceneNumber)
  );
  if (stillMissing.length > 0) {
    console.error(`[visuals] pass 3: final retry for ${stillMissing.length} stubborn scene(s)`);
    for (const p of stillMissing) {
      let recovered = false;
      for (let attempt = 1; attempt <= 3 && !recovered; attempt++) {
        await new Promise((r) => setTimeout(r, 2000 * attempt)); // escalating backoff
        try {
          await runScene(p);
          failures = failures.filter((f) => f.sceneNumber !== p.sceneNumber);
          console.error(`[visuals] pass 3 recovered scene ${p.sceneNumber} on attempt ${attempt}`);
          recovered = true;
        } catch (e) {
          const msg = e instanceof Error ? e.message.slice(0, 160) : "Image generation failed";
          console.error(`[visuals] pass 3 scene ${p.sceneNumber} attempt ${attempt} failed: ${msg}`);
          if (attempt === 3) {
            failures = failures.filter((f) => f.sceneNumber !== p.sceneNumber);
            failures.push({ sceneNumber: p.sceneNumber, error: msg });
          }
        }
      }
    }
  }

  if (visuals.length === 0 && failures.length > 0) {
    throw new Error(`All scene visuals failed: ${failures[0].error}`);
  }
  return { visuals, failures };
}

/** Refund helper for failed visual jobs. */
async function refundVisualJob(userId: string, scenes: number, topic: string, scriptId: string) {
  const credits = scenes * 1.5;
  await releaseCredits(userId, credits, `Visuals failed refund — ${topic}`, scriptId);
}

/**
 * Background processor for async VisualJobs.
 * Runs outside the HTTP request (fire-and-forget from the API route), updates
 * progress in the DB so the client can poll GET /api/v1/visuals/status.
 */
export async function processVisualJob(jobId: string): Promise<void> {
  const job = await db.visualJob.findUnique({ where: { id: jobId }, include: { script: true } });
  if (!job || job.status === "RUNNING" || job.status === "DONE") return;

  const targets = JSON.parse(job.sceneNumbers || "[]") as number[];
  const allScenes = JSON.parse(job.script.scenes || "[]") as {
    sceneNumber: number;
    visualPrompt: string;
    narration?: string;
    caption?: string;
  }[];
  const scoped = targets.length ? allScenes.filter((s) => targets.includes(s.sceneNumber)) : allScenes;

  await db.visualJob.update({
    where: { id: job.id },
    data: { status: "RUNNING", startedAt: new Date(), stage: "Starting", totalScenes: scoped.length },
  });

  try {
    const { visuals, failures } = await generateVisualsForScenes({
      prompts: scoped.map((s) => ({ sceneNumber: s.sceneNumber, visualPrompt: s.visualPrompt, narration: s.narration, caption: s.caption })),
      style: job.style,
      concurrency: 4,
      onProgress: (pct, stage, created, failed) => {
        db.visualJob
          .update({ where: { id: job.id }, data: { progress: pct, stage, createdCount: created, failedCount: failed } })
          .catch(() => {});
      },
    });

    for (const v of visuals) {
      await db.mediaAsset.create({
        data: {
          userId: job.userId,
          scriptId: job.scriptId,
          type: "image",
          sceneNumber: v.sceneNumber,
          source: "generated",
          provider: "zai-image",
          assetUrl: v.url,
          prompt: v.prompt,
          metadata: JSON.stringify({ scriptTopic: job.script.topic, jobId: job.id }),
        },
      });
    }

    await db.visualJob.update({
      where: { id: job.id },
      data: {
        status: "DONE",
        progress: 100,
        stage: "Visuals ready",
        createdCount: visuals.length,
        failedCount: failures.length,
        completedAt: new Date(),
      },
    });
    await logUsage(job.userId, "image", "visual", { units: visuals.length, estimatedCost: visuals.length * 1.5 });

    // All scenes failed -> refund; partial failure -> keep charge for successes
    if (visuals.length === 0) {
      await refundVisualJob(job.userId, scoped.length, job.script.topic, job.scriptId);
      await db.visualJob.update({
        where: { id: job.id },
        data: { status: "FAILED", error: failures[0]?.error ?? "All scene visuals failed" },
      });
    }
  } catch (e) {
    await db.visualJob.update({
      where: { id: job.id },
      data: {
        status: "FAILED",
        error: e instanceof Error ? e.message.slice(0, 300) : "Visual generation failed",
        completedAt: new Date(),
      },
    });
    await refundVisualJob(job.userId, scoped.length, job.script.topic, job.scriptId);
  }
}
