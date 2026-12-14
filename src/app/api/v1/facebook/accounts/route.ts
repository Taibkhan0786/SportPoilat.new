import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { handler, ok } from "@/lib/api";
import { isFacebookConfigured } from "@/lib/facebook";

/** GET /api/v1/facebook/accounts — list connected Facebook Pages (token never sent to client). */
export const GET = handler(async (req: NextRequest) => {
  const user = await requireUser(req);
  const accounts = await db.facebookAccount.findMany({
    where: { userId: user.id },
    orderBy: { connectedAt: "desc" },
  });
  return ok({
    configured: await isFacebookConfigured(),
    accounts: accounts.map(({ accessToken: _t, scopes: _s, ...safe }) => ({
      ...safe,
      connected: safe.status === "CONNECTED",
      demo: safe.fbPageId.startsWith("demo-"),
    })),
  });
});
