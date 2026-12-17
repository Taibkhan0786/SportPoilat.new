import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { handler, ok, parseBody, fail } from "@/lib/api";
import { audit, notify } from "@/lib/notify";
import { z } from "zod";

const linkSchema = z.object({
  /** optional — defaults to the user's login email prefix (before the @) */
  handle: z.string().max(80).optional(),
});

/**
 * POST /api/v1/channels/link-email — link a YouTube channel to the account via
 * the user's login email, WITHOUT the Google OAuth consent screen.
 *
 * Why this exists: the Google Cloud OAuth app runs in "Testing" mode, so Google
 * only allows whitelisted test users through the consent flow — every other
 * user would hit "access_blocked" when trying OAuth. Linking by email needs no
 * Google verification at all: the channel row is created with mode "email"
 * (same publish path as sandbox) and the user's YouTube handle is derived from
 * their login email prefix. When the OAuth app is verified later, the channel
 * can be upgraded to a real OAuth connection from the Channels page.
 */
export const POST = handler(async (req: NextRequest) => {
  const user = await requireUser(req);
  const body = await parseBody(req, linkSchema);

  const handleBase = (body.handle?.trim() || user.email.split("@")[0].trim())
    .replace(/^@+/, "")
    .replace(/[^a-zA-Z0-9._-]/g, "");
  if (!handleBase) return fail(400, "Could not derive a handle from your email — provide one manually.");
  const handle = `@${handleBase}`;

  // One email-linked channel per account — re-linking returns the existing one.
  const existing = await db.youTubeChannel.findFirst({
    where: { userId: user.id, mode: "email", status: "CONNECTED" },
  });
  if (existing) {
    return ok({
      channel: { ...existing, encryptedToken: undefined, scopes: undefined },
      linked: false,
      message: `Your account is already linked to ${existing.handle ?? existing.channelTitle} via email.`,
    });
  }

  // Same plan-limit guard as POST /channels.
  const { plan } = (await db.subscription.findUnique({ where: { userId: user.id }, include: { plan: true } })) ?? {};
  const currentCount = await db.youTubeChannel.count({ where: { userId: user.id, status: "CONNECTED" } });
  if (plan && currentCount >= plan.channelsLimit) {
    return fail(402, `Plan limit reached: ${plan.channelsLimit} channel(s) on ${plan.name}. Upgrade to connect more.`);
  }

  const channel = await db.youTubeChannel.create({
    data: {
      userId: user.id,
      // deterministic per-user id (stable across re-links, unique per handle)
      channelId: `UC_email_${handleBase.slice(0, 20).toLowerCase()}_${user.id.slice(-6)}`,
      channelTitle: handleBase,
      handle,
      description: "Linked via login email (no Google OAuth consent required).",
      status: "CONNECTED",
      mode: "email",
      settings: {
        create: {
          language: "English",
          voiceId: "tongtong",
          visualStyle: "cinematic",
        },
      },
    },
    include: { settings: true },
  });

  await audit(user, "channel.connect_email", "youtubeChannel", channel.id, { handle, mode: "email" });
  await notify(
    user.id,
    "info",
    `Channel linked: ${handle}`,
    "Your YouTube channel is linked via your login email. Publishing runs in sandbox mode until a real OAuth connection is added.",
    undefined,
    `channels:${channel.id}`
  );

  return ok({
    channel: { ...channel, encryptedToken: undefined, scopes: undefined },
    linked: true,
    message: `YouTube channel ${handle} linked via your login email (${user.email}).`,
  });
});
