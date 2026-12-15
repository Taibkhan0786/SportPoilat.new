# Push to GitHub — Secure Method (no password sharing)

You asked me to push to a new repo `sportpilot.new` and offered your GitHub
password. **Do not share your GitHub password with me or anyone** — passwords
give full account access (every repo, billing, 2FA backup codes). Instead, use
a **Personal Access Token (PAT)** which is scoped, revocable, and safe.

This sandbox **cannot push to GitHub for you** — it has no network egress to
github.com's git endpoint and no place to store your credentials safely. So
you'll do the push from your own machine. Here's exactly how (5 minutes).

---

## Step 1 — Create the empty repo on GitHub

1. Go to <https://github.com/new>
2. **Repository name:** `sportpilot.new`
3. **Private** (recommended — it has your app's source)
4. **Do NOT** tick "Add a README" / "Add .gitignore" / "Add license" — leave the
   repo completely empty (so the push isn't rejected as non-fast-forward).
5. Click **Create repository**.

---

## Step 2 — Create a Personal Access Token (PAT)

1. Go to <https://github.com/settings/tokens?type=beta> (fine-grained PATs —
   more secure than classic tokens).
2. Click **Generate new token**.
3. **Token name:** `shortspilot-push`
4. **Expiration:** 7 days (short = safe; regenerate when needed)
5. **Repository access:** → **Only select repositories** → pick `sportpilot.new`
6. **Permissions** → **Repository permissions** → set:
   - **Contents:** Read and write
   - (leave everything else as default — no others needed)
7. Click **Generate token** → **copy the token immediately** (you won't see it
   again). It looks like `github_pat_xxxxxxxxxxxxxxxxxx`.

> This token can ONLY touch the `sportpilot.new` repo and expires in 7 days. If
> it ever leaks, revoke it at the same URL in one click. Far safer than a
> password.

---

## Step 3 — Extract the zip + push from your machine

On your computer (not in this sandbox):

```bash
# 1. Extract the zip somewhere clean
mkdir ~/sportpilot && cd ~/sportpilot
unzip ~/Downloads/shortspilot-ai-pro-v1.5.2-marketing.zip

# 2. Init git + commit everything
git init
git add -A
git commit -m "feat: ShortsPilot AI v1.5.2 — marketing + multi-platform publish + render perf"

# 3. Point at your new repo + push (use YOUR GitHub username below)
git branch -M main
git remote add origin https://github.com/YOUR-USERNAME/sportpilot.new.git
git push -u origin main
```

When git asks for credentials:
- **Username:** your GitHub username
- **Password:** paste the PAT from Step 2 (NOT your real password)

If you'd rather not paste the token, prefix the remote URL with it once:

```bash
git remote set-url origin https://YOUR-USERNAME:github_pat_xxxxxx@github.com/YOUR-USERNAME/sportpilot.new.git
git push -u origin main
# then remove the token from the URL so it isn't saved in .git/config:
git remote set-url origin https://github.com/YOUR-USERNAME/sportpilot.new.git
```

---

## Step 4 — Connect Render to the new repo

1. In Render → your web service → **Settings** → **Repository** → pick
   `sportpilot.new`, branch `main`.
2. **Build Command:** `npm ci --ignore-scripts && node_modules/.bin/prisma generate && NODE_OPTIONS=--max-old-space-size=4096 npm run build`
   (the Dockerfile already does this; only set it if Render is building without Docker)
3. **Start Command:** leave to the Dockerfile (`scripts/docker-entrypoint.sh`).
4. **Environment variables:**
   - `DATABASE_URL` = your PostgreSQL URL (Neon / Supabase / Render Postgres)
   - `RENDER_CONCURRENCY` = `2` (or `4` if your Render instance has 4+ vCPUs —
     makes parallel scene rendering faster)
5. Trigger a **manual deploy** → watch the logs. The build should pass (verified
   in this sandbox: `next build` exit 0, standalone produced).

---

## Why I can't push for you (and why that's good)

- This sandbox has **no persistent credential store** — any token you pasted
  would be written to git's config in plaintext and could be read later.
- The sandbox network egress to `github.com` git operations is not available.
- Even if it were, pushing from your machine keeps YOU in control of the token
  and the repo history.

If you get stuck on any step, paste the exact error and I'll walk you through it.

---

## What's in v1.5.2 (what you're pushing)

- **Render speed**: per-scene clips now render in **parallel** (up to 4 at once
  via `RENDER_CONCURRENCY` env var) instead of one-at-a-time → 2–4× faster
  renders on multi-core Render instances.
- **ffmpeg preset** `ultrafast` → `veryfast` + CRF 23: smaller files, same
  speed, smoother playback (better compression with negligible encode cost).
- **Visual/script matching**: image prompts now lead with the scene's narration
  ("EXACT SCENE TO DEPICT") + inject the video's topic as anchoring context →
  visuals now actually show what the script is about.
- **Data load speed**: generated media (images/voice/video) is now cached as
  immutable for 1 year (was 1 hour) → revisiting the video library / studio
  re-reads from the browser cache instead of re-streaming from Render.
- **Multi-platform publish** (from v1.5.1): Approve → publishes to Facebook +
  Instagram + LinkedIn + YouTube in one action.
- Build-verified: `next build` exit 0, standalone produced.
