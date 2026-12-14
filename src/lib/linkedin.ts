import { db } from "@/lib/db";
import { encryptField, decryptField } from "@/lib/password";
import type { LinkedInAccount } from "@prisma/client";
import {
  getLinkedInClientId,
  getLinkedInClientSecret,
  getLinkedInRedirectUri,
  isLinkedInConfigured,
} from "@/lib/ai/config";

/**
 * LinkedIn (OAuth2 + Posts API) integration.
 * Publishes text/link posts to the user's LinkedIn feed.
 *
 * OAuth 2.0:
 *   1. GET https://www.linkedin.com/oauth/v2/authorization → consent
 *   2. POST https://www.linkedin.com/oauth/v2/accessToken → access token
 *   3. GET https://api.linkedin.com/v2/userinfo → person sub + name
 *
 * Publishing: POST https://api.linkedin.com/rest/posts (Posts API, author = urn:li:person:<sub>).
 *   For media a 2-step register+upload flow is needed; here we publish a text
 *   post with the media URL inline (LinkedIn renders the link preview).
 *
 * Sandbox: when no LinkedIn client credentials are configured, a demo profile
 * is created and publishLinkedInPost simulates success.
 */

const LI_SCOPES = [
  "openid",
  "profile",
  "w_member_social",
  "r_organization_social",
  "rw_organization_admin",
];

export const LINKEDIN_SCOPES = LI_SCOPES.slice();
export { isLinkedInConfigured };

export async function getLinkedInAuthUrl(state: string): Promise<string> {
  const clientId = await getLinkedInClientId();
  const redirectUri = await getLinkedInRedirectUri();
  if (!clientId || !redirectUri) {
    const params = new URLSearchParams({ demo: "1", state });
    return `/api/v1/linkedin/callback?${params.toString()}`;
  }
  const params = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: LI_SCOPES.join(" "),
    state,
  });
  return `https://www.linkedin.com/oauth/v2/authorization?${params.toString()}`;
}

async function upsertLinkedInAccount(input: {
  userId: string;
  liPersonId: string;
  name: string;
  headline?: string | null;
  accessToken: string;
  tokenExpiresAt: Date | null;
  scopes: string;
  mode: "sandbox" | "oauth";
}): Promise<LinkedInAccount> {
  const data = {
    liPersonId: input.liPersonId,
    name: input.name,
    headline: input.headline ?? null,
    accessToken: encryptField(input.accessToken),
    tokenExpiresAt: input.tokenExpiresAt,
    scopes: input.scopes,
    mode: input.mode,
    status: "CONNECTED" as const,
    lastSyncedAt: new Date(),
    lastSyncError: null,
  };
  const existing = await db.linkedInAccount.findFirst({
    where: { userId: input.userId, liPersonId: input.liPersonId },
  });
  if (existing) return db.linkedInAccount.update({ where: { id: existing.id }, data });
  return db.linkedInAccount.create({ data: { userId: input.userId, ...data } });
}

export async function handleLinkedInCallback(
  code: string | null,
  userId: string,
  demoMode = false
): Promise<LinkedInAccount> {
  const [clientId, clientSecret, redirectUri] = await Promise.all([
    getLinkedInClientId(),
    getLinkedInClientSecret(),
    getLinkedInRedirectUri(),
  ]);

  if (demoMode || !clientId || !clientSecret || !redirectUri) {
    return upsertLinkedInAccount({
      userId,
      liPersonId: "demo-li-person",
      name: "Demo LinkedIn User",
      headline: null,
      accessToken: "demo-access-token",
      tokenExpiresAt: null,
      scopes: LI_SCOPES.join(" "),
      mode: "sandbox",
    });
  }

  // 1) exchange code → access token
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code: code ?? "",
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: redirectUri,
  });
  const tokenRes = await fetch("https://www.linkedin.com/oauth/v2/accessToken", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  const tokenJson = (await tokenRes.json()) as {
    access_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };
  if (!tokenJson.access_token) {
    throw new Error(`LI token: ${tokenJson.error_description ?? tokenJson.error ?? "unknown"}`);
  }
  const accessToken = tokenJson.access_token;
  const tokenExpiresAt = tokenJson.expires_in
    ? new Date(Date.now() + tokenJson.expires_in * 1000)
    : null;

  // 2) fetch profile (OpenID Connect userinfo)
  const profRes = await fetch("https://api.linkedin.com/v2/userinfo", {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const prof = (await profRes.json()) as {
    sub?: string;
    name?: string;
    given_name?: string;
    family_name?: string;
    headline?: string;
  };
  const liPersonId = prof.sub ?? "unknown";
  const name =
    prof.name ??
    `${prof.given_name ?? ""} ${prof.family_name ?? ""}`.trim() ??
    "LinkedIn User";

  return upsertLinkedInAccount({
    userId,
    liPersonId,
    name,
    headline: prof.headline ?? null,
    accessToken,
    tokenExpiresAt,
    scopes: LI_SCOPES.join(" "),
    mode: "oauth",
  });
}

export type PublishLinkedInResult = {
  status: "published" | "mock_published" | "not_connected" | "failed";
  externalId?: string;
  externalUrl?: string;
  error?: string;
};

export async function publishLinkedInPost(opts: {
  userId: string;
  text: string;
  mediaUrl?: string;
}): Promise<PublishLinkedInResult> {
  const account = await db.linkedInAccount.findFirst({
    where: { userId: opts.userId, status: "CONNECTED" },
    orderBy: { connectedAt: "desc" },
  });
  if (!account) return { status: "not_connected", error: "LinkedIn account not connected." };

  if (account.mode === "sandbox") {
    const mockId = `mock-li-${Date.now()}`;
    return { status: "mock_published", externalId: mockId, externalUrl: `https://www.linkedin.com/feed/update/${mockId}/` };
  }

  const accessToken = account.accessToken ? decryptField(account.accessToken) : null;
  if (!accessToken) return { status: "failed", error: "Stored token corrupted" };

  try {
    const author = `urn:li:person:${account.liPersonId}`;
    const commentary = (opts.mediaUrl ? `${opts.text}\n${opts.mediaUrl}` : opts.text).slice(0, 3000);
    const res = await fetch("https://api.linkedin.com/rest/posts", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        Authorization: `Bearer ${accessToken}`,
        "X-Restli-Protocol-Version": "2.0.0",
        "LinkedIn-Version": "202401",
      },
      body: JSON.stringify({
        author,
        lifecycle: "urn:li:lc:org:published",
        visibility: "PUBLIC",
        commentary,
      }),
    });
    const json = (await res.json()) as { id?: string; message?: string };
    if (!res.ok) throw new Error(json.message ?? "LinkedIn publish failed");
    await db.linkedInAccount.update({ where: { id: account.id }, data: { lastSyncedAt: new Date() } }).catch(() => {});
    return { status: "published", externalId: json.id ?? "", externalUrl: `https://www.linkedin.com/feed/update/${json.id ?? ""}/` };
  } catch (e) {
    return { status: "failed", error: e instanceof Error ? e.message : "LinkedIn publish failed" };
  }
}
