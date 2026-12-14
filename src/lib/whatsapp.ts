import { db } from "@/lib/db";
import { encryptField, decryptField } from "@/lib/password";
import type { WhatsAppAccount } from "@prisma/client";
import {
  getWhatsAppPhoneNumberId,
  getWhatsAppToken,
  getWhatsAppWabaId,
  isWhatsAppConfigured,
} from "@/lib/ai/config";

export { isWhatsAppConfigured };

/**
 * WhatsApp Business Cloud API integration.
 *
 * Unlike YouTube/Instagram/LinkedIn, the WhatsApp Cloud API does NOT use a
 * per-user OAuth flow. The business configures a phone_number_id + a permanent
 * system-user access token (from the Meta Business Manager) once, in the Admin
 * panel. We store one WhatsAppAccount per tenant pointing at those shared
 * credentials (created lazily by ensureWhatsAppAccount).
 *
 * Sending (marketing broadcasts / replies):
 *   POST https://graph.facebook.com/v22.0/{phone_number_id}/messages
 *     text  : { messaging_product:"whatsapp", to, type:"text",  text:{ body } }
 *     image: { ... type:"image", image:{ link } }
 *     video: { ... type:"video", video:{ link } }
 *
 * Inbound: WhatsApp pushes messages to a webhook at
 *   /api/v1/webhooks/whatsapp  (configured in the Meta app dashboard).
 *
 * Sandbox: when no WhatsApp credentials are configured, sendWhatsAppMessage
 * simulates success with a mock message id.
 */

export async function ensureWhatsAppAccount(userId: string): Promise<WhatsAppAccount | null> {
  const existing = await db.whatsAppAccount.findFirst({ where: { userId } });
  if (existing) return existing;
  const [phoneId, token, wabaId] = await Promise.all([
    getWhatsAppPhoneNumberId(),
    getWhatsAppToken(),
    getWhatsAppWabaId(),
  ]);
  if (!phoneId || !token) return null; // WhatsApp not configured
  return db.whatsAppAccount.create({
    data: {
      userId,
      phoneNumberId: phoneId,
      wabaId: wabaId ?? null,
      displayName: "WhatsApp Business",
      accessToken: encryptField(token),
      mode: "cloud",
      status: "CONNECTED",
    },
  });
}

export type SendWhatsAppResult = {
  status: "sent" | "mock_sent" | "not_connected" | "failed";
  messageId?: string;
  error?: string;
};

export async function sendWhatsAppMessage(opts: {
  userId: string;
  to: string;
  text?: string;
  mediaUrl?: string;
  mediaType?: "image" | "video";
}): Promise<SendWhatsAppResult> {
  const account = await db.whatsAppAccount.findFirst({
    where: { userId: opts.userId, status: "CONNECTED" },
    orderBy: { connectedAt: "desc" },
  });
  if (!account) return { status: "not_connected", error: "WhatsApp not connected." };

  const token = account.accessToken ? decryptField(account.accessToken) : null;
  if (!token || account.mode === "sandbox") {
    return { status: "mock_sent", messageId: `mock-wa-${Date.now()}` };
  }

  const to = opts.to.replace(/[^\d]/g, "");
  let body: Record<string, unknown>;
  if (opts.mediaUrl && opts.mediaType === "image") {
    body = { messaging_product: "whatsapp", to, type: "image", image: { link: opts.mediaUrl } };
  } else if (opts.mediaUrl && opts.mediaType === "video") {
    body = { messaging_product: "whatsapp", to, type: "video", video: { link: opts.mediaUrl } };
  } else {
    body = { messaging_product: "whatsapp", to, type: "text", text: { body: (opts.text ?? "").slice(0, 4096) } };
  }

  try {
    const res = await fetch(`https://graph.facebook.com/v22.0/${account.phoneNumberId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    const json = (await res.json()) as { messages?: { id?: string }[]; error?: { message?: string } };
    if (json.error) throw new Error(json.error.message ?? "WhatsApp send failed");
    const messageId = json.messages?.[0]?.id ?? `wa-${Date.now()}`;
    await db.whatsAppAccount.update({ where: { id: account.id }, data: { lastSyncedAt: new Date() } }).catch(() => {});
    return { status: "sent", messageId };
  } catch (e) {
    return { status: "failed", error: e instanceof Error ? e.message : "WhatsApp send failed" };
  }
}
