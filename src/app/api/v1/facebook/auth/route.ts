import { NextRequest } from "next/server";
import crypto from "crypto";
import { requireUser } from "@/lib/auth";
import { handler, ok } from "@/lib/api";
import { getFacebookAuthUrl } from "@/lib/facebook";

/** GET /api/v1/facebook/auth — start the Meta OAuth flow for a Facebook Page. */
export const GET = handler(async (req: NextRequest) => {
  await requireUser(req);
  const state = crypto.randomBytes(24).toString("hex");
  let url = await getFacebookAuthUrl(state);
  if (url.startsWith("/")) {
    const proto = req.headers.get("x-forwarded-proto") ?? "http";
    const host = req.headers.get("host") ?? "localhost:3000";
    url = `${proto}://${host}${url}`;
  }
  const res = ok({ url });
  res.cookies.set("sp_fb_oauth_state", state, {
    httpOnly: true,
    sameSite: "lax",
    secure: (req.headers.get("x-forwarded-proto") ?? "http") === "https",
    path: "/",
    maxAge: 600,
  });
  return res;
});
