import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { handler, ok } from "@/lib/api";
import { isInstagramConfigured } from "@/lib/instagram";

/**
 * GET /api/v1/instagram/accounts — list connected Instagram accounts for the
 * tenant. Never exposes the encrypted token to the frontend (PRD §13).
 */
export const GET = handler(async (req: NextRequest) => {
  const user = await requireUser(req);
  const accounts = await db.instagramAccount.findMany({
    where: { userId: user.id },
    orderBy: { connectedAt: "desc" },
  });
  return ok({
    configured: await isInstagramConfigured(),
    accounts: accounts.map(({ encryptedToken: _t, scopes: _s, ...safe }) => ({
      ...safe,
      connected: safe.status === "CONNECTED",
      demo: safe.igUserId.startsWith("demo-"),
    })),
  });
});
