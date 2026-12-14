/**
 * Unified AI VIDEO model catalog — the single source of truth for the
 * "model selector" shown in the Studio (Text-to-Video + Image-to-Video + the
 * normal render step).
 *
 * Every entry maps to a real engine wired in src/lib/ai/motion.ts:
 *   - engine "zai"   -> z-ai CogVideoX (free, no key)
 *   - engine "fal"   -> fal.ai queue API (one FAL_API_KEY, stored in /admin)
 *   - engine "replicate" -> Replicate predictions API (one token, /admin)
 *   - engine "veo"   -> Google Veo via the Gemini key pool (/admin)
 *   - engine "auto"  -> the admin-configured motion chain (best available)
 *
 * The model id chosen here is threaded through:
 *   Studio UI -> POST /api/v1/videos/[id]/render { model }
 *             -> RenderJob.model
 *             -> pipeline/jobs.ts -> generateMotionClip({ model })
 *             -> motion.ts forces the matching engine + passes the model id
 *                to falVideoClip / replicateVideoClip.
 *
 * To add a model: append it here with the right engine. fal ids are posted to
 * https://queue.fal.run/<id>; Replicate ids are sent to the predictions API.
 */

export type VideoModelEngine = "auto" | "zai" | "fal" | "replicate" | "veo";

export type VideoModel = {
  id: string;
  label: string;
  engine: VideoModelEngine;
  /** grouping label for the selector UI */
  group: "Auto" | "Free" | "fal.ai" | "Replicate" | "Google Veo";
  /** short quality/price hint */
  hint: string;
};

export const VIDEO_MODELS: VideoModel[] = [
  { id: "auto", label: "Auto — best available (recommended)", engine: "auto", group: "Auto", hint: "Free → paid fallback chain" },
  { id: "zai-cogvideox", label: "z-ai CogVideoX", engine: "zai", group: "Free", hint: "Free, no key needed" },

  // ---- fal.ai (one FAL key in /admin -> API & Integrations) ----
  { id: "fal-ai/kling-video/v2.1/standard/image-to-video", label: "Kling 2.1 Standard", engine: "fal", group: "fal.ai", hint: "Best value (~$0.25/clip)" },
  { id: "fal-ai/kling-video/v2.1/pro/image-to-video", label: "Kling 2.1 Pro", engine: "fal", group: "fal.ai", hint: "Top quality (~$0.55/clip)" },
  { id: "fal-ai/minimax/hailuo-02/standard/image-to-video", label: "Hailuo 02 Standard", engine: "fal", group: "fal.ai", hint: "Fast & expressive" },
  { id: "fal-ai/veo3/image-to-video", label: "Google Veo 3 (via fal)", engine: "fal", group: "fal.ai", hint: "Flow-style cinematic quality" },
  { id: "fal-ai/luma-dream-machine/image-to-video", label: "Luma Dream Machine", engine: "fal", group: "fal.ai", hint: "Cinematic, smooth camera" },

  // ---- Replicate (one token in /admin -> API & Integrations) ----
  { id: "stability-ai/stable-video-diffusion", label: "Stable Video Diffusion", engine: "replicate", group: "Replicate", hint: "Fast, smooth motion" },
  { id: "lightricks/ltx-video", label: "LTX Video", engine: "replicate", group: "Replicate", hint: "High quality, efficient" },
  { id: "chenxwh/cogvideox", label: "CogVideoX", engine: "replicate", group: "Replicate", hint: "Open-source, expressive" },
  { id: "camenduru/liveportrait", label: "LivePortrait", engine: "replicate", group: "Replicate", hint: "Face animation (portraits)" },

  // ---- Google Veo (billing-enabled Gemini pool in /admin) ----
  { id: "veo", label: "Google Veo (Gemini pool)", engine: "veo", group: "Google Veo", hint: "Cinematic, Google-quality" },
];

export const DEFAULT_VIDEO_MODEL = "auto";

/** Find a model entry by id (falls back to "auto"). */
export function findVideoModel(id?: string | null): VideoModel {
  if (!id) return VIDEO_MODELS[0];
  return VIDEO_MODELS.find((m) => m.id === id) ?? VIDEO_MODELS[0];
}

/**
 * Map a selected model id to the motion engine to force.
 * Returns null for "auto" so the admin-configured chain is used.
 */
export function engineForModel(id?: string | null): VideoModelEngine | null {
  const m = findVideoModel(id);
  if (m.engine === "auto") return null;
  return m.engine;
}

/** Models grouped by their group label (for the selector UI). */
export function videoModelsByGroup(): { group: VideoModel["group"]; models: VideoModel[] }[] {
  const order: VideoModel["group"][] = ["Auto", "Free", "fal.ai", "Replicate", "Google Veo"];
  return order
    .map((group) => ({ group, models: VIDEO_MODELS.filter((m) => m.group === group) }))
    .filter((g) => g.models.length > 0);
}
