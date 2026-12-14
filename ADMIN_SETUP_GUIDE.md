# ShortsPilot AI — Admin Login & API Setup Guide

Read this after deploying. It explains the **admin id/password**, why Google
sign-in was failing, and where every API key now lives.

---

## 1. Admin login — id & password

The admin account is created by the database seed script
(`prisma/seed.ts`). It is **NOT** hardcoded in the UI anymore — the old
"Instance credentials / Fill demo credentials" box on the admin login page
has been removed.

### Default admin credentials (after you run the seed)

```
Email:    admin@shortspilot.ai
Password: admin12345
```

Sign in at: **`/admin`**

### How to set your OWN admin email + password (recommended)

Open `prisma/seed.ts` and edit the two lines near the top of the admin block:

```ts
// prisma/seed.ts — around line 117
const adminEmail = "admin@shortspilot.ai";   // <- change to your email
...
passwordHash: hashPassword("admin12345"),     // <- change to your password
```

There are **two** places that use the password (create + self-heal update).
Change BOTH to the same new password, then re-run the seed:

```bash
npm run db:seed      # or: npx tsx prisma/seed.ts
```

The seed is idempotent — if the admin already exists, it resets the password
and role to whatever is in the file. So editing the file + re-seeding always
wins.

### Why admin login was failing before

If `/admin` rejected `admin@shortspilot.ai / admin12345`, the database was
either empty or the seed was never run. Fix:

```bash
# 1. put your real Postgres DATABASE_URL in .env  (see section 3)
# 2. create the tables
npx prisma db push
# 3. create the admin user + default plans/settings
npm run db:seed
```

Now `/admin` will accept the seeded email + password.

> Only accounts with `role = "ADMIN"` can open `/admin`. A normal signed-up
> user gets `role = "USER"` and is blocked.

---

## 2. Google sign-in ("Continue with Google")

The button on the main login page is kept. It was failing for one reason:

**The Google OAuth client was being looked up in `.env`, but it is configured
in the admin panel.** The code now reads it **only** from the admin panel
(database) — there is no `.env` fallback anymore (this is the "jaise pehle
tha" behaviour: admin panel → API & Integrations).

### To make Google sign-in work

1. Sign in to `/admin` with the admin email + password.
2. Open **API & Integrations → Google OAuth 2.0 client**.
3. Paste your **Client ID** + **Client Secret** (from
   https://console.cloud.google.com/apis/credentials — OAuth client, type
   *Web application*).
4. In that same Google Cloud client, add **both** authorised redirect URIs
   (the panel shows them, with Copy buttons):
   - `https://YOUR-DEPLOYMENT-URL/api/v1/youtube/callback`
   - `https://YOUR-DEPLOYMENT-URL/api/v1/auth/google/callback`
5. Save. Google may take a few minutes to accept a newly added redirect URI.

The same Google OAuth client is shared between **Google sign-in** and
**YouTube channel connect** — one client, two redirect URIs.

> If a user clicks "Continue with Google" before step 3 is done, they see:
> *"Google sign-in is not configured yet. Add your Google OAuth Client ID +
> Secret in Admin -> Integrations."* That is expected.

---

## 3. `.env` — what stays and what was removed

### What STAYS in `.env` (only database + app connection)

```env
DATABASE_URL="postgresql://user:password@host/dbname?sslmode=require"
SP_SESSION_SECRET=change-me-to-a-long-random-secret        # openssl rand -hex 32
SP_ENCRYPTION_KEY=0000…0000                                # openssl rand -hex 32  (64 hex chars)
PUBLIC_BASE_URL=http://localhost:3000                       # your deployment URL
# UPLOAD_DIR=./uploads   (optional)
```

- `DATABASE_URL` — the Postgres connection (Neon / Supabase / Vercel Postgres).
- `SP_SESSION_SECRET` — signs login session cookies.
- `SP_ENCRYPTION_KEY` — AES-256 key that **encrypts every API key you save in
  the admin panel**. Keep it stable: changing it after keys are saved makes
  them unreadable.
- `PUBLIC_BASE_URL` — used to build OAuth redirect URIs.

### What was REMOVED from `.env` (now admin-panel only)

All of these used to be in `.env.example` and were read as a fallback. They
are **gone** from env and must be set in `/admin → API & Integrations`:

| Provider | Where to set it now |
| --- | --- |
| Gemini API key (+ multi-key pool) | Admin → API & Integrations → Gemini |
| ElevenLabs voice key | Admin → API & Integrations → Voice |
| fal.ai video key + model | Admin → API & Integrations → Motion engine |
| Replicate video key + model | Admin → API & Integrations → Motion engine |
| Instagram (Meta) App ID / Secret / redirect | Admin → API & Integrations → Instagram |
| YouTube / Google OAuth Client ID / Secret | Admin → API & Integrations → Google OAuth 2.0 client |
| YouTube Data API key | Admin → API & Integrations → Google OAuth 2.0 client |

Every one of these is stored **AES-256-GCM encrypted** in the database
(`AppSetting` table). The code has **no** `process.env` fallback for any API
key anymore — `src/lib/ai/config.ts` reads only from the DB.

---

## 4. Full setup order (fresh deploy)

```bash
# 1. install
npm install

# 2. create .env with ONLY the 4 values in section 3
cp .env.example .env
#   edit .env -> DATABASE_URL, SP_SESSION_SECRET, SP_ENCRYPTION_KEY, PUBLIC_BASE_URL

# 3. database
npx prisma db push
npm run db:seed          # creates admin@shortspilot.ai / admin12345 (+ plans, settings)

# 4. run
npm run dev              # local
#  or deploy to Vercel/Netlify and set the same 4 env vars in the hosting dashboard

# 5. sign in at /admin with the seeded admin email + password
# 6. open API & Integrations and add your keys (Gemini, Google OAuth, etc.)
```

---

## 5. Quick summary of what changed in this build

- ✅ Admin login page: removed the "Instance credentials / Fill demo
  credentials" box. Login is a clean email + password form.
- ✅ `.env` now contains **only** `DATABASE_URL`, `SP_SESSION_SECRET`,
  `SP_ENCRYPTION_KEY`, `PUBLIC_BASE_URL` (+ optional `UPLOAD_DIR`).
- ✅ `src/lib/ai/config.ts`: removed every `process.env.*_API_KEY` fallback —
  Gemini, ElevenLabs, fal, Replicate, Instagram, YouTube all read from the
  admin-panel DB only.
- ✅ "Continue with Google" button + Google login routes **kept**. They read
  the Google OAuth client from `/admin → API & Integrations` (DB), never env.
- ✅ `prisma/seed.ts` unchanged — still creates `admin@shortspilot.ai /
  admin12345`; edit it to set your own.

---

## 6. Text-to-Video (one-shot) + AI model selector — NEW

### What's new

- **Text → Video (One-Shot)** mode in the AI Studio. Paste any text (a blog
  post, tweet thread, rough script, or just a topic), pick a video model +
  voice, click **Generate video (one click)** — the platform structures the
  script, generates the voiceover, paints a scene image per scene, and renders
  the final 1080×1920 MP4 in a single action. No manual step-by-step
  (Idea → Script → Voice → Visuals → Render) clicking.
- **AI video model selector** — choose which model generates the motion:
  Auto, z-ai CogVideoX (free), fal.ai (Kling 2.1 Std/Pro, Hailuo 02, Veo 3,
  Luma Dream Machine), Replicate (SVD, LTX, CogVideoX, LivePortrait), Google
  Veo. The selected model is stored per render job and forces the matching
  engine + model id.
- **Animated generation progress** — while the video renders, a stepper with a
  spinning indicator (Script → Voice → Visuals → AI Motion → Render) + an
  animated progress bar shows live status from the worker.

### Required one-time migration (important)

A new `model` column was added to the `RenderJob` table. After pulling this
build, run:

```bash
npx prisma db push     # adds RenderJob.model (and regenerates the client)
npm run db:seed        # only needed if you haven't seeded yet
```

The render route degrades gracefully if you forget (`Unknown argument` is
caught and the job is written without the column), but run `db push` so the
selected model actually reaches the motion engine.

### New API routes

| Method | Route | Purpose |
| --- | --- | --- |
| `POST` | `/api/v1/videos/text-to-video` | one-shot: text → script → voice → visuals → Video (returns `video`) |
| `POST` | `/api/v1/videos/[id]/render` | now accepts `{ model, motionMode, captions, style, aspectRatio }` |
| `GET` | `/api/v1/ai/models` | lists the video-model catalog + which keys are configured |

### Flow

1. Studio → **Text → Video (One-Shot)** → paste text → pick model + voice →
   **Generate video (one click)**.
2. `POST /api/v1/videos/text-to-video` builds the Video (script + voice +
   scene images).
3. The client immediately calls `POST /api/v1/videos/[id]/render { model }` —
   the selected model forces the right engine (fal / Replicate / Veo / z-ai).
4. The worker renders; the Studio shows the animated `GenerationProgress`
   card and polls until the MP4 is ready.

### Output quality

Final render is 1080×1920 (or 16:9 / 1:1 / 4:5 per the aspect-ratio picker),
FFmpeg CRF 21, 30 fps, per-scene AI motion stretched to the narration audio
length. This is already the project's standard; no extra config needed.

### Note on OpenAI

OpenAI video generation (Sora) is **not** wired in this codebase — Sora is
not available via a standard public API. The 12 models in the selector are
the real integrated ones (z-ai, fal.ai, Replicate, Google Veo). To add more,
append entries to `src/lib/ai/models.ts` (fal ids are posted to
`https://queue.fal.run/<id>`; Replicate ids go to the predictions API).

---

## 7. Studio session resume — progress survives back / tab-switch / refresh

**Problem this fixes:** earlier, if you were mid-generation in the AI Studio
(reached Script / Voice / Visuals / Render) and navigated to another tab,
hit back, or refreshed, the in-memory React state was lost and you landed
back on step 0 — even though the backend render job was still running.

**Now:** the Studio snapshots the in-progress pipeline to `localStorage`
(key `sp_studio_session_v1`) — mode, step, video/script/idea ids, the
text-to-video form fields, voice/style/duration. On the next Studio mount it:

1. Restores the form fields (mode, topic, voice, ttv text, model, etc.).
2. Re-fetches the **live** status from the API (`GET /api/v1/videos/[id]`,
   `/api/v1/scripts/[id]`, `/api/v1/visuals/status?scriptId=…`,
   `/api/v1/ideas/[id]`).
3. Jumps to the exact step you left (Render if still rendering, Visuals if the
   image job is running, Script/Voice if staged, Publish if the video is ready).
4. Restarts the progress poll so the bar keeps moving.

Because the render + visual jobs run on the **backend worker**, they keep
going while you're away — the UI just reconnects to them.

**Tab-focus reconnect:** browsers throttle `setInterval` in background tabs, so
a render poll can stall while you're on another tab. On `focus` /
`visibilitychange`, if the video is still `RENDERING` but no poll is running,
the Studio restarts it automatically.

**Start new:** a "Start new" button appears on the resume banner to discard the
current in-progress generation and clear the session.

No migration needed for this — it's pure client-side state in
`src/components/spa/Studio.tsx`.

---

## 8. Hotfix — Text-to-Video 500 (`amount: NaN` in creditLedger)

**Symptom:** `POST /api/v1/videos/text-to-video` returned 500 with a Prisma error
`Invalid db.creditLedger.create … amount: NaN, balance: NaN … Argument user is
missing`. The misleading "Argument `user` is missing" is Prisma's generic
complaint — the real cause was `amount: NaN`.

**Root cause:** `src/app/api/v1/videos/text-to-video/route.ts` charged scene
visuals with `chargeCredits(user.id, "image", …)`, but `"image"` is **not** a key
in `CREDIT_COSTS` (`src/lib/usage.ts`). The valid per-scene key is
`"visual_per_scene"` (1.5 credits/scene). So `costs["image"]` was `undefined`,
`undefined * scenes.length` = `NaN`, and `balance - NaN` = `NaN`.

**Fix:**
1. Changed the call to `chargeCredits(user.id, "visual_per_scene", …, script.id,
   scenes.length)` — the correct per-scene visual cost.
2. Hardened `chargeCredits` in `src/lib/usage.ts`: it now throws a clear
   `Unknown credit operation "…" — add it to CREDIT_COSTS` error if an unknown
   operation is passed, and rejects any non-finite amount before it reaches
   Prisma. This turns any future similar typo into an explicit server error
   instead of a silent NaN.

**Cleanup:** the failed attempts left orphan Script + Voiceover rows in the DB
(created before the visuals charge blew up). They're harmless — the user can
just retry Text-to-Video. If you want to tidy them, delete Script rows with no
matching Video (`DELETE FROM "Script" s WHERE NOT EXISTS (SELECT 1 FROM "Video"
v WHERE v."scriptId" = s.id)`), but it's optional.

All 26 other `chargeCredits` call sites were checked and use valid keys.
