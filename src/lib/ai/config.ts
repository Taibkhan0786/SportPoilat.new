import { db } from "@/lib/db";
import { decryptField } from "@/lib/password";

/**
 * AI provider settings resolver — ADMIN PANEL ONLY.
 * All provider keys are configured by an Admin in /admin -> API & Integrations
 * and stored in the AppSetting table (AES-256-GCM encrypted at rest).
 * There is deliberately NO .env fallback: the admin panel is the single source
 * of truth for every API credential in this deployment.
 *
 * PERFORMANCE: every value is cached in memory with a short TTL so hot paths
 * (every LLM/TTS/image call) do not pay a SQLite round-trip + AES decrypt.
 * Admin saves invalidate the cache instantly via invalidateAiConfigCache().
 */

const CACHE_TTL_MS = 15_000;

const cache = new Map<string, { value: string | null; expires: number }>();

async function cached(dbKey: string, encrypted: boolean): Promise<string | null> {
  const hit = cache.get(`${dbKey}:${encrypted ? "enc" : "plain"}`);
  if (hit && hit.expires > Date.now()) return hit.value;
  let value: string | null = null;
  try {
    const row = await db.appSetting.findUnique({ where: { key: dbKey } });
    if (row?.value) value = encrypted ? decryptField(row.value) : row.value;
  } catch {
    value = null;
  }
  cache.set(`${dbKey}:${encrypted ? "enc" : "plain"}`, { value, expires: Date.now() + CACHE_TTL_MS });
  return value;
}

/** Drop all cached AI settings (call after any admin settings write). */
export function invalidateAiConfigCache(): void {
  cache.clear();
}

export async function getAiSetting(dbKey: string, encrypted = false): Promise<string | null> {
  return cached(dbKey, encrypted);
}

/** Google Gemini API key (free tier available at aistudio.google.com/apikey).
 * Configured exclusively via /admin -> API & Integrations. */
export async function getGeminiKey(): Promise<string | null> {
  return cached("gemini_api_key", true);
}

/** ElevenLabs API key (optional, best-quality voices).
 * Configured exclusively via /admin -> API & Integrations (encrypted in the DB).
 * No .env fallback — the admin panel is the single source of truth. */
export async function getElevenLabsKey(): Promise<string | null> {
  return cached("elevenlabs_api_key", true);
}

/** Where the ElevenLabs key comes from — used by the admin status endpoint. */
export async function getElevenLabsKeySource(): Promise<"db" | null> {
  const fromDb = await cached("elevenlabs_api_key", true);
  return fromDb ? "db" : null;
}

/* ------------------------------------------------------------------ */
/*  AI motion engines (z-ai CogVideoX / fal.ai / Google Veo)           */
/* ------------------------------------------------------------------ */

/** fal.ai API key (paid Kling/Veo3/Hailuo via one key) — admin panel only (encrypted in the DB). */
export async function getFalKey(): Promise<string | null> {
  return cached("fal_api_key", true);
}

/** fal.ai model id (e.g. fal-ai/kling-video/v2.1/standard/image-to-video). */
export async function getFalModel(): Promise<string | null> {
  return cached("fal_model", false);
}

/* ------------------------------------------------------------------ */
/*  Replicate API (Stable Video Diffusion / LTX Video / CogVideoX)     */
/* ------------------------------------------------------------------ */

/** Replicate API token (paid: https://replicate.com/account/api-tokens) — admin panel only (encrypted in the DB). */
export async function getReplicateKey(): Promise<string | null> {
  return cached("replicate_api_key", true);
}

/** Where the Replicate key comes from — used by the admin status endpoint. */
export async function getReplicateKeySource(): Promise<"db" | null> {
  const fromDb = await cached("replicate_api_key", true);
  return fromDb ? "db" : null;
}

/** Replicate model id (e.g. stability-ai/stable-video-diffusion). */
export async function getReplicateModel(): Promise<string | null> {
  return cached("replicate_model", false);
}

/* ------------------------------------------------------------------ */
/*  Instagram (Meta Graph API) — admin-configured OAuth credentials   */
/* ------------------------------------------------------------------ */

/** Instagram App ID (from Meta Developers dashboard) — admin panel only (encrypted in the DB). */
export async function getInstagramAppId(): Promise<string | null> {
  return cached("instagram_app_id", true);
}

/** Instagram App Secret — admin panel only (encrypted in the DB). */
export async function getInstagramAppSecret(): Promise<string | null> {
  return cached("instagram_app_secret", true);
}

/** Instagram OAuth redirect URI — admin panel only. */
export async function getInstagramRedirectUri(): Promise<string | null> {
  return cached("instagram_redirect_uri", false);
}

/** Instagram Graph API version (default v22.0) — admin panel only. */
export async function getInstagramApiVersion(): Promise<string> {
  const fromDb = await cached("instagram_graph_api_version", false);
  return fromDb || "v22.0";
}

/** True when Instagram OAuth is fully configured (admin panel). */
export async function isInstagramConfigured(): Promise<boolean> {
  const [id, secret, redirect] = await Promise.all([
    getInstagramAppId(),
    getInstagramAppSecret(),
    getInstagramRedirectUri(),
  ]);
  return Boolean(id && secret && redirect);
}

/** Where the Instagram config comes from — used by the admin status endpoint. */
export async function getInstagramConfigSource(): Promise<"db" | null> {
  const fromDb = await cached("instagram_app_id", true);
  return fromDb ? "db" : null;
}

/* ------------------------------------------------------------------ */
/*  YouTube (Google OAuth2) — admin-configured OAuth credentials      */
/* ------------------------------------------------------------------ */

/** YouTube OAuth Client ID — admin panel only (encrypted in the DB).
 *  Also falls back to the existing `google_client_id` setting used by the
 *  YouTube integration so a single config works everywhere. */
export async function getYoutubeClientId(): Promise<string | null> {
  const fromDb = await cached("youtube_client_id", true);
  if (fromDb) return fromDb;
  // existing YouTube integration stores under google_client_id
  return cached("google_client_id", false);
}

/** YouTube OAuth Client Secret — admin panel only (encrypted in the DB).
 *  Also falls back to the existing `google_client_secret` setting. */
export async function getYoutubeClientSecret(): Promise<string | null> {
  const fromDb = await cached("youtube_client_secret", true);
  if (fromDb) return fromDb;
  return cached("google_client_secret", true);
}

/** YouTube OAuth redirect URI — admin panel only. */
export async function getYoutubeRedirectUri(): Promise<string | null> {
  return cached("youtube_redirect_uri", false);
}

/** True when YouTube OAuth is fully configured (admin panel). */
export async function isYoutubeConfigured(): Promise<boolean> {
  const [id, secret, redirect] = await Promise.all([
    getYoutubeClientId(),
    getYoutubeClientSecret(),
    getYoutubeRedirectUri(),
  ]);
  return Boolean(id && secret && redirect);
}

/* ------------------------------------------------------------------ */
/*  Facebook (Meta Graph API — Pages)                                  */
/* ------------------------------------------------------------------ */

export async function getFacebookAppId(): Promise<string | null> {
  return cached("facebook_app_id", true);
}
export async function getFacebookAppSecret(): Promise<string | null> {
  return cached("facebook_app_secret", true);
}
export async function getFacebookRedirectUri(): Promise<string | null> {
  return cached("facebook_redirect_uri", false);
}
export async function getFacebookApiVersion(): Promise<string> {
  return (await cached("facebook_graph_api_version", false)) || "v22.0";
}
export async function isFacebookConfigured(): Promise<boolean> {
  const [id, secret, redirect] = await Promise.all([
    getFacebookAppId(),
    getFacebookAppSecret(),
    getFacebookRedirectUri(),
  ]);
  return Boolean(id && secret && redirect);
}

/* ------------------------------------------------------------------ */
/*  LinkedIn (OAuth2 + Posts API)                                      */
/* ------------------------------------------------------------------ */

export async function getLinkedInClientId(): Promise<string | null> {
  return cached("linkedin_client_id", true);
}
export async function getLinkedInClientSecret(): Promise<string | null> {
  return cached("linkedin_client_secret", true);
}
export async function getLinkedInRedirectUri(): Promise<string | null> {
  return cached("linkedin_redirect_uri", false);
}
export async function isLinkedInConfigured(): Promise<boolean> {
  const [id, secret, redirect] = await Promise.all([
    getLinkedInClientId(),
    getLinkedInClientSecret(),
    getLinkedInRedirectUri(),
  ]);
  return Boolean(id && secret && redirect);
}

/* ------------------------------------------------------------------ */
/*  WhatsApp (Meta Cloud API — phone_number_id + permanent token)      */
/* ------------------------------------------------------------------ */

export async function getWhatsAppPhoneNumberId(): Promise<string | null> {
  return cached("whatsapp_phone_number_id", false);
}
export async function getWhatsAppToken(): Promise<string | null> {
  return cached("whatsapp_access_token", true);
}
export async function getWhatsAppWabaId(): Promise<string | null> {
  return cached("whatsapp_waba_id", false);
}
export async function isWhatsAppConfigured(): Promise<boolean> {
  const [phoneId, token] = await Promise.all([getWhatsAppPhoneNumberId(), getWhatsAppToken()]);
  return Boolean(phoneId && token);
}

/* ------------------------------------------------------------------ */
/*  Voice provider preference (Admin -> API & Integrations -> Voice)   */
/* ------------------------------------------------------------------ */

export type VoiceProvider = "auto" | "elevenlabs" | "google" | "edge";

/** Which TTS provider is tried FIRST for voiceovers (admin choice, cached):
 *  - "auto"        : smart chain (ElevenLabs → Gemini TTS → Edge → Translate)
 *  - "elevenlabs"  : force ElevenLabs first for every voice (most natural)
 *  - "google"      : force Google AI Studio voices (Gemini TTS) first
 *  - "edge"        : free Edge neural voices only (no keys needed)
 */
export async function getVoiceProvider(): Promise<VoiceProvider> {
  const v = (await cached("voice_provider", false))?.trim();
  return v === "elevenlabs" || v === "google" || v === "edge" ? v : "auto";
}

export function setAiSettingDirect(value: string | null): void {
  // reserved for future sync use
  void value;
}

/* ------------------------------------------------------------------ */
/*  Gemini generation tunables (Admin -> API & Integrations sliders)  */
/* ------------------------------------------------------------------ */

export type GeminiTunables = {
  /** creative temperature for scripts/ideas (0–2, default 0.8) */
  temperature: number;
  /** support chat temperature (0–1, default 0.5) */
  supportTemperature: number;
  /** max output tokens (default 4096) */
  maxTokens: number;
  /** per-request timeout in ms (default 45000 — tuned for speed) */
  timeoutMs: number;
};

const DEFAULT_TUNABLES: GeminiTunables = {
  temperature: 0.8,
  supportTemperature: 0.5,
  maxTokens: 4096,
  timeoutMs: 45_000,
};

function num(raw: string | null, fallback: number, min: number, max: number): number {
  if (!raw) return fallback;
  const v = Number(raw);
  if (!Number.isFinite(v)) return fallback;
  return Math.min(max, Math.max(min, v));
}

/** Effective Gemini generation settings (admin sliders + defaults), cached.
 * Note: gemini_timeout is stored in SECONDS (admin slider unit). */
export async function getGeminiTunables(): Promise<GeminiTunables> {
  const [t, st, mt, to] = await Promise.all([
    cached("gemini_temperature", false),
    cached("gemini_support_temperature", false),
    cached("gemini_max_tokens", false),
    cached("gemini_timeout", false),
  ]);
  return {
    temperature: num(t, DEFAULT_TUNABLES.temperature, 0, 2),
    supportTemperature: num(st, DEFAULT_TUNABLES.supportTemperature, 0, 1),
    maxTokens: Math.round(num(mt, DEFAULT_TUNABLES.maxTokens, 256, 16384)),
    timeoutMs: Math.round(num(to, DEFAULT_TUNABLES.timeoutMs / 1000, 10, 120) * 1000),
  };
}

export const GEMINI_TUNABLE_DEFAULTS = DEFAULT_TUNABLES;
