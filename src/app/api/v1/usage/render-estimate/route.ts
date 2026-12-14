import { NextRequest } from "next/server";
import { requireUser, HttpError } from "@/lib/auth";
import { handler, ok } from "@/lib/api";
import { renderCreditsForDuration, RENDER_CREDITS_PER_10S } from "@/lib/usage";

/**
 * GET /api/v1/usage/render-estimate?duration=30 — preview how many credits a
 * render of the given duration will cost (PRD §6.19). Display-only — the
 * actual charge happens on POST /api/v1/videos/[id]/render.
 *
 * Response: { duration, creditsRequired, formula }
 *   creditsRequired = max(15, ceil((duration / 10) × 15))
 *   formula         = "(30/10) × 15 = 45"   (human-readable breakdown)
 */
export const GET = handler(async (req: NextRequest) => {
  await requireUser(req);
  const sp = new URL(req.url).searchParams;
  const raw = Number(sp.get("duration"));
  if (!Number.isFinite(raw) || raw <= 0) {
    throw new HttpError(400, "duration query parameter must be a positive number (seconds)");
  }
  const duration = Math.max(1, Math.round(raw));
  const creditsRequired = renderCreditsForDuration(duration);
  const formula = `(${duration}/10) × ${RENDER_CREDITS_PER_10S} = ${creditsRequired}`;
  return ok({ duration, creditsRequired, formula });
});
