import { db } from "@/lib/db";
import { encryptField, decryptField } from "@/lib/password";
import type { InstagramAccount } from "@prisma/client";
import {
  getInstagramAppId,
  getInstagramAppSecret,
  getInstagramRedirectUri,
  getInstagramApiVersion,
  isInstagramConfigured,
} from "@/lib/ai/config";

/**
 * Instagram (Meta Graph API — Content Publishing API) integration.
 *
 * OAuth flow (port of ReelMate AI's connections.js / publish.js):
 *   1. GET  /dialog/oauth               → user consents, Meta redirects back
 *   2. POST /oauth/access_token          → short-lived user access token
 *   3. GET  /oauth/access_token           → long-lived token (fb_exchange_token)
 *   4. GET  /me/accounts                 → Facebook Pages the user manages
 *   5. GET  /{page-id}?fields=instagram_business_account  → IG business account id
 *   6. GET  /{ig-business-account-id}?fields=username,name,profile_picture_url,followers_count,media_count
 *
 * Reels publishing (2-step Content Publishing API):
 *   1. POST /{ig-user-id}/media          → create a REELS container
 *   2. POST /{ig-user-id}/media_publish  → publish the container
 *
 * Sandbox / demo mode: when no INSTAGRAM_APP_ID is configured (admin panel
 * or env) we still create an InstagramAccount row so the pipeline can be
 * exercised end-to-end, and publishInstagramReel simulates success with a
 * mock media id.
 *
 * Credentials resolution (async, DB-backed with env fallback):
 *   - INSTAGRAM_APP_ID              (admin: encrypted in AppSetting, fallback INSTAGRAM_APP_ID env)
 *   - INSTAGRAM_APP_SECRET          (admin: encrypted in AppSetting, fallback INSTAGRAM_APP_SECRET env)
 *   - INSTAGRAM_REDIRECT_URI        (admin: plain in AppSetting, fallback INSTAGRAM_REDIRECT_URI env)
 *   - INSTAGRAM_GRAPH_API_VERSION   (admin: plain in AppSetting, fallback env, default: v22.0)
 *
 * The async getters live in @/lib/ai/config (cached in memory with a short
 * TTL) and are re-exported below for backwards compatibility with existing
 * callers of this module (e.g. /api/v1/instagram/accounts).
 */

const IG_SCOPES = [
  "instagram_basic",
  "instagram_content_publish",
  "pages_show_list",
];

export const INSTAGRAM_SCOPES = IG_SCOPES.slice();

// Re-export the async DB-backed config getters so existing callers of this
// module keep compiling — they now just need to `await` the result.
export {
  getInstagramAppId,
  getInstagramAppSecret,
  getInstagramRedirectUri,
  getInstagramApiVersion,
  isInstagramConfigured,
};

/**
 * Build the Meta OAuth dialog URL (or the in-app demo callback URL when no
 * INSTAGRAM_APP_ID is configured). The `state` should be a random signed
 * value stored in an httpOnly cookie and verified in the callback.
 */
export async function getInstagramAuthUrl(state: string): Promise<string> {
  const appId = await getInstagramAppId();
  const redirectUri = await getInstagramRedirectUri();
  if (!appId || !redirectUri) {
    // Sandbox / demo: the callback handler will create a demo connection.
    const params = new URLSearchParams({ demo: "1", state });
    return `/api/v1/instagram/callback?${params.toString()}`;
  }
  const version = await getInstagramApiVersion();
  const params = new URLSearchParams({
    client_id: appId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: IG_SCOPES.join(","),
    state,
  });
  return `https://www.facebook.com/${version}/dialog/oauth?${params.toString()}`;
}

type UpsertInput = {
  userId: string;
  igUserId: string;
  username: string;
  name: string | null;
  profilePic: string | null;
  followers: number;
  mediaCount: number;
  accessToken: string;
  tokenExpiresAt: Date | null;
  scopes: string;
  mode: "sandbox" | "oauth";
};

/** Upsert an InstagramAccount row keyed on (userId, igUserId). */
async function upsertInstagramAccount(input: UpsertInput): Promise<InstagramAccount> {
  const data = {
    igUserId: input.igUserId,
    username: input.username,
    name: input.name,
    profilePic: input.profilePic,
    followers: input.followers,
    mediaCount: input.mediaCount,
    encryptedToken: encryptField(input.accessToken),
    tokenExpiresAt: input.tokenExpiresAt,
    scopes: input.scopes,
    mode: input.mode,
    status: "CONNECTED" as const,
    lastSyncedAt: new Date(),
    lastSyncError: null,
  };

  const existing = await db.instagramAccount.findFirst({
    where: { userId: input.userId, igUserId: input.igUserId },
  });
  if (existing) {
    return db.instagramAccount.update({ where: { id: existing.id }, data });
  }
  return db.instagramAccount.create({
    data: { userId: input.userId, ...data },
  });
}

/**
 * Handle the OAuth callback:
 *   - sandbox / demo: creates an InstagramAccount row with mode="sandbox"
 *   - real: exchanges the code → short-lived → long-lived token, then resolves
 *     the IG business account id + profile via the linked Facebook Page.
 *
 * Returns the saved InstagramAccount row.
 */
export async function handleInstagramCallback(
  code: string | null,
  userId: string,
  demoMode = false
): Promise<InstagramAccount> {
  const [appId, appSecret, redirectUri, version] = await Promise.all([
    getInstagramAppId(),
    getInstagramAppSecret(),
    getInstagramRedirectUri(),
    getInstagramApiVersion(),
  ]);

  // Sandbox / demo connection (no app credentials)
  if (demoMode || !appId || !appSecret || !redirectUri) {
    return upsertInstagramAccount({
      userId,
      igUserId: "demo-ig-account",
      username: "demo.instagram",
      name: "Demo Instagram Account",
      profilePic: null,
      followers: 0,
      mediaCount: 0,
      accessToken: "demo-access-token",
      tokenExpiresAt: null,
      scopes: IG_SCOPES.join(","),
      mode: "sandbox",
    });
  }

  // 1) Exchange authorization code → short-lived user access token
  const tokenRes = await fetch(`https://graph.facebook.com/${version}/oauth/access_token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_id: appId,
      client_secret: appSecret,
      redirect_uri: redirectUri,
      code,
    }),
  });
  const tokenJson = (await tokenRes.json()) as { access_token?: string; error?: { message?: string } };
  if (tokenJson.error || !tokenJson.access_token) {
    throw new Error(`IG token: ${tokenJson.error?.message ?? "unknown error"}`);
  }
  const shortLivedToken = tokenJson.access_token;

  // 2) Exchange → long-lived token
  const llUrl = new URL(`https://graph.facebook.com/${version}/oauth/access_token`);
  llUrl.searchParams.set("grant_type", "fb_exchange_token");
  llUrl.searchParams.set("client_id", appId);
  llUrl.searchParams.set("client_secret", appSecret);
  llUrl.searchParams.set("fb_exchange_token", shortLivedToken);
  const llRes = await fetch(llUrl);
  const ll = (await llRes.json()) as { access_token?: string; expires_in?: number; error?: { message?: string } };
  if (ll.error || !ll.access_token) {
    throw new Error(`IG long-lived: ${ll.error?.message ?? "unknown error"}`);
  }
  const accessToken = ll.access_token;
  const tokenExpiresAt = ll.expires_in ? new Date(Date.now() + ll.expires_in * 1000) : null;

  // 3) Find the Facebook Page the user manages (requires pages_show_list)
  const meUrl = new URL(`https://graph.facebook.com/${version}/me/accounts`);
  meUrl.searchParams.set("access_token", accessToken);
  const meRes = await fetch(meUrl);
  const me = (await meRes.json()) as { data?: { id?: string; name?: string }[]; error?: { message?: string } };
  if (me.error) throw new Error(`IG accounts: ${me.error.message}`);
  const page = me.data?.[0];
  if (!page?.id) {
    throw new Error(
      "No Facebook Page linked to this account. Convert your Instagram account to a Business account and link a Facebook Page first."
    );
  }

  // 4) Resolve the IG business account id from the page
  const pageUrl = new URL(`https://graph.facebook.com/${version}/${page.id}`);
  pageUrl.searchParams.set("fields", "instagram_business_account");
  pageUrl.searchParams.set("access_token", accessToken);
  const pageRes = await fetch(pageUrl);
  const pageJson = (await pageRes.json()) as {
    instagram_business_account?: { id?: string };
    error?: { message?: string };
  };
  if (pageJson.error) throw new Error(`IG page lookup: ${pageJson.error.message}`);
  const igUserId = pageJson.instagram_business_account?.id;
  if (!igUserId) {
    throw new Error("No Instagram business account linked to this Facebook Page.");
  }

  // 5) Fetch the IG profile (username, name, profile pic, followers, media count)
  const profUrl = new URL(`https://graph.facebook.com/${version}/${igUserId}`);
  profUrl.searchParams.set(
    "fields",
    "username,name,profile_picture_url,followers_count,media_count"
  );
  profUrl.searchParams.set("access_token", accessToken);
  const profRes = await fetch(profUrl);
  const profile = (await profRes.json()) as {
    username?: string;
    name?: string;
    profile_picture_url?: string;
    followers_count?: string | number;
    media_count?: string | number;
    error?: { message?: string };
  };
  if (profile.error) throw new Error(`IG profile: ${profile.error.message}`);

  return upsertInstagramAccount({
    userId,
    igUserId,
    username: profile.username ?? "instagram",
    name: profile.name ?? null,
    profilePic: profile.profile_picture_url ?? null,
    followers: parseInt(String(profile.followers_count ?? "0"), 10),
    mediaCount: parseInt(String(profile.media_count ?? "0"), 10),
    accessToken,
    tokenExpiresAt,
    scopes: IG_SCOPES.join(","),
    mode: "oauth",
  });
}

export type PublishReelResult = {
  status: "published" | "mock_published" | "not_connected" | "failed";
  instagramMediaId?: string;
  instagramUrl?: string;
  error?: string;
};

/**
 * Publish a Reel via the Meta Content Publishing API (2-step flow:
 *   /media → /media_publish). In sandbox mode (no INSTAGRAM_APP_ID configured)
 *   the call is simulated and a mock media id is returned.
 *
 * The `videoUrl` must be a publicly-resolvable HTTPS URL when in real mode —
 * the IG API fetches the video from that URL. In sandbox mode the URL is
 * ignored.
 */
export async function publishInstagramReel(opts: {
  userId: string;
  videoUrl: string;
  caption: string;
}): Promise<PublishReelResult> {
  const account = await db.instagramAccount.findFirst({
    where: { userId: opts.userId, status: "CONNECTED" },
    orderBy: { connectedAt: "desc" },
  });
  if (!account) {
    return {
      status: "not_connected",
      error: "Instagram account not connected. Connect it first in Settings.",
    };
  }

  const [appId, appSecret, version] = await Promise.all([
    getInstagramAppId(),
    getInstagramAppSecret(),
    getInstagramApiVersion(),
  ]);

  // Sandbox / demo mode (no app credentials): simulate success
  if (!appId || !appSecret) {
    const mockId = `mock-ig-${Date.now()}`;
    return {
      status: "mock_published",
      instagramMediaId: mockId,
      instagramUrl: `https://www.instagram.com/reel/${mockId}/`,
    };
  }

  const accessToken = account.encryptedToken ? decryptField(account.encryptedToken) : null;
  if (!accessToken) {
    return { status: "failed", error: "Stored access token is corrupted" };
  }
  const igUserId = account.igUserId;
  if (!igUserId) {
    return { status: "failed", error: "Instagram user id missing" };
  }

  try {
    // Step 1: create the REELS media container
    const containerRes = await fetch(
      `https://graph.facebook.com/${version}/${igUserId}/media`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          media_type: "REELS",
          video_url: opts.videoUrl,
          caption: opts.caption.slice(0, 2200),
          access_token: accessToken,
        }),
      }
    );
    const container = (await containerRes.json()) as { id?: string; error?: { message?: string } };
    if (container.error || !container.id) {
      throw new Error(`IG container failed: ${container.error?.message ?? "no container id"}`);
    }
    const containerId = container.id;

    // Step 2: publish the container
    const pubRes = await fetch(
      `https://graph.facebook.com/${version}/${igUserId}/media_publish`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          creation_id: containerId,
          access_token: accessToken,
        }),
      }
    );
    const pub = (await pubRes.json()) as { id?: string; error?: { message?: string } };
    if (pub.error || !pub.id) {
      throw new Error(`IG publish failed: ${pub.error?.message ?? "no media id"}`);
    }

    // mark the account as last-used
    await db.instagramAccount
      .update({ where: { id: account.id }, data: { lastSyncedAt: new Date() } })
      .catch(() => {});

    return {
      status: "published",
      instagramMediaId: pub.id,
      instagramUrl: `https://www.instagram.com/reel/${pub.id}/`,
    };
  } catch (e) {
    const message = e instanceof Error ? e.message : "Instagram publish failed";
    return { status: "failed", error: message };
  }
}
