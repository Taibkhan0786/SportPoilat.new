/**
 * Seed: plans (PRD §6.18) + admin user + default AI settings.
 * Safe to re-run (all upserts / existence checks). Run: bun x tsx prisma/seed.ts
 *
 * This seed is IDEMPOTENT and SELF-HEALING:
 *  - creates the 4 default plans if the Plan table is empty
 *  - creates the admin user if missing (or resets the admin password if it got
 *    out of sync — common after a partial DB reset)
 *  - fixes any existing user that is missing a subscription / profile /
 *    automation rule / welcome credits (half-created accounts left behind by a
 *    registration that crashed mid-way when the Plan table was empty)
 */
import { PrismaClient } from "@prisma/client";
import { hashPassword } from "../src/lib/password";

const db = new PrismaClient();

const PLANS = [
  {
    id: "free_trial",
    name: "Free Trial",
    price: 0,
    priceInr: 0,
    shortsLimit: 3,
    channelsLimit: 1,
    watermark: true,
    order: 0,
    features: JSON.stringify([
      "3 generated Shorts",
      "1 channel",
      "Watermarked previews",
      "AI Studio access",
    ]),
  },
  {
    id: "starter",
    name: "Starter",
    price: 9,
    priceInr: 749,
    shortsLimit: 30,
    channelsLimit: 1,
    watermark: false,
    order: 1,
    features: JSON.stringify([
      "30 Shorts / month",
      "1 channel",
      "No watermark",
      "Scheduled publishing",
      "Email support",
    ]),
  },
  {
    id: "pro",
    name: "Pro",
    price: 24,
    priceInr: 1999,
    shortsLimit: 100,
    channelsLimit: 3,
    watermark: false,
    order: 2,
    features: JSON.stringify([
      "100 Shorts / month",
      "3 channels",
      "No watermark",
      "Full automation mode",
      "Analytics dashboard",
      "Priority support",
    ]),
  },
  {
    id: "agency",
    name: "Agency",
    price: 59,
    priceInr: 4999,
    shortsLimit: 300,
    channelsLimit: 10,
    watermark: false,
    order: 3,
    features: JSON.stringify([
      "300 Shorts / month",
      "10 channels",
      "No watermark",
      "Agency workspaces",
      "Usage & cost reporting",
      "Dedicated support",
    ]),
  },
];

async function main() {
  // ---- 1. Plans (upsert so re-running is safe) ----
  for (const p of PLANS) {
    await db.plan.upsert({
      where: { id: p.id },
      update: p,
      create: p,
    });
  }
  console.log("✓ Plans seeded (" + PLANS.length + ")");

  // ---- 2. Default AI settings (never overwrite an Admin's existing value) ----
  const defaultSettings: { key: string; value: string }[] = [
    { key: "voice_provider", value: "elevenlabs" },
    { key: "veo_enabled", value: "true" },
    { key: "veo_engine", value: "veo3" },
    { key: "motion_engine", value: "auto" },
  ];
  for (const s of defaultSettings) {
    const existing = await db.appSetting.findUnique({ where: { key: s.key } });
    if (!existing) {
      await db.appSetting.create({ data: s });
    }
  }
  console.log("✓ Default settings ensured (voice=elevenlabs, veo=true, motion=auto)");

  // ---- 3. Admin user (create if missing, otherwise reset password + role) ----
  const adminEmail = "admin@shortspilot.ai";
  let admin = await db.user.findUnique({ where: { email: adminEmail } });
  if (!admin) {
    admin = await db.user.create({
      data: {
        email: adminEmail,
        name: "SaaS Admin",
        role: "ADMIN",
        passwordHash: hashPassword("admin12345"),
      },
    });
    console.log("✓ Admin user created:", adminEmail, "/ admin12345");
  } else {
    // ensure password + role are correct (self-heal after a partial reset)
    admin = await db.user.update({
      where: { id: admin.id },
      data: { passwordHash: hashPassword("admin12345"), role: "ADMIN", status: "ACTIVE" },
    });
    console.log("✓ Admin user verified (password reset to admin12345)");
  }

  // admin profile
  if (!(await db.userProfile.findUnique({ where: { userId: admin.id } }))) {
    await db.userProfile.create({
      data: { userId: admin.id, onboarded: true, displayName: "SaaS Admin", monthlyLimit: 1_000_000 },
    });
  }
  // admin subscription (agency plan, active 1 year)
  if (!(await db.subscription.findUnique({ where: { userId: admin.id } }))) {
    await db.subscription.create({
      data: { userId: admin.id, planId: "agency", status: "ACTIVE", periodEnd: new Date(Date.now() + 365 * 24 * 3600 * 1000) },
    });
  }
  // admin welcome credits
  if (!(await db.creditLedger.findFirst({ where: { userId: admin.id, type: "GRANT" } }))) {
    await db.creditLedger.create({
      data: { userId: admin.id, type: "GRANT", amount: 1000, balance: 1000, description: "Admin welcome credits" },
    });
  }
  // admin automation rule
  if (!(await db.automationRule.findUnique({ where: { userId: admin.id } }))) {
    await db.automationRule.create({ data: { userId: admin.id } });
  }

  // ---- 4. Fix any existing users left half-created by a crashed registration ----
  // (user row exists but subscription/profile/credits/automation are missing)
  const users = await db.user.findMany();
  let fixed = 0;
  for (const u of users) {
    if (u.email === adminEmail) continue;
    if (!(await db.userProfile.findUnique({ where: { userId: u.id } }))) {
      await db.userProfile.create({ data: { userId: u.id } });
    }
    if (!(await db.subscription.findUnique({ where: { userId: u.id } }))) {
      await db.subscription.create({
        data: { userId: u.id, planId: "free_trial", status: "TRIAL", periodEnd: new Date(Date.now() + 14 * 24 * 3600 * 1000) },
      });
    }
    if (!(await db.automationRule.findUnique({ where: { userId: u.id } }))) {
      await db.automationRule.create({ data: { userId: u.id } });
    }
    if (!(await db.creditLedger.findFirst({ where: { userId: u.id, type: "GRANT" } }))) {
      await db.creditLedger.create({
        data: { userId: u.id, type: "GRANT", amount: 200, balance: 200, description: "Welcome credits (free trial — 200 credits)" },
      });
    }
    fixed++;
  }
  if (fixed > 0) console.log("✓ Verified " + fixed + " existing user(s) have complete accounts");
}

main()
  .then(() => db.$disconnect())
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
