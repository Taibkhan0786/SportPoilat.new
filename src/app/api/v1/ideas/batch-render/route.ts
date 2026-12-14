import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { requireUser, HttpError } from "@/lib/auth";
import { handler, ok, parseBody } from "@/lib/api";
import { audit } from "@/lib/notify";
import { batchRenderIdeas } from "@/lib/pipeline/batch";
import { z } from "zod";

const schema = z.object({
  ideaIds: z.array(z.string().min(5)).min(1).max(20),
  voice: z.string().max(40).optional(),
  style: z.enum(["cinematic", "realistic", "cartoon", "minimalist", "2d", "3d", "anime"]).optional(),
  motionMode: z.enum(["fast", "cinematic"]).optional(),
});

/**
 * POST /api/v1/ideas/batch-render
 * Turn multiple approved content ideas into finished videos in one shot.
 * Each idea runs: script → voice → visuals → render (sequentially, one at a time
 * so render resources and AI-motion rate-limits are not overwhelmed).
 *
 * Returns once ALL ideas are processed (per-idea status array). For a large
 * batch this can take several minutes — the client should show a progress
 * spinner and not abort the request.
 */
export const POST = handler(async (req: NextRequest) => {
  const user = await requireUser(req);
  const body = await parseBody(req, schema);

  // verify ownership + that every idea belongs to the user
  const ideas = await db.contentIdea.findMany({ where: { id: { in: body.ideaIds }, userId: user.id } });
  if (ideas.length === 0) throw new HttpError(404, "No matching ideas found");
  const validIds = ideas.map((i) => i.id);

  await audit(user, "idea.batch_render", "contentIdea", validIds.join(","));

  // Run the batch SYNCHRONOUSLY — this endpoint is intentionally long-running.
  // Each idea takes ~30-60s (fast mode) so a 5-idea batch ≈ 3-5 min.
  const results = await batchRenderIdeas({
    ideaIds: validIds,
    userId: user.id,
    voice: body.voice,
    style: body.style,
    motionMode: body.motionMode,
  });

  const done = results.filter((r) => r.status === "done").length;
  return ok({ results, done, total: results.length }, 200);
});
