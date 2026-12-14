import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { requireUser, HttpError } from "@/lib/auth";
import { handler, ok } from "@/lib/api";
import { audit } from "@/lib/notify";

/** DELETE /api/v1/linkedin/accounts/[id] — disconnect a LinkedIn account (tenant-isolated). */
export const DELETE = handler(async (req: NextRequest, ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const account = await db.linkedInAccount.findUnique({ where: { id } });
  if (!account) throw new HttpError(404, "LinkedIn account not found");
  if (account.userId !== user.id) throw new HttpError(403, "Not your account");
  await db.linkedInAccount.delete({ where: { id } });
  await audit(user, "channel.disconnect", "linkedInAccount", id);
  return ok({ success: true });
});
