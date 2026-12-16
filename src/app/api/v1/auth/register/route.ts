import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { hashPassword } from "@/lib/password";
import { createSession, SESSION_COOKIE, sessionCookieOptions } from "@/lib/auth";
import { handler, ok, parseBody, fail } from "@/lib/api";
import { audit } from "@/lib/notify";
import { grantCredits, FREE_TRIAL_CREDITS } from "@/lib/usage";

const schema = z.object({
  name: z.string().min(2).max(80),
  email: z.string().email().max(160),
  password: z.string().min(8).max(100),
});

/**
 * Self-healing: ensure the free_trial plan exists before creating a subscription
 * that references it. If the Plan table is empty (fresh DB / partial reset),
 * registration would otherwise crash with a foreign-key violation. This makes
 * registration resilient — the plan is (re)created on demand if missing.
 */
async function ensurePlansExist(): Promise<void> {
  const count = await db.plan.count().catch(() => 0);
  if (count > 0) return;
  const defaults = [
    { id: "free_trial", name: "Free Trial", price: 0, priceInr: 0, shortsLimit: 3, channelsLimit: 1, watermark: true, order: 0, features: JSON.stringify(["3 generated Shorts", "1 channel", "Watermarked previews", "AI Studio access"]) },
    { id: "starter", name: "Starter", price: 9, priceInr: 749, shortsLimit: 30, channelsLimit: 1, watermark: false, order: 1, features: JSON.stringify(["30 Shorts / month", "1 channel", "No watermark", "Scheduled publishing", "Email support"]) },
    { id: "pro", name: "Pro", price: 24, priceInr: 1999, shortsLimit: 100, channelsLimit: 3, watermark: false, order: 2, features: JSON.stringify(["100 Shorts / month", "3 channels", "No watermark", "Full automation mode", "Analytics dashboard", "Priority support"]) },
    { id: "agency", name: "Agency", price: 59, priceInr: 4999, shortsLimit: 300, channelsLimit: 10, watermark: false, order: 3, features: JSON.stringify(["300 Shorts / month", "10 channels", "No watermark", "Agency workspaces", "Usage & cost reporting", "Dedicated support"]) },
  ];
  for (const p of defaults) {
    await db.plan.upsert({ where: { id: p.id }, update: p, create: p }).catch(() => {});
  }
  console.error("[auth/register] Plan table was empty — seeded default plans (self-heal)");
}

export const POST = handler(async (req: NextRequest) => {
  const body = await parseBody(req, schema);
  const email = body.email.toLowerCase().trim();

  const existing = await db.user.findUnique({ where: { email } });
  if (existing) return fail(409, "An account with this email already exists");

  // Self-heal the Plan table so the subscription create below cannot fail with
  // a foreign-key violation (this was the registration bug).
  await ensurePlansExist();

  const user = await db.user.create({
    data: {
      email,
      name: body.name.trim(),
      passwordHash: hashPassword(body.password),
      role: "USER",
    },
  });

  // default profile + trial subscription + welcome credits
  await db.userProfile.create({ data: { userId: user.id } });
  await db.subscription.create({
    data: {
      userId: user.id,
      planId: "free_trial",
      status: "TRIAL",
      periodEnd: new Date(Date.now() + 14 * 24 * 3600 * 1000),
    },
  });
  await grantCredits(user.id, FREE_TRIAL_CREDITS, `Welcome credits (free trial — ${FREE_TRIAL_CREDITS} credits)`);
  await db.automationRule.create({ data: { userId: user.id } });

  const session = await createSession(user.id, req.headers.get("user-agent") ?? undefined);
  await audit({ id: user.id, email, name: user.name, role: user.role }, "auth.register", "user", user.id);

  const res = ok({ id: user.id, email: user.email, name: user.name, role: user.role }, 201);
  res.cookies.set(SESSION_COOKIE, session.token, sessionCookieOptions(req));
  return res;
});
