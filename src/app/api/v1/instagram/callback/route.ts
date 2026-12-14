import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { handleInstagramCallback } from "@/lib/instagram";
import { audit, notify } from "@/lib/notify";

/**
 * GET /api/v1/instagram/callback — Meta redirects back here after consent
 * (or the demo path is hit directly when no INSTAGRAM_APP_ID is configured).
 * Exchanges the code for a long-lived token, fetches the IG user profile,
 * then redirects the SPA back to /?ig=connected (or ?ig=error&msg=…).
 */
export async function GET(req: NextRequest) {
  const base = getBase(req);
  const fail = (msg: string) =>
    NextResponse.redirect(`${base}/?ig=error&msg=${encodeURIComponent(msg.slice(0, 180))}`);

  try {
    const url = new URL(req.url);
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    const demo = url.searchParams.get("demo");
    const err = url.searchParams.get("error");

    if (err) return fail(`Instagram consent was denied (${err})`);
    if (!state) return fail("Missing state in OAuth callback");

    // CSRF: state cookie must match
    const cookieState = req.cookies.get("sp_ig_oauth_state")?.value;
    if (!cookieState || cookieState !== state) {
      return fail("OAuth state mismatch — please try connecting again");
    }

    const user = await getSessionUser(req);
    if (!user) return fail("Session expired — sign in and try again");

    const account = await handleInstagramCallback(code, user.id, demo === "1");

    await audit(user, "channel.connect.oauth", "instagramAccount", account.id, {
      igUserId: account.igUserId,
      mode: account.mode,
    });
    await notify(
      user.id,
      "info",
      `Instagram connected: ${account.username}`,
      account.mode === "sandbox"
        ? "Connected in sandbox mode. Add Meta app credentials for real publishing."
        : "Connected via Meta Graph API OAuth.",
      undefined,
      `instagram:${account.id}`
    );

    const res = NextResponse.redirect(`${base}/?ig=connected`);
    res.cookies.delete("sp_ig_oauth_state");
    return res;
  } catch (e) {
    console.error("[ig-callback]", e instanceof Error ? e.message : e);
    return fail(e instanceof Error ? e.message : "OAuth callback failed");
  }
}

function getBase(req: NextRequest): string {
  const proto = req.headers.get("x-forwarded-proto") ?? "http";
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "localhost:3000";
  return `${proto}://${host}`;
}
