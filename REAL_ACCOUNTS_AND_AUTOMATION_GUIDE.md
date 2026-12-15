# Real Accounts + AI Automation Guide

This guide answers two questions:

1. **"I connected Facebook but it shows a Demo account — how do I connect my REAL account?"**
2. **"I want one-click AI automation: research a topic → write a script → publish to ALL my social platforms, with an approval notification before publishing."**

Both already work in v1.5.1. Here's exactly how to use them.

---

## 1. Why you see "Demo" accounts (and how to make them REAL)

The Facebook / Instagram / LinkedIn connect buttons do **real OAuth** — they redirect you to Meta/LinkedIn, you log in with your real account, and a real access token is stored (encrypted) in the database.

**But** the connect function falls back to a "demo/sandbox" account when the platform's **App credentials are not configured** in Admin settings. So if you see "Demo Facebook Page" or `mock_published`, it means the App ID / App Secret / Redirect URI for that platform are empty.

### Fix: configure real App credentials

Log in as **admin** → **Admin Settings** → **Social Keys** (or **Settings → AI/Keys**). Set these for each platform you want real:

#### Facebook (Meta Graph API — Pages)
1. Go to <https://developers.facebook.com> → **My Apps** → create an app (type: Business).
2. Add the **Facebook Login** product + **Pages API**.
3. Copy the **App ID** + **App Secret** from App Settings → Basic.
4. Set a valid OAuth redirect URI: `https://YOUR-DOMAIN/api/v1/facebook/callback`
5. In Admin Social Keys, set:
   - `facebook_app_id`
   - `facebook_app_secret`
   - `facebook_redirect_uri`  (= the callback URL above)
   - `facebook_api_version`  (use `v21.0`)
6. In the FB App dashboard, add the redirect URI to "Valid OAuth Redirect URIs".
7. Re-connect Facebook — you'll now land on **real** Meta OAuth, pick your **real Page**, and the stored token is a real long-lived Page token.

#### Instagram (Meta — Business/Creator account)
- Instagram uses the **same Meta App** as Facebook. You need an Instagram **Business or Creator** account linked to a Facebook Page.
- Set in Admin Social Keys:
  - `instagram_app_id` / `instagram_app_secret`  (same FB App ID/Secret)
  - `instagram_redirect_uri` → `https://YOUR-DOMAIN/api/v1/instagram/callback`
  - `instagram_api_version` → `v21.0`

#### LinkedIn
1. Go to <https://www.linkedin.com/developers> → **Create App**.
2. Copy **Client ID** + **Client Secret**.
3. Add redirect URL: `https://YOUR-DOMAIN/api/v1/linkedin/callback`
4. Request scopes: `openid`, `profile`, `w_member_social`, `email`.
5. In Admin Social Keys set:
   - `linkedin_client_id`
   - `linkedin_client_secret`
   - `linkedin_redirect_uri`
6. Re-connect LinkedIn — real OAuth, real member token, posts to your real LinkedIn feed.

#### YouTube
- YouTube uses Google OAuth. Connect via **Settings → Channels → Connect YouTube**.
- Requires `YOUTUBE_CLIENT_ID` / `YOUTUBE_CLIENT_SECRET` env vars (Google Cloud Console → YouTube Data API v3).

#### WhatsApp (Cloud API)
- WhatsApp is **1:1 business messaging**, not a broadcast channel — so it's **not** part of "publish to all platforms". Use it for inbound customer chats + AI auto-reply (Marketing Assistant).
- To connect: set `whatsapp_phone_number_id`, `whatsapp_token`, `whatsapp_waba_id` in Admin Social Keys.

> **How to tell if an account is real:** the Connections page shows `mode: oauth` (real) vs `mode: sandbox` (demo). After configuring credentials + re-connecting, mode becomes `oauth`.

---

## 2. One-click AI Automation (research → script → publish)

The automation pipeline is already built. Here's the full flow:

```
[Click "Start AI Automation"]
        │
        ▼
1. AI researches a topic (web research + your niche/profile)
2. AI writes the script (hook, scenes, CTA, captions)
3. AI generates voiceover (ElevenLabs/Google/Edge)
4. AI generates scene visuals (image generation)
5. Render job → finished vertical MP4 (FFmpeg)
        │
        ▼
6. Video lands in your APPROVAL QUEUE (status = PENDING_APPROVAL)
   ↳ you get a notification: "Automation produced '<title>'"
        │
        ▼
7. You review + click APPROVE
        │
        ▼
8. Auto-publish to ALL connected platforms at once:
   • Facebook Page  (real video upload via Graph API)
   • Instagram      (real Reel via 2-step media container)
   • LinkedIn       (real post via Posts API)
   • YouTube        (real upload via Data API — queued PublishingJob)
   ↳ summary notification per platform (published / failed / not_connected)
```

### Start it

**One-click "Start AI Automation Now"** — `POST /api/v1/automation/run-now`
- Fires one full pipeline run immediately (idea → script → render → approval queue).
- Returns 202 right away; work continues in the background.
- In the UI: **Automation** page → **"Run Now"** button.

**Scheduled automation** — `PATCH /api/v1/automation`
- `enabled: true` + `mode: "approval"` (default) + `scheduleDays` + `scheduleTime` + `timezone`.
- The worker ticks on schedule and runs the pipeline automatically.

### The three modes (controls whether approval is required)

| mode | Behavior |
|------|----------|
| `manual` | Automation only generates ideas; you do the rest. |
| `approval` (**default**) | Full pipeline runs, video lands in **approval queue** — you review + approve → then it publishes. |
| `automatic` | Full pipeline runs + **publishes without waiting for approval** (use only when you trust the output). |

### Approval notification before publishing (your requirement)

In the default `approval` mode:
- After the render finishes, the video's status becomes `PENDING_APPROVAL` and you receive a notification: *"Automation produced 'X'. It will appear in your approval queue unless automatic publishing is on."*
- You review the video in the Studio/Library.
- When you click **Approve** (`PATCH /api/v1/videos/[id] { status: "APPROVED" }`):
  - The system **publishes to every connected platform** (FB + Instagram + LinkedIn + YouTube) in parallel.
  - You get a **per-platform summary notification**: which succeeded, which failed, which weren't connected.
  - The video is marked `PUBLISHED` if at least one platform accepted it.

So the approval step is exactly the "notification before publish" gate you asked for — nothing goes live until you click Approve.

---

## 3. Quick checklist to go fully live

1. **Deploy v1.5.1** on Render (`DATABASE_URL` = real Postgres URL).
2. **Log in as admin** → Admin Settings → Social Keys → configure FB / IG / LinkedIn App credentials (Section 1).
3. **Connect your real accounts**: Channels page → Connect Facebook / Instagram / LinkedIn / YouTube. Confirm `mode: oauth` (not sandbox).
4. **Automation page** → set mode = `approval` (default), niche, schedule → enable. Or click **Run Now** for an immediate run.
5. When the notification "Automation produced X" arrives → review the video → **Approve** → it publishes to all connected platforms. Done.

---

## 4. What's new in v1.5.1

- **Approve & Publish to ALL**: clicking Approve on a video now publishes to Facebook + Instagram + LinkedIn + YouTube in one action (previously only YouTube/Instagram).
- Per-platform summary notification after publish.
- Idempotent YouTube job (re-approving doesn't create duplicate uploads).
- Build-verified (next build exit 0, standalone produced).
