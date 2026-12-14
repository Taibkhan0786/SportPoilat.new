import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { requireUser, HttpError } from "@/lib/auth";
import { handler, ok, parseBody } from "@/lib/api";
import { z } from "zod";
import { decryptField } from "@/lib/password";
import { draftReply } from "@/lib/marketing/assistant";
import { sendWhatsAppMessage } from "@/lib/whatsapp";
import { sendFacebookCommentReply } from "@/lib/facebook";

/**
 * GET /api/v1/inbox/[id] — full message thread for one conversation.
 * POST /api/v1/inbox/[id] — reply (manual text, or { ai: true } to draft via AI).
 */
export const GET = handler(async (req: NextRequest, ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const conv = await db.conversation.findUnique({
    where: { id },
    include: { messages: { orderBy: { sentAt: "asc" } } },
  });
  if (!conv || conv.userId !== user.id) throw new HttpError(404, "Conversation not found");
  return ok({ conversation: conv });
});

const replySchema = z.object({
  text: z.string().min(1).max(4000),
  ai: z.boolean().optional(), // when true, ignore `text` and draft an AI reply from the latest inbound message
});

export const POST = handler(async (req: NextRequest, ctx) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const body = await parseBody(req, replySchema);

  const conv = await db.conversation.findUnique({
    where: { id },
    include: { messages: { orderBy: { sentAt: "desc" }, take: 1 } },
  });
  if (!conv || conv.userId !== user.id) throw new HttpError(404, "Conversation not found");

  let text = body.text;
  if (body.ai) {
    const lastInbound = conv.messages.find((m) => m.direction === "inbound");
    text = await draftReply({
      message: lastInbound?.text ?? "",
      senderName: conv.senderName ?? undefined,
    });
  }

  // send on the platform (best-effort; the outbound message is always recorded)
  if (conv.platform === "whatsapp") {
    await sendWhatsAppMessage({ userId: user.id, to: conv.senderHandle ?? "", text }).catch(() => {});
  } else if (conv.platform === "facebook") {
    const acc = await db.facebookAccount.findFirst({ where: { userId: user.id, status: "CONNECTED" } });
    if (acc?.accessToken) {
      await sendFacebookCommentReply(conv.threadId, text, decryptField(acc.accessToken) ?? "").catch(() => {});
    }
  }
  // instagram / linkedin / youtube: outbound stored; platform-specific send wired per provider.

  await db.inboundMessage.create({
    data: { conversationId: conv.id, direction: "outbound", text, aiGenerated: !!body.ai },
  });
  await db.conversation.update({
    where: { id: conv.id },
    data: { status: "REPLIED", lastMessageAt: new Date() },
  });
  return ok({ sent: true, text });
});
