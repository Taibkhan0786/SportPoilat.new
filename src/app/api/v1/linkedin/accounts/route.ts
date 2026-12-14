import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { handler, ok } from "@/lib/api";
import { isLinkedInConfigured } from "@/lib/linkedin";

/** GET /api/v1/linkedin/accounts — list connected LinkedIn accounts (token never sent to client). */
export const GET = handler(async (req: NextRequest) => {
  const user = await requireUser(req);
  const accounts = await db.linkedInAccount.findMany({
    where: { userId: user.id },
    orderBy: { connectedAt: "desc" },
  });
  return ok({
    configured: await isLinkedInConfigured(),
    accounts: accounts.map(({ accessToken: _t, scopes: _s, ...safe }) => ({
      ...safe,
      connected: safe.status === "CONNECTED",
      demo: safe.liPersonId.startsWith("demo-"),
    })),
  });
});
