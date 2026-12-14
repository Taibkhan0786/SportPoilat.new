import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAiSetting } from "@/lib/ai/config";
import { decryptField } from "@/lib/password";
import { draftReply } from "@/lib/marketing/assistant";
import { sendFacebookCommentReply } from "@/lib/facebook";

/**
 * Unified Meta webhook for Facebook Page messages + Instagram DMs.
 *   GET  — Meta verification (hub.challenge echo).
 *   POST — inbound messaging events. `payload.object` decides the platform:
 *          "page" → facebook, "instagram" → instagram. Each message is stored as
 *          a Conversation + InboundMessage, then an AI auto-reply is drafted and
 *          sent (Facebook via send API; Instagram stored + DM-reply wired later).
 *
 * Configure this URL in the Meta app dashboard (Webhooks → Page / Instagram).
 */
export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge");
  const verifyToken = (await getAiSetting("meta_verify_token", false)) ?? "shortspilot";
  if (mode === "subscribe" && token === verifyToken) {
    return new NextResponse(challenge ?? "", { status: 200 });
  }
  return new NextResponse("Forbidden", { status: 403 });
}

export async function POST(req: NextRequest) {
  try {
    const payload = (await req.json()) as {
      object?: string;
      entry?: {
        id?: string;
        messaging?: {
          sender?: { id?: string };
          recipient?: { id?: string };
          message?: { mid?: string; text?: string };
          timestamp?: number;
        }[];
      }[];
    };
    const object = payload.object ?? "";
    const platform = object === "instagram" ? "instagram" : "facebook";
    const evt = payload.entry?.[0]?.messaging?.[0];
    if (!evt?.message?.text) return NextResponse.json({ status: "ignored" }, { status: 200 });

    const senderId = evt.sender?.id ?? "unknown";
    const text = evt.message.text;
    const threadId = `${platform}:${senderId}`;
    const recipientId = evt.recipient?.id ?? "";

    // resolve the tenant from the recipient id (Page id / IG business account id)
    let userId: string | null = null;
    if (platform === "facebook") {
      const acc = await db.facebookAccount.findFirst({ where: { fbPageId: recipientId, status: "CONNECTED" } });
      userId = acc?.userId ?? null;
    } else {
      const acc = await db.instagramAccount.findFirst({ where: { igUserId: recipientId, status: "CONNECTED" } });
      userId = acc?.userId ?? null;
    }
    if (!userId) return NextResponse.json({ status: "no_account" }, { status: 200 });

    const conv = await db.conversation.upsert({
      where: { platform_threadId: { platform, threadId } },
      update: { lastMessageAt: new Date(), status: "OPEN", senderHandle: senderId },
      create: { userId, platform, threadId, senderHandle: senderId, senderName: senderId, status: "OPEN" },
    });
    await db.inboundMessage.create({
      data: { conversationId: conv.id, direction: "inbound", text, externalId: evt.message.mid },
    });

    try {
      const profile = await db.userProfile.findUnique({ where: { userId } });
      const reply = await draftReply({ message: text, senderName: senderId, context: profile?.niche });
      if (platform === "facebook") {
        const acc = await db.facebookAccount.findFirst({ where: { userId, status: "CONNECTED" } });
        if (acc?.accessToken) {
          await sendFacebookCommentReply(threadId, reply, decryptField(acc.accessToken) ?? "").catch(() => {});
        }
      }
      await db.inboundMessage.create({
        data: { conversationId: conv.id, direction: "outbound", text: reply, aiGenerated: true },
      });
      await db.conversation.update({
        where: { id: conv.id },
        data: { status: "REPLIED", lastMessageAt: new Date() },
      });
    } catch (e) {
      console.error("[meta-webhook] reply failed", e instanceof Error ? e.message : e);
    }
  } catch (e) {
    console.error("[meta-webhook]", e instanceof Error ? e.message : e);
  }
  return NextResponse.json({ status: "ok" }, { status: 200 });
}
