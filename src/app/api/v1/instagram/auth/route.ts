import { NextRequest } from "next/server";
import crypto from "crypto";
import { requireUser } from "@/lib/auth";
import { handler, ok } from "@/lib/api";
import { getInstagramAuthUrl } from "@/lib/instagram";

/**
 * GET /api/v1/instagram/auth — start the Meta OAuth 2.0 consent flow.
 *
 * Returns `{ url }` for the SPA to redirect to. A signed state is stored in an
 * httpOnly cookie (`sp_ig_oauth_state`) and verified in the callback to
 * prevent CSRF. When no INSTAGRAM_APP_ID is configured the URL is the in-app
 * demo callback so the sandbox connection can be created immediately.
 */
export const GET = handler(async (req: NextRequest) => {
  await requireUser(req); // must be signed in to connect an account

  const state = crypto.randomBytes(24).toString("hex");
  let url = await getInstagramAuthUrl(state);

  // If the URL is relative (sandbox/demo mode), make it absolute using the
  // request origin so it works both in the browser AND for direct API testing.
  if (url.startsWith("/")) {
    const proto = req.headers.get("x-forwarded-proto") ?? "http";
    const host = req.headers.get("host") ?? "localhost:3000";
    url = `${proto}://${host}${url}`;
  }

  const res = ok({ url });
  res.cookies.set("sp_ig_oauth_state", state, {
    httpOnly: true,
    sameSite: "lax",
    secure: (req.headers.get("x-forwarded-proto") ?? "http") === "https",
    path: "/",
    maxAge: 600, // 10 minutes to complete consent
  });
  return res;
});
