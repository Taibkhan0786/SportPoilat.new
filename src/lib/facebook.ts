import { db } from "@/lib/db";
import { encryptField, decryptField } from "@/lib/password";
import type { FacebookAccount } from "@prisma/client";
import {
  getFacebookAppId,
  getFacebookAppSecret,
  getFacebookRedirectUri,
  getFacebookApiVersion,
  isFacebookConfigured,
} from "@/lib/ai/config";

/**
 * Facebook (Meta Graph API — Pages) integration.
 * Publishes videos/photos/text to a Facebook Page the user manages, and reads
 * + replies to Page comments (inbound query handling for the marketing assistant).
 * Mirrors the Instagram client pattern.
 *
 * OAuth: code → short-lived user token → long-lived user token → /me/accounts
 *   (Pages) → use the Page access_token returned there.
 *
 * Publishing:
 *   video: POST /{page-id}/videos (file_url + description)
 *   photo: POST /{page-id}/photos (url + caption)
 *   text:  POST /{page-id}/feed  (message)
 *
 * Sandbox: when no FB app credentials are configured, a demo Page is created
 * and publishFacebookPost simulates success.
 */

const FB_SCOPES = [
  "pages_manage_posts",
  "pages_read_engagement",
  "pages_show_list",
  "pages_messaging",
];

export const FACEBOOK_SCOPES = FB_SCOPES.slice();
export { isFacebookConfigured };

export async function getFacebookAuthUrl(state: string): Promise<string> {
  const appId = await getFacebookAppId();
  const redirectUri = await getFacebookRedirectUri();
  if (!appId || !redirectUri) {
    const params = new URLSearchParams({ demo: "1", state });
    return `/api/v1/facebook/callback?${params.toString()}`;
  }
  const version = await getFacebookApiVersion();
  const params = new URLSearchParams({
    client_id: appId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: FB_SCOPES.join(","),
    state,
  });
  return `https://www.facebook.com/${version}/dialog/oauth?${params.toString()}`;
}

type UpsertInput = {
  userId: string;
  fbPageId: string;
  pageName: string;
  category?: string | null;
  accessToken: string;
  tokenExpiresAt: Date | null;
  scopes: string;
  mode: "sandbox" | "oauth";
};

async function upsertFacebookAccount(input: UpsertInput): Promise<FacebookAccount> {
  const data = {
    fbPageId: input.fbPageId,
    pageName: input.pageName,
    category: input.category ?? null,
    accessToken: encryptField(input.accessToken),
    tokenExpiresAt: input.tokenExpiresAt,
    scopes: input.scopes,
    mode: input.mode,
    status: "CONNECTED" as const,
    lastSyncedAt: new Date(),
    lastSyncError: null,
  };
  const existing = await db.facebookAccount.findFirst({
    where: { userId: input.userId, fbPageId: input.fbPageId },
  });
  if (existing) return db.facebookAccount.update({ where: { id: existing.id }, data });
  return db.facebookAccount.create({ data: { userId: input.userId, ...data } });
}

export async function handleFacebookCallback(
  code: string | null,
  userId: string,
  demoMode = false
): Promise<FacebookAccount> {
  const [appId, appSecret, redirectUri, version] = await Promise.all([
    getFacebookAppId(),
    getFacebookAppSecret(),
    getFacebookRedirectUri(),
    getFacebookApiVersion(),
  ]);

  if (demoMode || !appId || !appSecret || !redirectUri) {
    return upsertFacebookAccount({
      userId,
      fbPageId: "demo-fb-page",
      pageName: "Demo Facebook Page",
      category: null,
      accessToken: "demo-access-token",
      tokenExpiresAt: null,
      scopes: FB_SCOPES.join(","),
      mode: "sandbox",
    });
  }

  // 1) code → short-lived user token
  const tokenRes = await fetch(`https://graph.facebook.com/${version}/oauth/access_token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ client_id: appId, client_secret: appSecret, redirect_uri: redirectUri, code }),
  });
  const tokenJson = (await tokenRes.json()) as { access_token?: string; error?: { message?: string } };
  if (tokenJson.error || !tokenJson.access_token) {
    throw new Error(`FB token: ${tokenJson.error?.message ?? "unknown error"}`);
  }
  const userToken = tokenJson.access_token;

  // 2) → long-lived user token
  const llUrl = new URL(`https://graph.facebook.com/${version}/oauth/access_token`);
  llUrl.searchParams.set("grant_type", "fb_exchange_token");
  llUrl.searchParams.set("client_id", appId);
  llUrl.searchParams.set("client_secret", appSecret);
  llUrl.searchParams.set("fb_exchange_token", userToken);
  const llRes = await fetch(llUrl);
  const ll = (await llRes.json()) as { access_token?: string; error?: { message?: string } };
  if (ll.error || !ll.access_token) throw new Error(`FB long-lived: ${ll.error?.message ?? "unknown"}`);
  const longToken = ll.access_token;

  // 3) Pages the user manages (Page access_token is long-lived for the Page)
  const meUrl = new URL(`https://graph.facebook.com/${version}/me/accounts`);
  meUrl.searchParams.set("access_token", longToken);
  meUrl.searchParams.set("fields", "id,name,category,access_token");
  const meRes = await fetch(meUrl);
  const me = (await meRes.json()) as {
    data?: { id?: string; name?: string; category?: string; access_token?: string }[];
    error?: { message?: string };
  };
  if (me.error) throw new Error(`FB pages: ${me.error.message}`);
  const page = me.data?.[0];
  if (!page?.id || !page.access_token) {
    throw new Error("No Facebook Page found. Create a Page and grant page-management access first.");
  }

  return upsertFacebookAccount({
    userId,
    fbPageId: page.id,
    pageName: page.name ?? "Facebook Page",
    category: page.category ?? null,
    accessToken: page.access_token,
    tokenExpiresAt: null,
    scopes: FB_SCOPES.join(","),
    mode: "oauth",
  });
}

export type PublishFacebookResult = {
  status: "published" | "mock_published" | "not_connected" | "failed";
  externalId?: string;
  externalUrl?: string;
  error?: string;
};

export async function publishFacebookPost(opts: {
  userId: string;
  videoUrl?: string;
  imageUrl?: string;
  message: string;
}): Promise<PublishFacebookResult> {
  const account = await db.facebookAccount.findFirst({
    where: { userId: opts.userId, status: "CONNECTED" },
    orderBy: { connectedAt: "desc" },
  });
  if (!account) return { status: "not_connected", error: "Facebook Page not connected." };

  const [appId, appSecret] = await Promise.all([getFacebookAppId(), getFacebookAppSecret()]);
  const version = await getFacebookApiVersion();

  if (!appId || !appSecret || account.mode === "sandbox") {
    const mockId = `mock-fb-${Date.now()}`;
    return { status: "mock_published", externalId: mockId, externalUrl: `https://www.facebook.com/${mockId}` };
  }

  const accessToken = account.accessToken ? decryptField(account.accessToken) : null;
  if (!accessToken) return { status: "failed", error: "Stored token corrupted" };

  try {
    const pageId = account.fbPageId;
    let res: Response;
    if (opts.videoUrl) {
      res = await fetch(`https://graph.facebook.com/${version}/${pageId}/videos`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ file_url: opts.videoUrl, description: opts.message.slice(0, 5000), access_token: accessToken }),
      });
    } else if (opts.imageUrl) {
      res = await fetch(`https://graph.facebook.com/${version}/${pageId}/photos`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: opts.imageUrl, caption: opts.message.slice(0, 5000), access_token: accessToken }),
      });
    } else {
      res = await fetch(`https://graph.facebook.com/${version}/${pageId}/feed`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: opts.message.slice(0, 5000), access_token: accessToken }),
      });
    }
    const json = (await res.json()) as { id?: string; post_id?: string; error?: { message?: string } };
    if (json.error) throw new Error(json.error.message ?? "FB publish failed");
    const id = json.id ?? json.post_id ?? "";
    await db.facebookAccount.update({ where: { id: account.id }, data: { lastSyncedAt: new Date() } }).catch(() => {});
    return { status: "published", externalId: id, externalUrl: `https://www.facebook.com/${id}` };
  } catch (e) {
    return { status: "failed", error: e instanceof Error ? e.message : "Facebook publish failed" };
  }
}

/* ---- Inbound comments (for the marketing assistant / inbox) ---- */

export async function listFacebookPageComments(
  account: FacebookAccount,
  accessToken: string
): Promise<{ id: string; from?: string; message?: string; postId?: string }[]> {
  const version = await getFacebookApiVersion();
  const url = new URL(`https://graph.facebook.com/${version}/${account.fbPageId}/posts`);
  url.searchParams.set("fields", "comments{message,from,id}");
  url.searchParams.set("access_token", accessToken);
  const res = await fetch(url);
  const data = (await res.json()) as {
    data?: { id?: string; comments?: { data?: { id: string; from?: { name: string }; message?: string }[] } }[];
  };
  const out: { id: string; from?: string; message?: string; postId?: string }[] = [];
  for (const post of data.data ?? []) {
    for (const c of post.comments?.data ?? []) {
      out.push({ id: c.id, from: c.from?.name, message: c.message, postId: post.id });
    }
  }
  return out;
}

export async function sendFacebookCommentReply(
  commentId: string,
  message: string,
  accessToken: string
): Promise<boolean> {
  const version = await getFacebookApiVersion();
  const res = await fetch(`https://graph.facebook.com/${version}/${commentId}/comments`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ message, access_token: accessToken }),
  });
  const json = (await res.json()) as { id?: string };
  return Boolean(json.id);
}
