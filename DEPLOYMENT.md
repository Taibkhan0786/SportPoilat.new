# Deployment Guide — ShortsPilot AI v8 (Combined)

This guide walks you through deploying the app to **Vercel** or **Netlify** with a real PostgreSQL database, so Instagram/YouTube OAuth works with a public HTTPS URL.

---

## Why can't I use localhost for Instagram?

Meta's developer dashboard **rejects localhost redirect URLs**. Instagram OAuth requires a **public HTTPS URL**. So you must deploy the app first, then configure the redirect URL to your deployment's callback.

---

## Step 1: Create a free PostgreSQL database

SQLite does NOT work on serverless (Vercel/Netlify) — the filesystem is read-only. Use a hosted Postgres:

### Option A: Neon (recommended — fastest, free)
1. Go to https://neon.tech and sign up
2. Create a new project → copy the connection string
3. It looks like: `postgresql://user:password@ep-xxx.us-east-2.aws.neon.tech/shortspilot?sslmode=require`

### Option B: Supabase
1. Go to https://supabase.com and create a project
2. Settings → Database → Connection string → copy the URI

### Option C: Vercel Postgres (if deploying to Vercel)
1. In your Vercel project → Storage → Create Database → Postgres
2. Copy the `DATABASE_URL`

---

## Step 2: Deploy to Vercel

### 2a. Push to GitHub
```bash
git init
git add .
git commit -m "ShortsPilot AI v8"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/shortspilot-ai.git
git push -u origin main
```

### 2b. Import on Vercel
1. Go to https://vercel.com/new
2. Import your GitHub repo
3. Vercel auto-detects Next.js — keep the defaults
4. **Environment Variables** — add these:
   | Key | Value |
   |-----|-------|
   | `DATABASE_URL` | `postgresql://...` (from Step 1) |
   | `SP_SESSION_SECRET` | run `openssl rand -hex 32` locally, paste the output |
   | `SP_ENCRYPTION_KEY` | run `openssl rand -hex 32` locally, paste the output |
   | `PUBLIC_BASE_URL` | `https://your-app.vercel.app` (set AFTER first deploy — you'll know the URL) |
5. Click **Deploy**

### 2c. Set up the database
After the first deploy succeeds, run the migration + seed. You can do this:
- **Option A (local):** set `DATABASE_URL` in your local `.env` to the Neon URL, then run:
  ```bash
  bun run db:push
  bun x tsx prisma/seed.ts
  ```
- **Option B (Vercel CLI):**
  ```bash
  npm i -g vercel
  vercel login
  vercel link  # link to your project
  vercel env pull .env  # pull env vars locally
  bun run db:push
  bun x tsx prisma/seed.ts
  ```

### 2d. Set PUBLIC_BASE_URL
1. Copy your deployment URL (e.g. `https://shortspilot-ai.vercel.app`)
2. In Vercel → Settings → Environment Variables → add:
   - `PUBLIC_BASE_URL` = `https://shortspilot-ai.vercel.app`
3. Redeploy (Deployments → ⋮ → Redeploy)

---

## Step 3: Deploy to Netlify (alternative)

### 3a. Push to GitHub (same as Step 2a)

### 3b. Import on Netlify
1. Go to https://app.netlify.com/start
2. Connect your GitHub repo
3. Build settings (auto-detected from `netlify.toml`):
   - Build command: `prisma generate && next build`
   - Publish directory: `.next`
4. **Environment variables** — same as Vercel (Step 2b.4)
5. Click **Deploy site**

### 3c. Set up database (same as Step 2c)

### 3d. Set PUBLIC_BASE_URL
- `https://your-site-name.netlify.app`

---

## Step 4: Configure Instagram OAuth

Now that you have a public URL:

1. Go to https://developers.facebook.com/apps → your app (or create one)
2. Add product: **Instagram Graph API**
3. In "API setup with Unified Login" → **Redirect URL**, enter:
   ```
   https://YOUR-DEPLOYMENT-URL/api/v1/instagram/callback
   ```
   (e.g. `https://shortspilot-ai.vercel.app/api/v1/instagram/callback`)
4. Copy your **App ID** and **App Secret**
5. In your deployed app, login as admin → `/admin` → API & Integrations → Instagram OAuth card:
   - Paste App ID, App Secret
   - Redirect URI: `https://YOUR-DEPLOYMENT-URL/api/v1/instagram/callback`
   - API Version: `v22.0`
   - Save
6. Now go to **Channels** → "Connect Instagram" → real Meta OAuth flow → your real Instagram account connects!

---

## Step 5: Configure YouTube OAuth (same pattern)

1. https://console.cloud.google.com/apis/credentials → create OAuth 2.0 Client ID
2. Authorized redirect URI: `https://YOUR-DEPLOYMENT-URL/api/v1/youtube/callback`
3. Copy Client ID + Secret → paste in `/admin` → API & Integrations → YouTube OAuth card
4. Channels → "Connect YouTube" → real Google OAuth flow

---

## Important notes for serverless deployment

### File uploads
On Vercel/Netlify, the filesystem is **ephemeral** — uploaded files (images, audio, videos) are lost after each request. For production:
- Use **Vercel Blob** (https://vercel.com/storage/blob) or **Cloudinary** for file storage
- Or deploy with Docker (Render, Railway, Fly.io) where the filesystem persists

For testing/demo, the app still works — files are created during the request and served immediately, but they won't persist across deploys.

### Long-running renders
Video rendering (FFmpeg) can take 1-5 minutes. Vercel's free plan has a **60s timeout** on serverless functions. Options:
- Vercel Pro: 300s timeout
- Netlify: 300s on Pro
- For heavy rendering, use a VPS (Railway, Render, Fly.io) with Docker

### FFmpeg on serverless
Vercel/Netlify **do not include FFmpeg** by default. You need either:
- Use a layer/plugin that includes FFmpeg (e.g. `@vercel/ffmpeg` or a custom layer)
- Or render videos on a VPS

For full FFmpeg + persistent storage support, **Docker deployment** (Railway, Render, Fly.io) is recommended over Vercel/Netlify.

---

## Docker deployment (full support — recommended for production)

If you need FFmpeg + persistent uploads + no timeout limits:

```bash
# Build and run with Docker
docker build -t shortspilot-ai .
docker run -p 3000:3000 \
  -e DATABASE_URL="postgresql://..." \
  -e SP_SESSION_SECRET="..." \
  -e SP_ENCRYPTION_KEY="..." \
  -e PUBLIC_BASE_URL="https://your-domain.com" \
  -v shortspilot-uploads:/app/public/uploads \
  shortspilot-ai
```

Deploy this container to Railway, Render, or Fly.io.

---

## Quick reference — env vars checklist

| Variable | Required | Where to get it |
|----------|----------|-----------------|
| `DATABASE_URL` | ✅ | Neon/Supabase/Vercel Postgres |
| `SP_SESSION_SECRET` | ✅ | `openssl rand -hex 32` |
| `SP_ENCRYPTION_KEY` | ✅ | `openssl rand -hex 32` |
| `PUBLIC_BASE_URL` | ✅ | Your deployment URL |
| `INSTAGRAM_APP_ID` | optional | Meta Developers dashboard |
| `INSTAGRAM_APP_SECRET` | optional | Meta Developers dashboard |
| `INSTAGRAM_REDIRECT_URI` | optional | `https://YOUR-URL/api/v1/instagram/callback` |
| `YOUTUBE_CLIENT_ID` | optional | Google Cloud Console |
| `YOUTUBE_CLIENT_SECRET` | optional | Google Cloud Console |
| `GEMINI_API_KEY` | optional | https://aistudio.google.com/apikey |
| `ELEVENLABS_API_KEY` | optional | https://elevenlabs.io |
| `FAL_API_KEY` | optional | https://fal.ai |
| `REPLICATE_API_TOKEN` | optional | https://replicate.com |

All API keys can also be configured from the admin panel (`/admin` → API & Integrations) after deployment — they're stored encrypted in the database.
