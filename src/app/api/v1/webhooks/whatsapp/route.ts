import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAiSetting } from "@/lib/ai/config";
import { sendWhatsAppMessage } from "@/lib/whatsapp";
import { draftReply } from "@/lib/marketing/assistant";

/**
 * WhatsApp Business Cloud API webhook.
 *   GET  — Meta verification (hub.challenge echo when verify_token matches).
 *   POST — inbound messages from followers. Each inbound message is stored as a
 *          Conversation + InboundMessage, then an AI auto-reply is drafted and
 *          sent back (real Cloud API send, or mock in sandbox mode).
 *
 * Configure this URL in the Meta app dashboard (Webhooks → WhatsApp).
 */
export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge");
  const verifyToken = (await getAiSetting("whatsapp_verify_token", false)) ?? "shortspilot";
  if (mode === "subscribe" && token === verifyToken) {
    return new NextResponse(challenge ?? "", { status: 200 });
  }
  return new NextResponse("Forbidden", { status: 403 });
}

export async function POST(req: NextRequest) {
  try {
    const payload = (await req.json()) as {
      entry?: {
        changes?: {
          value?: {
            messaging_product?: string;
            messages?: { from: string; id: string; type?: string; text?: { body: string } }[];
            metadata?: { phone_number_id: string };
          };
        }[];
      }[];
    };
    const value = payload.entry?.[0]?.changes?.[0]?.value;
    const msg = value?.messages?.[0];
    if (!msg || !value) return NextResponse.json({ status: "ignored" }, { status: 200 });

    const phoneId = value.metadata?.phone_number_id ?? "";
    const account = await db.whatsAppAccount.findFirst({
      where: { phoneNumberId: phoneId, status: "CONNECTED" },
    });
    if (!account) return NextResponse.json({ status: "no_account" }, { status: 200 });

    const text = msg.text?.body ?? "";
    const sender = msg.from;
    const threadId = `wa:${sender}`;

    const conv = await db.conversation.upsert({
      where: { platform_threadId: { platform: "whatsapp", threadId } },
      update: { lastMessageAt: new Date(), status: "OPEN", senderHandle: sender },
      create: {
        userId: account.userId,
        platform: "whatsapp",
        threadId,
        senderHandle: sender,
        senderName: sender,
        status: "OPEN",
      },
    });

    await db.inboundMessage.create({
      data: { conversationId: conv.id, direction: "inbound", text, externalId: msg.id },
    });

    // AI auto-reply
    try {
      const profile = await db.userProfile.findUnique({ where: { userId: account.userId } });
      const reply = await draftReply({ message: text, senderName: sender, context: profile?.niche });
      const sent = await sendWhatsAppMessage({ userId: account.userId, to: sender, text: reply });
      if (sent.status === "sent" || sent.status === "mock_sent") {
        await db.inboundMessage.create({
          data: { conversationId: conv.id, direction: "outbound", text: reply, externalId: sent.messageId, aiGenerated: true },
        });
        await db.conversation.update({
          where: { id: conv.id },
          data: { status: "REPLIED", lastMessageAt: new Date() },
        });
      }
    } catch (e) {
      console.error("[wa-webhook] reply failed", e instanceof Error ? e.message : e);
    }
  } catch (e) {
    console.error("[wa-webhook]", e instanceof Error ? e.message : e);
  }
  return NextResponse.json({ status: "ok" }, { status: 200 });
}
