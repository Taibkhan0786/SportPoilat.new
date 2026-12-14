import { NextRequest } from "next/server";
import crypto from "crypto";
import { requireUser } from "@/lib/auth";
import { handler, ok } from "@/lib/api";
import { getLinkedInAuthUrl } from "@/lib/linkedin";

/** GET /api/v1/linkedin/auth — start the LinkedIn OAuth 2.0 consent flow. */
export const GET = handler(async (req: NextRequest) => {
  await requireUser(req);
  const state = crypto.randomBytes(24).toString("hex");
  let url = await getLinkedInAuthUrl(state);
  if (url.startsWith("/")) {
    const proto = req.headers.get("x-forwarded-proto") ?? "http";
    const host = req.headers.get("host") ?? "localhost:3000";
    url = `${proto}://${host}${url}`;
  }
  const res = ok({ url });
  res.cookies.set("sp_li_oauth_state", state, {
    httpOnly: true,
    sameSite: "lax",
    secure: (req.headers.get("x-forwarded-proto") ?? "http") === "https",
    path: "/",
    maxAge: 600,
  });
  return res;
});
