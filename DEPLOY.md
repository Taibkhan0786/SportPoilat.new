# ShortsPilot AI — Deploy Guide (phone testing ke liye)

> **Sandboxes se direct host nahi ho sakta** is conversation se — `gh` (GitHub) aur
> `vercel` CLIs yahan installed nahi hain, aur koi **MCP connector / bridge tool**
> mere paas expose nahi hai (sirf Bash/Read/Write/Edit/Skill/Agent/WebFetch). Isliye
> ye guide tumhare apne machine pe chalne ke liye hai. **App build-verify ho chuka
> hai** (`npm ci --ignore-scripts` + `next build` — ✓ Compiled successfully, 75/75
> pages). Bas niche ke steps follow karo, ~15 minute me phone pe live link mil jayega.

---

## ⚠️ Pehle ek zaruri baat — Vercel vs Render

Ye app video **render** aur **voiceover** ke liye **`ffmpeg`** binary use karta hai
(system PATH se — `src/lib/pipeline/ffmpeg-bin.ts`).

| Host | ffmpeg? | Result |
| --- | --- | --- |
| **Vercel (serverless)** | ❌ nahi | Sirf Ideas + Script + Visuals chalega. **Voiceover + Render fail.** |
| **Render / Railway / Fly.io (Docker)** | ✅ (Dockerfile me `apt install ffmpeg`) | **Full app — voiceover + render sab chalega.** |

**Phone pe full video generate karna hai → Render (ya Railway) use karo, Vercel nahi.**
Vercel sirf tab chahiye jab tum sirf UI + script generation test karna chahte ho.

---

## ✅ Recommended path — Render.com (Docker, full app, ~15 min)

### Step 1 — PostgreSQL database banao (free, 2 min)

1. https://neon.tech pe jao, free account banao, ek project banao.
2. Connection string copy karo (aisa dikhega):
   ```
   postgresql://user:password@ep-xxxx.us-east-2.aws.neon.tech/shortspilot?sslmode=require
   ```
   Isko save rakho — `DATABASE_URL` ke roop me use hoga.

(Alternative: Supabase, ya Render ka apna Postgres — koi bhi chal jaayega.)

### Step 2 — GitHub pe push karo (3 min)

Apne Windows machine pe project ko unzip karo, fir:

```bash
cd shortspilot-ai-pro-v8-deploy-fixed
git init
git add .
git commit -m "ShortsPilot AI v8 — deploy ready"

# GitHub pe naya repo banao (browser me github.com → New repository, naam do, Create).
# Fir remote add karke push:
git remote add origin https://github.com/<YOUR-USERNAME>/<YOUR-REPO>.git
git branch -M main
git push -u origin main
```

> GitHub CLI `gh` install hai to shortcut:
> ```bash
> gh repo create shortspilot-ai --public --source=. --push
> ```

### Step 3 — Render pe deploy (one-click, 2 min)

Repo me `render.yaml` blueprint pehle se hai. Do tarike:

**A. One-click (recommended):** ye URL apne repo path ke saath kholo —

```
https://render.com/deploy?repo=https://github.com/<YOUR-USERNAME>/<YOUR-REPO>
```

Render `render.yaml` padhega aur service bana dega. Tumse **sirf 2 values** mange jaoge:
- `DATABASE_URL` — Neon ka Postgres connection string (Step 1)
- `SP_ENCRYPTION_KEY` — `openssl rand -hex 32` ka output (hamesha same rakho — ye /admin me save kiye gaye API keys encrypt karta hai)

`SP_SESSION_SECRET` Render **auto-generate** karega (`generateValue: true`). `PUBLIC_BASE_URL` boot pe tumhare Render URL (`RENDER_EXTERNAL_URL`) se **auto-derive** hoga (entrypoint me). Isliye 4 values set karne ki zarurat nahi — sirf 2.

**B. Manual (fallback):** render.com → **New → Web Service** → apna GitHub repo select karo → Render **Dockerfile** auto-detect kar lega → Environment me ye 4 daalo:

   | Key | Value |
   | --- | --- |
   | `DATABASE_URL` | Neon ka Postgres connection string (Step 1) |
   | `SP_SESSION_SECRET` | `openssl rand -hex 32` se generate karo |
   | `SP_ENCRYPTION_KEY` | `openssl rand -hex 32` — **isko hamesha same rakho** |
   | `PUBLIC_BASE_URL` | `https://<your-service>.onrender.com` (deploy ke baad Render ka URL) |

Deploy. Render Dockerfile build karega (ffmpeg install + `npm ci --ignore-scripts` + `next build`).
Pehli deploy build ke saath ~8–12 minute lagegi (image download + apt + build).

### Step 4 — DB auto-setup (kuch nahi karna)

`scripts/docker-entrypoint.sh` har start pe ye **automatic** karta hai:
```
prisma db push --skip-generate   →  tables ban jaate hain
tsx prisma/seed.ts               →  plans + admin user seed ho jaata hai
node .next/standalone/server.js  →  app start
```
Tumhe manually migrate/seed karne ki zarurat nahi. Render ke **Logs** tab me dekho:
`[entrypoint] starting ShortsPilot AI on port 3000` dikha to app up hai.

### Step 5 — Admin me login + API keys (5 min)

1. Render URL browser me kholo: `https://<your-service>.onrender.com`
2. Login: **email** `admin@shortspilot.ai`  /  **password** `admin12345`
   (ye admin credentials seed se aate hain — baad me /admin → settings se change kar lena).
3. **Admin → API & Integrations** me jao. Ye sab keys daalo (jinki chahiye):
   - **z-ai** (image + LLM + video — primary engine)
   - **fal.ai** (Kling/Veo/Hailuo motion models)
   - **Replicate** (alt motion models)
   - **ElevenLabs** / **msedge-tts** (voiceover)
   - **Google OAuth** (YouTube publish — Redirect URI me `https://<your-service>.onrender.com/api/v1/youtube/callback` daalo)
   - **Stripe** (agar paid plans chahiye)

   Keys AES-256-GCM encrypted DB me save hoti hain — `.env` me nahi.

### Step 6 — Phone pe test

Render ka URL `https://<your-service>.onrender.com` phone browser me kholo.
Login → AI Studio → Text → Video (One-Shot) ya AI Pipeline → generate.
Render hoga, MP4 ready hoga, sab mobile-responsive hai.

> **Render free plan caveat:** free web service 15 min inactivity pe sleep ho jaata
> hai, pehli request ~30s jagne me lagti hai. Regular test ke liye Individual plan
> ($7/mo) ya Railway free trial le lo.

---

## Alternative — Vercel (sirf UI + Ideas/Script/Visuals, NO render/voiceover)

Agar tumhe sirf UI flow test karna hai aur render nahi chahiye:

1. https://vercel.com → **Add New → Project** → GitHub repo import.
2. Framework auto-detect = Next.js. `vercel.json` me `installCommand: "npm ci --ignore-scripts"`
   aur `buildCommand: "prisma generate && next build"` already set hain.
3. Environment Variables me wahi 4 daalo (`DATABASE_URL` Neon, `SP_SESSION_SECRET`,
   `SP_ENCRYPTION_KEY`, `PUBLIC_BASE_URL=https://<project>.vercel.app`).
4. **DB set up karo** — Vercel pe entrypoint nahi chalta, isliye locally ek baar:
   ```bash
   # apne machine pe, project dir me, .env me DATABASE_URL=Neon set karke:
   npx prisma db push --skip-generate
   npx tsx prisma/seed.ts
   ```
5. Deploy. `/admin` me login karke keys add karo.
6. ⚠️ **Voiceover + Render fail hoga** (ffmpeg missing) — sirf Ideas/Script/Visuals test kar sakte ho.

---

## Required env vars (summary)

| Var | Kahaan se | Zaruri? |
| --- | --- | --- |
| `DATABASE_URL` | Neon/Supabase Postgres URL | haan |
| `SP_SESSION_SECRET` | Render blueprint me **auto-generated** (`generateValue: true`); manual path me `openssl rand -hex 32` | haan |
| `SP_ENCRYPTION_KEY` | `openssl rand -hex 32` (stable rakhna — /admin keys encrypt karta hai) | haan |
| `PUBLIC_BASE_URL` | Render pe boot ke time **auto-derive** hota hai (`RENDER_EXTERNAL_URL` se); Vercel/manual me set karo | haan |
| AI API keys (z-ai, fal, etc.) | `/admin → API & Integrations` UI se | render ke liye haan |

> **Render blueprint shortcut:** `render.yaml` ki wajah se tumhe sirf `DATABASE_URL` + `SP_ENCRYPTION_KEY` paste karne padte hain; baaki do automatic.

---

## Is package me kya fix kiya gaya (deploy ke liye)

1. **`.npmrc` (naya)** — `ignore-scripts=true`. `msedge-tts` ka `preinstall: npx only-allow pnpm`
   npm/bun install todta tha; ye safe hai (sharp prebuilt, prisma generate build step me).
2. **`vercel.json`** — `installCommand: "bun install"` → `"npm ci --ignore-scripts"` (package-lock.json hai).
3. **`render.yaml` (naya)** — Render Blueprint: Docker web service (ffmpeg included), `SP_SESSION_SECRET`
   auto-generate, `DATABASE_URL`/`SP_ENCRYPTION_KEY` prompt. Ek-click deploy button README me.
4. **`Dockerfile`** — `npm install` → `npm ci --ignore-scripts`; stale SQLite `DATABASE_URL` default
   hata diya (schema `postgresql` hai, SQLite incompatible); ffmpeg Postgres comment add.
5. **`docker-entrypoint.sh`** — Postgres-safe (sirf `file:` SQLite ke liye mkdir) + `PUBLIC_BASE_URL`
   auto-derive `RENDER_EXTERNAL_URL` se (ek value kam set karni padi).
6. **`docker-compose.yml`** — `DATABASE_URL`, `SP_SESSION_SECRET`, `PUBLIC_BASE_URL` env required.
7. **Build verified** — `npm ci --ignore-scripts` + `next build` = ✓ Compiled successfully, 75/75 pages.

## Build runtime (jo host pe chahiye)

- **Node 22** (Dockerfile `node:22-bookworm-slim`) — Render/Railway Docker image me already.
- **ffmpeg** — Dockerfile me `apt install ffmpeg` (Render/Railway me mil jaata). Local dev: `choco install ffmpeg` (Windows).
- **PostgreSQL** — Neon/Supabase/Render Postgres. SQLite **nahi** chalega (schema `postgresql` hai).
