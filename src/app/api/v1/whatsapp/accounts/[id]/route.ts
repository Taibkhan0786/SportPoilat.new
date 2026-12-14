import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { requireUser, HttpError } from "@/lib/auth";
import { handler, ok } from "@/lib/api";
import { audit } from "@/lib/notify";

/** DELETE /api/v1/whatsapp/accounts/[id] — disconnect a WhatsApp account (tenant-isolated). */
export const DELETE = handler(async (req: NextRequest, ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const account = await db.whatsAppAccount.findUnique({ where: { id } });
  if (!account) throw new HttpError(404, "WhatsApp account not found");
  if (account.userId !== user.id) throw new HttpError(403, "Not your account");
  await db.whatsAppAccount.delete({ where: { id } });
  await audit(user, "channel.disconnect", "whatsAppAccount", id);
  return ok({ success: true });
});
