import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { handler, ok } from "@/lib/api";

/**
 * GET /api/v1/inbox — list inbound conversations across all connected platforms
 * (youtube / instagram / facebook / linkedin / whatsapp). Optional ?platform= filter.
 */
export const GET = handler(async (req: NextRequest) => {
  const user = await requireUser(req);
  const url = new URL(req.url);
  const platform = url.searchParams.get("platform");
  const conversations = await db.conversation.findMany({
    where: { userId: user.id, ...(platform ? { platform } : {}) },
    orderBy: { lastMessageAt: "desc" },
    take: 100,
    include: {
      messages: { orderBy: { sentAt: "desc" }, take: 1 },
    },
  });
  return ok({ conversations });
});
