import { NextResponse } from "next/server";
import { db } from "@/lib/db";

/**
 * GET /api/v1/billing/plans — public pricing (PRD §6.18).
 * Cacheable: plans change rarely (only via the admin Plans tab), so a 60s
 * browser cache + 5min CDN cache removes the DB hit from every landing-page
 * load. The admin "Save & publish" on plans still updates within a minute.
 */
export async function GET() {
  const plans = await db.plan.findMany({ orderBy: { order: "asc" } });
  const body = {
    plans: plans.map((p) => ({ ...p, features: JSON.parse(p.features || "[]") })),
  };
  return NextResponse.json(body, {
    headers: {
      "Cache-Control": "public, max-age=60, s-maxage=300, stale-while-revalidate=600",
    },
  });
}
