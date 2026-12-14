import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { requireAdmin, HttpError } from "@/lib/auth";
import { handler, ok, parseBody } from "@/lib/api";
import { audit } from "@/lib/notify";
import { getWatermarkOverride, setWatermarkOverride } from "@/lib/usage";
import { z } from "zod";

/**
 * GET /api/v1/admin/users/[id] — admin overview of a single user, including
 * their per-user watermark override ("on" | "off" | null) for the Studio UI.
 */
export const GET = handler(async (req: NextRequest, ctx) => {
  const admin = await requireAdmin(req);
  const { id } = await ctx.params;
  const user = await db.user.findUnique({
    where: { id },
    select: {
      id: true, email: true, name: true, role: true, status: true, createdAt: true,
      subscription: { select: { status: true, plan: { select: { id: true, name: true, watermark: true } } } },
      profile: { select: { monthlyLimit: true } },
    },
  });
  if (!user) throw new HttpError(404, "User not found");
  const watermarkOverride = await getWatermarkOverride(user.id);
  await audit(admin, "admin.user.view", "user", user.id);
  return ok({ user, watermarkOverride });
});

const patchSchema = z.object({
  /**
   * Admin per-user watermark override (PRD §6.9).
   *   "on"  → always watermark this user's renders
   *   "off" → never watermark this user's renders (even on the free plan)
   *   null  → clear the override; fall back to plan + role rules
   * Omit the field to leave the override unchanged.
   */
  watermarkOverride: z.enum(["on", "off"]).nullable().optional(),
});

/**
 * PATCH /api/v1/admin/users/[id] — admin per-user overrides.
 * Currently supports `watermarkOverride` ("on" | "off" | null). Other fields
 * (status, role, password, monthlyLimit) stay on the collection-level PATCH
 * at /api/v1/admin/users to avoid duplicating that surface here.
 */
export const PATCH = handler(async (req: NextRequest, ctx) => {
  const admin = await requireAdmin(req);
  const { id } = await ctx.params;
  const body = await parseBody(req, patchSchema);

  const user = await db.user.findUnique({ where: { id }, select: { id: true, email: true, name: true } });
  if (!user) throw new HttpError(404, "User not found");

  if (body.watermarkOverride !== undefined) {
    await setWatermarkOverride(user.id, body.watermarkOverride);
    await audit(admin, "admin.user.watermark_override", "user", user.id, {
      watermarkOverride: body.watermarkOverride,
    });
  }

  const watermarkOverride = await getWatermarkOverride(user.id);
  return ok({ user, watermarkOverride });
});
