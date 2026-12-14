import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { requireUser, HttpError } from "@/lib/auth";
import { handler, ok } from "@/lib/api";
import { isWhatsAppConfigured, ensureWhatsAppAccount } from "@/lib/whatsapp";

/**
 * GET /api/v1/whatsapp/accounts — list connected WhatsApp accounts.
 * POST /api/v1/whatsapp/accounts — create/ensure the WhatsApp account from the
 *   admin-configured Cloud API credentials (phone_number_id + access token).
 */
export const GET = handler(async (req: NextRequest) => {
  const user = await requireUser(req);
  const accounts = await db.whatsAppAccount.findMany({
    where: { userId: user.id },
    orderBy: { connectedAt: "desc" },
  });
  return ok({
    configured: await isWhatsAppConfigured(),
    accounts: accounts.map(({ accessToken: _t, ...safe }) => ({
      ...safe,
      connected: safe.status === "CONNECTED",
    })),
  });
});

export const POST = handler(async (req: NextRequest) => {
  const user = await requireUser(req);
  const account = await ensureWhatsAppAccount(user.id);
  if (!account) {
    throw new HttpError(
      400,
      "WhatsApp Cloud API not configured. Ask the admin to set the phone_number_id + access token in /admin."
    );
  }
  return ok({
    account: { id: account.id, displayName: account.displayName, status: account.status },
  });
});
