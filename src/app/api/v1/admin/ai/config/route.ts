import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { handler, ok, parseBody } from "@/lib/api";
import { audit } from "@/lib/notify";
import {
  getAiSetting,
  getElevenLabsKey,
  getElevenLabsKeySource,
  getFalKey,
  getFalModel,
  getReplicateKey,
  getReplicateKeySource,
  getReplicateModel,
  getInstagramAppId,
  getInstagramAppSecret,
  getInstagramRedirectUri,
  getInstagramApiVersion,
  getInstagramConfigSource,
  isInstagramConfigured,
  getYoutubeClientId,
  getYoutubeClientSecret,
  getYoutubeRedirectUri,
  isYoutubeConfigured,
  getGeminiTunables,
  getVoiceProvider,
  invalidateAiConfigCache,
  GEMINI_TUNABLE_DEFAULTS,
} from "@/lib/ai/config";
import { getGeminiKeyPool, maskKey } from "@/lib/ai/keyPool";
import { isZaiUnavailable } from "@/lib/ai/llm";
import { setSettingValue, deleteSettingValue } from "@/lib/payments";

/**
 * GET /api/v1/admin/ai/config — AI provider status for this deployment.
 * z-ai is the built-in provider (sandbox); Gemini (free tier) is the self-hosted
 * fallback for text; Edge TTS (free) for voice; Pollinations (free) for visuals.
 * Also returns the Gemini generation tunables, the ACCOUNT POOL and the Veo engine.
 */
export const GET = handler(async (req: NextRequest) => {
  await requireAdmin(req);
  const pool = await getGeminiKeyPool().catch(() => [] as string[]);
  const model = (await getAiSetting("gemini_model").catch(() => null))?.trim() || "auto";
  const tunables = await getGeminiTunables();
  const veoEnabled = (await getAiSetting("veo_enabled").catch(() => null)) === "true";
  const veoEngine = ((await getAiSetting("veo_engine").catch(() => null))?.trim() === "omni" ? "omni" : "veo3") as
    | "veo3"
    | "omni";
  return ok({
    zai: { builtIn: true, available: !isZaiUnavailable() },
    gemini: {
      configured: pool.length > 0,
      source: pool.length > 0 ? "db" : null,
      model,
      poolSize: pool.length,
      poolKeys: pool.map(maskKey),
    },
    elevenlabs: {
      configured: Boolean(await getElevenLabsKey().catch(() => null)),
      source: await getElevenLabsKeySource().catch(() => null),
    },
    voiceProvider: await getVoiceProvider(),
    tunables: {
      ...tunables,
      defaults: GEMINI_TUNABLE_DEFAULTS,
    },
    veo: { enabled: veoEnabled, engine: veoEngine },
    motion: {
      engine: (await getAiSetting("motion_engine").catch(() => null))?.trim() || "auto",
      fal: { configured: Boolean(await getFalKey().catch(() => null)), model: (await getFalModel().catch(() => null))?.trim() || null },
      replicate: { configured: Boolean(await getReplicateKey().catch(() => null)), source: await getReplicateKeySource().catch(() => null), model: (await getReplicateModel().catch(() => null))?.trim() || null },
      zaiAvailable: !isZaiUnavailable(),
    },
    instagram: {
      configured: await isInstagramConfigured().catch(() => false),
      source: await getInstagramConfigSource().catch(() => null),
      appId: Boolean(await getInstagramAppId().catch(() => null)),
      appSecret: Boolean(await getInstagramAppSecret().catch(() => null)),
      redirectUri: (await getInstagramRedirectUri().catch(() => null)) || null,
      apiVersion: await getInstagramApiVersion().catch(() => "v22.0"),
    },
    youtube: {
      configured: await isYoutubeConfigured().catch(() => false),
      clientId: Boolean(await getYoutubeClientId().catch(() => null)),
      clientSecret: Boolean(await getYoutubeClientSecret().catch(() => null)),
      redirectUri: (await getYoutubeRedirectUri().catch(() => null)) || null,
    },
    fallbacks: {
      tts: "edge (free, no key)",
      image: "pollinations (free, no key)",
      search: "duckduckgo + google news (free, no key)",
    },
    selfHosted: isZaiUnavailable(),
    help: {
      geminiKeyUrl: "https://aistudio.google.com/apikey",
      instagramAppUrl: "https://developers.facebook.com/apps",
      youtubeOauthUrl: "https://console.cloud.google.com/apis/credentials",
    },
  });
});

const numberOrNull = (min: number, max: number) =>
  z.number().min(min).max(max).nullable().optional();

const schema = z.object({
  geminiApiKey: z.string().min(20).max(300).optional(),
  // MULTI-ACCOUNT POOL: newline/comma separated API keys (10 accounts x 50 credits etc.)
  geminiKeyPool: z.string().max(20000).optional(),
  elevenlabsApiKey: z.string().min(20).max(200).optional(),
  geminiModel: z
    .string()
    .max(100)
    .regex(/^[a-zA-Z0-9._-]*$/, "model name format")
    .optional(),
  // --- Gemini generation tunables (null = reset to default) ---
  geminiTemperature: numberOrNull(0, 2),
  geminiSupportTemperature: numberOrNull(0, 1),
  geminiMaxTokens: numberOrNull(256, 16384),
  geminiTimeout: numberOrNull(10, 120),
  // --- Veo cinematic motion toggle + engine ---
  veoEnabled: z.boolean().optional(),
  veoEngine: z.enum(["veo3", "omni"]).optional(),
  // --- AI motion engine (z-ai CogVideoX / fal.ai / Replicate / Veo / zoom-pan) ---
  motionEngine: z.enum(["auto", "zai", "fal", "replicate", "veo", "off"]).optional(),
  falApiKey: z.string().min(10).max(300).optional(),
  falModel: z.string().max(150).regex(/^[a-zA-Z0-9._\/-]*$/, "fal model id format").optional(),
  // --- Replicate (Stable Video Diffusion / LTX Video / CogVideoX) ---
  replicateApiKey: z.string().min(10).max(300).optional(),
  replicateModel: z.string().max(150).regex(/^[a-zA-Z0-9._\/-]*$/, "replicate model id format").optional(),
  // --- Instagram (Meta Graph API OAuth) — admin-configured ---
  instagramAppId: z.string().min(5).max(100).optional(),
  instagramAppSecret: z.string().min(5).max(200).optional(),
  instagramRedirectUri: z.string().max(300).optional(),
  instagramApiVersion: z.string().max(10).optional(),
  // --- YouTube (Google OAuth2) — admin-configured ---
  youtubeClientId: z.string().min(5).max(200).optional(),
  youtubeClientSecret: z.string().min(5).max(200).optional(),
  youtubeRedirectUri: z.string().max(300).optional(),
  // --- Voice provider preference (which TTS speaks first) ---
  voiceProvider: z.enum(["auto", "elevenlabs", "google", "edge"]).optional(),
});

async function setNumberSetting(key: string, value: number | null | undefined, fallback: number) {
  if (value === undefined) return;
  if (value === null) {
    await deleteSettingValue(key);
  } else {
    await setSettingValue(key, String(Number.isFinite(value) ? value : fallback));
  }
}

/**
 * POST /api/v1/admin/ai/config — Admin saves the Gemini keys (AES-256-GCM
 * encrypted at rest), the multi-account pool, generation tunables and the
 * Veo engine. This is the ONLY source for the keys (admin panel only).
 */
export const POST = handler(async (req: NextRequest) => {
  const admin = await requireAdmin(req);
  const body = await parseBody(req, schema);
  if (body.geminiApiKey) await setSettingValue("gemini_api_key", body.geminiApiKey, true);
  if (body.geminiKeyPool !== undefined) {
    // empty string clears the pool; otherwise store a deduped JSON array
    const keys = [
      ...new Set(
        body.geminiKeyPool
          .split(/[\n,;]+/)
          .map((k) => k.trim().replace(/^["']|["']$/g, ""))
          .filter((k) => k.length >= 20)
      ),
    ];
    if (keys.length > 0) {
      await setSettingValue("gemini_api_keys", JSON.stringify(keys), true);
    } else {
      await deleteSettingValue("gemini_api_keys");
    }
  }
  if (body.elevenlabsApiKey) await setSettingValue("elevenlabs_api_key", body.elevenlabsApiKey.trim(), true);
  if (body.geminiModel !== undefined) {
    // empty string clears the override → automatic model chain
    if (body.geminiModel.trim()) {
      await setSettingValue("gemini_model", body.geminiModel.trim());
    } else {
      await deleteSettingValue("gemini_model");
    }
  }
  await setNumberSetting("gemini_temperature", body.geminiTemperature, GEMINI_TUNABLE_DEFAULTS.temperature);
  await setNumberSetting("gemini_support_temperature", body.geminiSupportTemperature, GEMINI_TUNABLE_DEFAULTS.supportTemperature);
  await setNumberSetting("gemini_max_tokens", body.geminiMaxTokens, GEMINI_TUNABLE_DEFAULTS.maxTokens);
  await setNumberSetting("gemini_timeout", body.geminiTimeout, GEMINI_TUNABLE_DEFAULTS.timeoutMs / 1000);
  if (body.veoEnabled !== undefined) {
    await setSettingValue("veo_enabled", body.veoEnabled ? "true" : "false");
  }
  if (body.veoEngine !== undefined) {
    await setSettingValue("veo_engine", body.veoEngine);
  }
  if (body.motionEngine !== undefined) {
    await setSettingValue("motion_engine", body.motionEngine);
  }
  if (body.falApiKey) await setSettingValue("fal_api_key", body.falApiKey.trim(), true);
  if (body.falModel !== undefined) {
    if (body.falModel.trim()) {
      await setSettingValue("fal_model", body.falModel.trim());
    } else {
      await deleteSettingValue("fal_model");
    }
  }
  if (body.replicateApiKey) await setSettingValue("replicate_api_key", body.replicateApiKey.trim(), true);
  if (body.replicateModel !== undefined) {
    if (body.replicateModel.trim()) {
      await setSettingValue("replicate_model", body.replicateModel.trim());
    } else {
      await deleteSettingValue("replicate_model");
    }
  }
  // --- Instagram OAuth credentials (encrypted) ---
  if (body.instagramAppId) await setSettingValue("instagram_app_id", body.instagramAppId.trim(), true);
  if (body.instagramAppSecret) await setSettingValue("instagram_app_secret", body.instagramAppSecret.trim(), true);
  if (body.instagramRedirectUri !== undefined) {
    if (body.instagramRedirectUri.trim()) await setSettingValue("instagram_redirect_uri", body.instagramRedirectUri.trim());
    else await deleteSettingValue("instagram_redirect_uri");
  }
  if (body.instagramApiVersion !== undefined) {
    if (body.instagramApiVersion.trim()) await setSettingValue("instagram_graph_api_version", body.instagramApiVersion.trim());
    else await deleteSettingValue("instagram_graph_api_version");
  }
  // --- YouTube OAuth credentials (encrypted) ---
  if (body.youtubeClientId) await setSettingValue("youtube_client_id", body.youtubeClientId.trim(), true);
  if (body.youtubeClientSecret) await setSettingValue("youtube_client_secret", body.youtubeClientSecret.trim(), true);
  if (body.youtubeRedirectUri !== undefined) {
    if (body.youtubeRedirectUri.trim()) await setSettingValue("youtube_redirect_uri", body.youtubeRedirectUri.trim());
    else await deleteSettingValue("youtube_redirect_uri");
  }
  if (body.voiceProvider !== undefined) {
    await setSettingValue("voice_provider", body.voiceProvider);
  }
  invalidateAiConfigCache();

  const pool = await getGeminiKeyPool().catch(() => [] as string[]);
  await audit(admin, "admin.ai.config.update", "appSetting", undefined, {
    gemini: Boolean(body.geminiApiKey),
    poolAdded: body.geminiKeyPool !== undefined ? pool.length : undefined,
    elevenlabs: Boolean(body.elevenlabsApiKey),
    fal: Boolean(body.falApiKey),
    replicate: Boolean(body.replicateApiKey),
    instagram: Boolean(body.instagramAppId || body.instagramAppSecret),
    youtube: Boolean(body.youtubeClientId || body.youtubeClientSecret),
    motionEngine: body.motionEngine,
    model: body.geminiModel !== undefined ? body.geminiModel.trim() || "auto" : undefined,
    tunables: {
      temperature: body.geminiTemperature,
      supportTemperature: body.geminiSupportTemperature,
      maxTokens: body.geminiMaxTokens,
      timeout: body.geminiTimeout,
      veo: body.veoEnabled,
      veoEngine: body.veoEngine,
    },
  });

  return ok({
    zai: { builtIn: true, available: !isZaiUnavailable() },
    gemini: {
      configured: pool.length > 0,
      source: pool.length > 0 ? "db" : null,
      model: (await getAiSetting("gemini_model").catch(() => null))?.trim() || "auto",
      poolSize: pool.length,
      poolKeys: pool.map(maskKey),
    },
    elevenlabs: {
      configured: Boolean(await getElevenLabsKey().catch(() => null)),
      source: await getElevenLabsKeySource().catch(() => null),
    },
    voiceProvider: await getVoiceProvider(),
    tunables: { ...(await getGeminiTunables()), defaults: GEMINI_TUNABLE_DEFAULTS },
    veo: {
      enabled: (await getAiSetting("veo_enabled").catch(() => null)) === "true",
      engine: (await getAiSetting("veo_engine").catch(() => null))?.trim() === "omni" ? "omni" : "veo3",
    },
    motion: {
      engine: (await getAiSetting("motion_engine").catch(() => null))?.trim() || "auto",
      fal: { configured: Boolean(await getFalKey().catch(() => null)), model: (await getFalModel().catch(() => null))?.trim() || null },
      replicate: { configured: Boolean(await getReplicateKey().catch(() => null)), source: await getReplicateKeySource().catch(() => null), model: (await getReplicateModel().catch(() => null))?.trim() || null },
      zaiAvailable: !isZaiUnavailable(),
    },
    instagram: {
      configured: await isInstagramConfigured().catch(() => false),
      source: await getInstagramConfigSource().catch(() => null),
      appId: Boolean(await getInstagramAppId().catch(() => null)),
      appSecret: Boolean(await getInstagramAppSecret().catch(() => null)),
      redirectUri: (await getInstagramRedirectUri().catch(() => null)) || null,
      apiVersion: await getInstagramApiVersion().catch(() => "v22.0"),
    },
    youtube: {
      configured: await isYoutubeConfigured().catch(() => false),
      clientId: Boolean(await getYoutubeClientId().catch(() => null)),
      clientSecret: Boolean(await getYoutubeClientSecret().catch(() => null)),
      redirectUri: (await getYoutubeRedirectUri().catch(() => null)) || null,
    },
  });
});

/** DELETE /api/v1/admin/ai/config — clear a stored key / the account pool. */
export const DELETE = handler(async (req: NextRequest) => {
  const admin = await requireAdmin(req);
  const target = new URL(req.url).searchParams.get("key");
  if (target === "elevenlabs") {
    await deleteSettingValue("elevenlabs_api_key");
    invalidateAiConfigCache();
    await audit(admin, "admin.ai.config.clear", "appSetting", "elevenlabs_api_key");
    return ok({ elevenlabs: { configured: false } });
  }
  if (target === "fal") {
    await deleteSettingValue("fal_api_key");
    invalidateAiConfigCache();
    await audit(admin, "admin.ai.config.clear", "appSetting", "fal_api_key");
    return ok({ fal: { configured: false } });
  }
  if (target === "replicate") {
    await deleteSettingValue("replicate_api_key");
    await deleteSettingValue("replicate_model");
    invalidateAiConfigCache();
    await audit(admin, "admin.ai.config.clear", "appSetting", "replicate_api_key");
    return ok({ replicate: { configured: false } });
  }
  if (target === "instagram") {
    await deleteSettingValue("instagram_app_id");
    await deleteSettingValue("instagram_app_secret");
    await deleteSettingValue("instagram_redirect_uri");
    await deleteSettingValue("instagram_graph_api_version");
    invalidateAiConfigCache();
    await audit(admin, "admin.ai.config.clear", "appSetting", "instagram_oauth");
    return ok({ instagram: { configured: false } });
  }
  if (target === "youtube") {
    await deleteSettingValue("youtube_client_id");
    await deleteSettingValue("youtube_client_secret");
    await deleteSettingValue("youtube_redirect_uri");
    invalidateAiConfigCache();
    await audit(admin, "admin.ai.config.clear", "appSetting", "youtube_oauth");
    return ok({ youtube: { configured: false } });
  }
  if (target === "pool") {
    await deleteSettingValue("gemini_api_keys");
    invalidateAiConfigCache();
    await audit(admin, "admin.ai.config.clear", "appSetting", "gemini_api_keys");
    return ok({ gemini: { poolSize: 0, poolKeys: [] } });
  }
  await deleteSettingValue("gemini_api_key");
  invalidateAiConfigCache();
  await audit(admin, "admin.ai.config.clear", "appSetting", "gemini_api_key");
  return ok({ gemini: { configured: false, source: null, model: "auto", poolSize: 0, poolKeys: [] }, zai: { builtIn: true, available: !isZaiUnavailable() } });
});
