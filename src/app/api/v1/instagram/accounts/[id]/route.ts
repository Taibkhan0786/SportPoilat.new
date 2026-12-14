import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { requireUser, HttpError } from "@/lib/auth";
import { handler, ok } from "@/lib/api";
import { audit } from "@/lib/notify";

/** DELETE /api/v1/instagram/accounts/[id] — disconnect an IG account (tenant-isolated). */
export const DELETE = handler(async (req: NextRequest, ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;

  const account = await db.instagramAccount.findUnique({ where: { id } });
  if (!account) throw new HttpError(404, "Instagram account not found");
  if (account.userId !== user.id) throw new HttpError(403, "Not your account"); // tenant isolation

  await db.instagramAccount.delete({ where: { id } });
  await audit(user, "channel.disconnect", "instagramAccount", id);
  return ok({ success: true });
});
