import { getAiSetting, getFalKey, getFalModel, getReplicateKey, getReplicateModel } from "./config";
import { generateVeoClip } from "./veo";
import { getOrderedKeys } from "./keyPool";
import { engineForModel } from "./models";

/**
 * AI MOTION ENGINES — turn each scene still into a REAL cinematic clip
 * (Flow-AI style) instead of the static Ken-Burns zoom.
 *
 * Chain (admin-selectable via /admin -> API & Integrations -> Video motion):
 *   auto : z-ai video (CogVideoX, free, sandbox) -> fal.ai (Kling/Veo/Hailuo,
 *          paid FAL key) -> Replicate (SVD/LTX/CogVideoX, paid) -> Google Veo
 *          (billing-enabled Gemini pool) -> zoom fallback
 *   zai / fal / replicate / veo : force one engine
 *   off : always use the built-in cinematic zoom-pan
 *
 * Every function returns raw MP4 bytes; the render pipeline stretches/pads
 * the clip to the scene audio length (render.ts motion-clip path).
 */

export type MotionEngineSetting = "auto" | "zai" | "fal" | "replicate" | "veo" | "off";

export type MotionResult = { video: Buffer; engine: string; model: string };

export async function getMotionEngine(): Promise<MotionEngineSetting> {
  const v = (await getAiSetting("motion_engine").catch(() => null))?.trim();
  return v === "zai" || v === "fal" || v === "replicate" || v === "veo" || v === "off" ? v : "auto";
}

/* ------------------------------------------------------------------ */
/* Engine 1: z-ai video (CogVideoX — free, no key on configured hosts) */
/* ------------------------------------------------------------------ */

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Download an MP4 from a URL (height-capped to keep memory sane). */
async function downloadVideo(url: string): Promise<Buffer> {
  const res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`video download ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 10_000) throw new Error("video download returned tiny/empty file");
  return buf;
}

/** CogVideoX image-to-video via the z-ai SDK (async task + polling). */
export async function zaiVideoClip(opts: {
  image: Buffer;
  mimeType: string;
  prompt: string;
  seconds?: number;
  maxWaitMs?: number;
  log?: (m: string) => void;
}): Promise<{ video: Buffer; model: string }> {
  const { image, mimeType, prompt, seconds = 5, maxWaitMs = 4 * 60_000, log = (m) => console.error(m) } = opts;
  const { getZAI } = await import("./llm");
  const zai = await getZAI();
  const dataUri = `data:${mimeType};base64,${image.toString("base64")}`;

  const task = await zai.video.generations.create({
    prompt: prompt.slice(0, 1500),
    image_url: dataUri,
    quality: "speed",
    with_audio: false,
    size: "720x1280",
    fps: 30,
    duration: seconds >= 10 ? 10 : 5,
  });
  log(`[motion] z-ai task ${task.id} queued (${task.task_status})`);

  const t0 = Date.now();
  let url = "";
  while (Date.now() - t0 < maxWaitMs) {
    await sleep(4000);
    let result;
    try {
      result = await zai.async.result.query(task.id);
    } catch {
      continue; // transient polling hiccup — keep waiting
    }
    if (result.task_status === "SUCCESS") {
      const r = result as { video_result?: { url: string }[]; video_url?: string; url?: string; video?: string };
      url = r.video_result?.[0]?.url || r.video_url || r.url || r.video || "";
      break;
    }
    if (result.task_status === "FAIL") throw new Error("z-ai video task failed");
  }
  if (!url) throw new Error(`z-ai video timed out after ${Math.round(maxWaitMs / 1000)}s`);
  const video = await downloadVideo(url);
  return { video, model: "cogvideox" };
}

/* ------------------------------------------------------------------ */
/* Engine 2: fal.ai (one paid key -> Kling / Veo3 / Hailuo / Luma…)    */
/* ------------------------------------------------------------------ */

export const FAL_MODELS = [
  { id: "fal-ai/kling-video/v2.1/standard/image-to-video", label: "Kling 2.1 Standard — best value (~$0.25/clip)" },
  { id: "fal-ai/kling-video/v2.1/pro/image-to-video", label: "Kling 2.1 Pro — top quality (~$0.55/clip)" },
  { id: "fal-ai/minimax/hailuo-02/standard/image-to-video", label: "Hailuo 02 Standard — fast & expressive" },
  { id: "fal-ai/veo3/image-to-video", label: "Veo 3 (via fal) — Google Flow-quality" },
] as const;

export const FAL_DEFAULT_MODEL = FAL_MODELS[0].id;

function extractFalVideoUrl(payload: unknown): string {
  const p = payload as {
    video?: { url?: string } | string;
    videos?: { url?: string }[];
    video_url?: string;
    url?: string;
  };
  if (typeof p.video === "string") return p.video;
  if (p.video && typeof p.video === "object" && p.video.url) return p.video.url;
  if (p.videos?.[0]?.url) return p.videos[0].url;
  if (p.video_url) return p.video_url;
  if (p.url) return p.url;
  return "";
}

/** fal.ai queue API — POST task, poll status, fetch result, download MP4. */
export async function falVideoClip(opts: {
  image: Buffer;
  mimeType: string;
  prompt: string;
  seconds?: number;
  maxWaitMs?: number;
  model?: string;
  log?: (m: string) => void;
}): Promise<{ video: Buffer; model: string }> {
  const { image, mimeType, prompt, seconds = 5, maxWaitMs = 3 * 60_000, log = (m) => console.error(m) } = opts;
  const key = (await getFalKey())?.trim().replace(/^["']|["']$/g, "");
  if (!key) throw new Error("fal.ai: no FAL key configured");
  // Per-job model (user-selected) wins over the admin default.
  const model = ((opts.model?.trim() || (await getFalModel())?.trim()) || FAL_DEFAULT_MODEL).replace(/^\/+|\/+$/g, "");
  const dataUri = `data:${mimeType};base64,${image.toString("base64")}`;

  // Kling image-to-video takes duration "5"|"10" (string); other models ignore unknown fields gracefully — but
  // to stay safe we only send duration for kling-family models.
  const body: Record<string, unknown> = { prompt: prompt.slice(0, 1500), image_url: dataUri };
  if (model.includes("kling")) body.duration = seconds >= 10 ? "10" : "5";

  const headers = { Authorization: `Key ${key}`, "Content-Type": "application/json" };
  const submit = await fetch(`https://queue.fal.run/${model}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  if (!submit.ok) {
    const t = (await submit.text().catch(() => "")).slice(0, 250);
    throw new Error(`fal.ai ${submit.status}: ${t}`);
  }
  const queued = (await submit.json()) as { request_id?: string; status_url?: string; response_url?: string };
  if (!queued.status_url) throw new Error("fal.ai: no status_url in response");
  log(`[motion] fal task ${queued.request_id ?? "?"} queued (${model})`);

  const t0 = Date.now();
  let resultUrl = "";
  while (Date.now() - t0 < maxWaitMs) {
    await sleep(6000);
    let status: { status?: string; response_url?: string };
    try {
      const r = await fetch(queued.status_url, { headers, signal: AbortSignal.timeout(30_000) });
      if (r.status === 401 || r.status === 403) throw new Error("fal.ai: invalid FAL key");
      if (!r.ok) continue;
      status = await r.json();
    } catch (e) {
      if (e instanceof Error && e.message.startsWith("fal.ai: invalid")) throw e;
      continue;
    }
    if (status.status === "COMPLETED") {
      resultUrl = status.response_url ?? queued.response_url ?? "";
      break;
    }
  }
  if (!resultUrl) throw new Error(`fal.ai timed out after ${Math.round(maxWaitMs / 1000)}s`);

  const final = await fetch(resultUrl, { headers, signal: AbortSignal.timeout(60_000) });
  if (!final.ok) throw new Error(`fal.ai result fetch ${final.status}`);
  const payload = (await final.json()) as unknown;
  const videoUrl = extractFalVideoUrl(payload);
  if (!videoUrl) throw new Error("fal.ai: no video url in result payload");
  const video = await downloadVideo(videoUrl);
  return { video, model };
}

/* ------------------------------------------------------------------ */
/* Engine 3: Replicate (SVD / LTX Video / CogVideoX — one paid token)  */
/* ------------------------------------------------------------------ */

export const REPLICATE_MODELS = [
  { id: "stability-ai/stable-video-diffusion", label: "Stable Video Diffusion — fast, smooth motion" },
  { id: "lightricks/ltx-video", label: "LTX Video — high quality, efficient" },
  { id: "chenxwh/cogvideox", label: "CogVideoX — open-source, expressive" },
  { id: "camenduru/liveportrait", label: "LivePortrait — face animation (portrait photos)" },
] as const;

export const REPLICATE_DEFAULT_MODEL = REPLICATE_MODELS[0].id;

/** Extract the output video URL from a Replicate prediction response. */
function extractReplicateVideoUrl(payload: unknown): string {
  const p = payload as { output?: string | string[] };
  if (typeof p.output === "string") return p.output;
  if (Array.isArray(p.output) && p.output.length > 0) return p.output[0];
  return "";
}

/**
 * Replicate image-to-video — submit a prediction, poll until complete, fetch MP4.
 * Uses the Replicate REST API (no SDK needed). Works with any image-to-video
 * model on Replicate (SVD, LTX Video, CogVideoX, LivePortrait…).
 */
export async function replicateVideoClip(opts: {
  image: Buffer;
  mimeType: string;
  prompt: string;
  seconds?: number;
  maxWaitMs?: number;
  model?: string;
  log?: (m: string) => void;
}): Promise<{ video: Buffer; model: string }> {
  const { image, mimeType, prompt, seconds = 5, maxWaitMs = 4 * 60_000, log = (m) => console.error(m) } = opts;
  const token = (await getReplicateKey())?.trim().replace(/^["']|["']$/g, "");
  if (!token) throw new Error("Replicate: no API token configured");
  // Per-job model (user-selected) wins over the admin default.
  const model = ((opts.model?.trim() || (await getReplicateModel())?.trim()) || REPLICATE_DEFAULT_MODEL).replace(/^\/+|\/+$/g, "");

  // Replicate predictions need input images as data URIs (or hosted URLs).
  // data URIs work for all image-to-video models.
  const dataUri = `data:${mimeType};base64,${image.toString("base64")}`;

  // Build the input payload — different models accept different fields, but
  // `image` (or `cond_image`) + `prompt` covers the common image-to-video
  // models. SVD uses `motion_bucket_id` instead of prompt; we still send prompt
  // (ignored gracefully) so one code path works for all.
  const input: Record<string, unknown> = {
    image: dataUri,
    prompt: prompt.slice(0, 1200),
  };
  // SVD-specific tuning (harmless for other models — they ignore unknown fields)
  if (model.includes("stable-video-diffusion")) {
    input.frames_per_second = 30;
    input.motion_bucket_id = 127;
    input.cond_aug = 0.02;
  }

  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
    Prefer: "wait=0", // async — we poll manually
  };

  // 1) create the prediction
  const submit = await fetch("https://api.replicate.com/v1/predictions", {
    method: "POST",
    headers,
    body: JSON.stringify({ version: model.includes("/") && !model.startsWith("ad5") ? undefined : model, model: model.includes("/") ? model : undefined, input }),
    signal: AbortSignal.timeout(60_000),
  });
  // Replicate's newer "models" endpoint accepts { model, input } directly.
  let prediction: { id?: string; urls?: { get?: string }; status?: string; error?: string };
  if (!submit.ok) {
    // fall back to the models endpoint format
    const retry = await fetch("https://api.replicate.com/v1/models/" + model + "/predictions", {
      method: "POST",
      headers,
      body: JSON.stringify({ input }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!retry.ok) {
      const t = (await retry.text().catch(() => "")).slice(0, 250);
      throw new Error(`Replicate ${retry.status}: ${t}`);
    }
    prediction = await retry.json();
  } else {
    prediction = await submit.json();
  }
  const pollUrl = prediction.urls?.get ?? `https://api.replicate.com/v1/predictions/${prediction.id}`;
  if (!prediction.id && !pollUrl) throw new Error("Replicate: no prediction id returned");
  log(`[motion] replicate prediction ${prediction.id ?? "?"} queued (${model})`);

  // 2) poll until complete
  const t0 = Date.now();
  while (Date.now() - t0 < maxWaitMs) {
    await sleep(5000);
    let r: Response;
    try {
      r = await fetch(pollUrl, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30_000) });
    } catch {
      continue;
    }
    if (!r.ok) continue;
    const p = (await r.json()) as { status?: string; error?: string; output?: string | string[] };
    if (p.status === "succeeded") {
      const url = extractReplicateVideoUrl(p);
      if (!url) throw new Error("Replicate: no video url in result");
      const video = await downloadVideo(url);
      return { video, model };
    }
    if (p.status === "failed" || p.status === "canceled") {
      throw new Error(`Replicate prediction ${p.status}: ${(p.error ?? "").slice(0, 160)}`);
    }
  }
  throw new Error(`Replicate timed out after ${Math.round(maxWaitMs / 1000)}s`);
}

/* ------------------------------------------------------------------ */
/* Engine 4: Google Veo (billing-enabled Gemini pool)                  */
/* ------------------------------------------------------------------ */

async function veoClip(opts: {
  image: Buffer;
  mimeType: string;
  prompt: string;
  seconds?: number;
  maxWaitMs?: number;
}): Promise<{ video: Buffer; model: string }> {
  const keys = await getOrderedKeys().catch(() => [] as string[]);
  if (keys.length === 0) throw new Error("veo: no Gemini key in the pool");
  const { video, model } = await generateVeoClip({
    image: opts.image,
    mimeType: opts.mimeType,
    prompt: opts.prompt,
    seconds: opts.seconds,
    maxWaitMs: opts.maxWaitMs,
  });
  return { video, model };
}

/* ------------------------------------------------------------------ */
/* Unified chain used by the render job                                */
/* ------------------------------------------------------------------ */

/** Normalize an image for motion engines: PNG (alpha) → JPEG to avoid engine rejections. */
async function normalizeImage(image: Buffer, mimeType: string): Promise<{ image: Buffer; mimeType: string }> {
  if (mimeType === "image/jpeg") return { image, mimeType };
  try {
    const { default: sharp } = await import("sharp");
    const jpg = await sharp(image).jpeg({ quality: 92 }).toBuffer();
    return { image: jpg, mimeType: "image/jpeg" };
  } catch {
    return { image, mimeType };
  }
}

/**
 * Generate one motion clip through the engine chain.
 * Rate-limited engines (429) get retries with longer backoff so the AI video
 * engine has time to recover and produce REAL motion (not fall back to zoom).
 * Throws only when EVERY selected engine fails (caller falls back to zoom-pan).
 */
const RATE_LIMIT_BACKOFF_MS = [15_000, 30_000, 45_000];

function isRateLimit(err: unknown): boolean {
  const m = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return m.includes("429") || m.includes("too many requests") || m.includes("rate limit");
}

export async function generateMotionClip(opts: {
  image: Buffer;
  mimeType: string;
  prompt: string;
  seconds?: number;
  maxWaitMs?: number;
  engine?: MotionEngineSetting;
  /** User-selected video model id (from the Studio model selector). When set,
   *  the matching engine is forced and the id is passed to fal/Replicate so the
   *  exact model the user picked is used. "auto" / undefined -> admin chain. */
  model?: string;
  log?: (m: string) => void;
}): Promise<MotionResult> {
  // A specific model overrides the admin engine setting.
  const forcedEngine = engineForModel(opts.model);
  const engine = forcedEngine ?? opts.engine ?? (await getMotionEngine());
  const log = opts.log ?? ((m: string) => console.error(m));
  const errors: string[] = [];

  const chain: MotionEngineSetting[] =
    engine === "auto" ? ["zai", "fal", "replicate", "veo"] : engine === "off" ? [] : [engine];

  for (const e of chain) {
    for (let attempt = 0; attempt <= RATE_LIMIT_BACKOFF_MS.length; attempt++) {
      try {
        if (e === "zai") {
          const norm = await normalizeImage(opts.image, opts.mimeType);
          const { video, model } = await zaiVideoClip({ ...opts, image: norm.image, mimeType: norm.mimeType, log });
          return { video, engine: "z-ai CogVideoX", model };
        }
        if (e === "fal") {
          const falKey = await getFalKey().catch(() => null);
          if (!falKey) throw new Error("fal.ai: no FAL key configured");
          const norm = await normalizeImage(opts.image, opts.mimeType);
          const { video, model } = await falVideoClip({ ...opts, image: norm.image, mimeType: norm.mimeType, model: opts.model, log });
          return { video, engine: "fal.ai", model };
        }
        if (e === "replicate") {
          const repKey = await getReplicateKey().catch(() => null);
          if (!repKey) throw new Error("Replicate: no API token configured");
          const norm = await normalizeImage(opts.image, opts.mimeType);
          const { video, model } = await replicateVideoClip({ ...opts, image: norm.image, mimeType: norm.mimeType, model: opts.model, log });
          return { video, engine: "Replicate", model };
        }
        if (e === "veo") {
          const { video, model } = await veoClip({ ...opts });
          return { video, engine: "Google Veo", model };
        }
      } catch (err) {
        const msg = (err instanceof Error ? err.message : String(err)).slice(0, 160);
        if (isRateLimit(err) && attempt < RATE_LIMIT_BACKOFF_MS.length) {
          const wait = RATE_LIMIT_BACKOFF_MS[attempt];
          log(`[motion] engine ${e} rate-limited — retry ${attempt + 1}/${RATE_LIMIT_BACKOFF_MS.length} in ${Math.round(wait / 1000)}s`);
          await sleep(wait);
          continue;
        }
        errors.push(`${e}: ${msg}`);
        log(`[motion] engine ${e} failed: ${msg}`);
        break; // non-retryable (or retries exhausted) → next engine
      }
    }
  }
  throw new Error(
    errors.length ? `All motion engines failed — ${errors.join(" | ")}` : "Motion disabled (engine=off)"
  );
}

/** Human label for the current engine setting (admin UI + status messages). */
export async function describeMotionEngine(): Promise<string> {
  const engine = await getMotionEngine();
  switch (engine) {
    case "zai": return "z-ai CogVideoX (free)";
    case "fal": return "fal.ai (Kling / Veo3 — paid)";
    case "replicate": return "Replicate (SVD / LTX / CogVideoX — paid)";
    case "veo": return "Google Veo (Gemini pool)";
    case "off": return "Cinematic zoom-pan (motion off)";
    default: {
      const [falKey, repKey, keys] = await Promise.all([
        getFalKey().catch(() => null),
        getReplicateKey().catch(() => null),
        getOrderedKeys().catch(() => []),
      ]);
      const parts = ["z-ai CogVideoX (free)"];
      if (falKey) parts.push("fal.ai");
      if (repKey) parts.push("Replicate");
      if (keys.length > 0) parts.push("Google Veo");
      return `Auto: ${parts.join(" → ")}`;
    }
  }
}

