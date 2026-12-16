import { NextRequest, NextResponse } from "next/server";
import { getHomepageContent } from "@/app/api/v1/admin/content/route";

/**
 * GET /api/v1/content — public homepage content for the marketing landing
 * page (hero copy + reviews). No auth. Short 60s browser cache + s-maxage for
 * CDN so the landing page is fast and never hits the DB on every request.
 */
export async function GET(_req: NextRequest) {
  const content = await getHomepageContent();
  return NextResponse.json(content, {
    headers: {
      "Cache-Control": "public, max-age=60, s-maxage=300, stale-while-revalidate=600",
    },
  });
}
