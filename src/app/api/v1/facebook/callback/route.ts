import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { handleFacebookCallback } from "@/lib/facebook";
import { audit, notify } from "@/lib/notify";

/** GET /api/v1/facebook/callback — Meta redirects here after consent (or demo path). */
export async function GET(req: NextRequest) {
  const base = getBase(req);
  const fail = (msg: string) =>
    NextResponse.redirect(`${base}/?fb=error&msg=${encodeURIComponent(msg.slice(0, 180))}`);

  try {
    const url = new URL(req.url);
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    const demo = url.searchParams.get("demo");
    const err = url.searchParams.get("error");

    if (err) return fail(`Facebook consent was denied (${err})`);
    if (!state) return fail("Missing state in OAuth callback");

    const cookieState = req.cookies.get("sp_fb_oauth_state")?.value;
    if (!cookieState || cookieState !== state) {
      return fail("OAuth state mismatch — please try connecting again");
    }

    const user = await getSessionUser(req);
    if (!user) return fail("Session expired — sign in and try again");

    const account = await handleFacebookCallback(code, user.id, demo === "1");
    await audit(user, "channel.connect.oauth", "facebookAccount", account.id, {
      fbPageId: account.fbPageId,
      mode: account.mode,
    });
    await notify(
      user.id,
      "info",
      `Facebook connected: ${account.pageName}`,
      account.mode === "sandbox"
        ? "Connected in sandbox mode. Add Meta app credentials for real publishing."
        : "Connected via Meta Graph API OAuth.",
      undefined,
      `facebook:${account.id}`
    );

    const res = NextResponse.redirect(`${base}/?fb=connected`);
    res.cookies.delete("sp_fb_oauth_state");
    return res;
  } catch (e) {
    console.error("[fb-callback]", e instanceof Error ? e.message : e);
    return fail(e instanceof Error ? e.message : "OAuth callback failed");
  }
}

function getBase(req: NextRequest): string {
  const proto = req.headers.get("x-forwarded-proto") ?? "http";
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "localhost:3000";
  return `${proto}://${host}`;
}
