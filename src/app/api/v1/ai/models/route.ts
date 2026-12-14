import { NextRequest } from "next/server";
import { requireUser } from "@/lib/auth";
import { handler, ok } from "@/lib/api";
import { VIDEO_MODELS, videoModelsByGroup, DEFAULT_VIDEO_MODEL } from "@/lib/ai/models";
import { getFalKey, getReplicateKey } from "@/lib/ai/config";
import { getOrderedKeys } from "@/lib/ai/keyPool";

/**
 * GET /api/v1/ai/models — the video-model selector data.
 * Returns the full catalog grouped by provider, plus a live `available` flag
 * per model so the UI can grey out models whose key isn't configured yet.
 * (z-ai CogVideoX and "auto" are always available — free / chain.)
 */
export const GET = handler(async (req: NextRequest) => {
  await requireUser(req);
  const [falKey, repKey, geminiKeys] = await Promise.all([
    getFalKey().catch(() => null),
    getReplicateKey().catch(() => null),
    getOrderedKeys().catch(() => [] as string[]),
  ]);

  const hasFal = Boolean(falKey);
  const hasReplicate = Boolean(repKey);
  const hasVeo = geminiKeys.length > 0;

  const models = VIDEO_MODELS.map((m) => {
    let available = true;
    if (m.engine === "fal") available = hasFal;
    else if (m.engine === "replicate") available = hasReplicate;
    else if (m.engine === "veo") available = hasVeo;
    // "auto" | "zai" -> always available
    return { ...m, available };
  });

  return ok({
    models,
    groups: videoModelsByGroup().map((g) => ({
      group: g.group,
      models: g.models.map((m) => m.id),
    })),
    default: DEFAULT_VIDEO_MODEL,
    keysConfigured: { fal: hasFal, replicate: hasReplicate, veo: hasVeo, zai: true },
  });
});
