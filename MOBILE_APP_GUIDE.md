# ShortsPilot AI — Mobile App Guide (Android & iOS)

ShortsPilot AI ships as a **PWA (Progressive Web App)** AND a **Capacitor** native
shell, so it installs and runs as a real app on Android and iOS.

There are two paths — pick what you need:

| Path | Works today? | Store-ready? | Needs native toolchain? |
| --- | --- | --- | --- |
| **PWA** (install from browser) | ✅ Yes | Add-to-Home-Screen (not Play/App Store) | No |
| **Capacitor** (native APK / IPA) | After build | ✅ Play Store / App Store | Android Studio (APK), Xcode on macOS (IPA) |

---

## 1. Dark / Light theme toggle

A theme switcher (Light / Dark / System) lives in the top bar — the sun/moon
button next to the account menu. The choice is remembered per device via
`next-themes` (localStorage + `prefers-color-scheme`). Default is **Dark**.

---

## 2. PWA — install on Android & iOS (no build needed)

The app already has a web manifest (`/manifest.json`), a service worker
(`/sw.js`) and app icons (`/icons/*`). Once deployed, anyone can install it:

### Android (Chrome / Edge / Brave)
1. Open the deployed URL in Chrome.
2. Menu (⋮) → **Install app** (or tap the floating **Install app** button that
   appears after a few seconds — driven by `beforeinstallprompt`).
3. The icon appears on the home screen; it opens full-screen, standalone, no
   browser chrome.

### iOS (Safari)
iOS Safari does **not** fire `beforeinstallprompt`, so the floating button
won't show. Install manually:
1. Open the deployed URL in **Safari**.
2. Tap the **Share** icon (□↑).
3. **Add to Home Screen** → **Add**.
4. The icon appears on the home screen; it opens standalone with the
   `ShortsPilot AI` title and the dark status bar.

### PWA checklist (already done in this repo)
- ✅ `public/manifest.json` (name, icons 192/512/maskable, standalone, theme color)
- ✅ `public/sw.js` (app-shell cache + offline boot)
- ✅ `public/icons/` (icon-192, icon-512, icon-512-maskable, apple-touch-icon, favicon-32)
- ✅ `<link rel="manifest">` + `apple-mobile-web-app-*` + `theme-color` (in `layout.tsx`)
- ✅ Service worker registration + install prompt (`src/components/pwa-register.tsx`)

> To regenerate icons with a different look, edit and run
> `python scripts/gen_icons.py` (Pillow) — outputs land in `public/icons/`.

---

## 3. Capacitor — build a real APK (Android) & IPA (iOS)

The repo includes `capacitor.config.json`. Because ShortsPilot is a full
Next.js server app (API routes + Prisma + worker), it **cannot be statically
exported** — the native shell points at your **deployed** Next.js instance via
`server.url` (a thin webview wrapper with native splash + status bar). This is
the correct pattern for server-driven Next.js apps.

### Prerequisites
- Node 20+, npm.
- **Android APK:** [Android Studio](https://developer.android.com/studio) (any OS).
- **iOS IPA:** macOS + [Xcode](https://apps.apple.com/us/app/xcode/id497799835) + an Apple Developer account ($99/yr) to sign & ship to the App Store.

### Step 1 — install Capacitor
In the project root:
```bash
npm i -D @capacitor/cli
npm i  @capacitor/core @capacitor/android @capacitor/ios \
        @capacitor/app @capacitor/splash-screen @capacitor/status-bar
```

### Step 2 — set your deployed URL
Edit `capacitor.config.json` → `server.url`:
```json
"server": { "url": "https://YOUR-DEPLOYED-APP.onrender.com", "cleartext": true }
```
Replace the placeholder with your Render / Vercel / self-hosted URL.

### Step 3 — add the native platforms
```bash
npx cap add android
npx cap add ios
npx cap sync
```
This creates `android/` and `ios/` native projects (gitignored by default).

### Step 4 — build the apps
**Android (APK):**
```bash
npx cap open android        # opens Android Studio
# In Android Studio: Build → Build Bundle(s)/APK(s) → Build APK(s)
# Output: android/app/build/outputs/apk/debug/app-debug.apk
```
For a release (Play Store) build, generate a keystore and sign the APK
(see `./gradlew assembleRelease` + signing config).

**iOS (IPA):**
```bash
npx cap open ios             # opens Xcode
# In Xcode: set your Signing & Capabilities team, then Product → Archive
# Distribute via App Store Connect or Ad Hoc (.ipa)
```

### Step 5 — store submission
- **Play Store:** sign the release APK/AAB with your keystore, create a listing
  at https://play.google.com/console, upload, fill metadata + screenshots.
- **App Store:** archive in Xcode, upload to App Store Connect, submit for review.

### Optional native plugins (already referenced in capacitor.config.json)
- `@capacitor/splash-screen` — branded launch screen (`#0f0f12`).
- `@capacitor/status-bar` — dark status bar matching the app.
- Add `@capacitor/push-notifications` later to surface inbound-query alerts.

---

## Notes & limits
- The native app is a webview of the deployed app, so it gets every web update
  instantly (no app-store release needed for content/feature changes). Only
  native shell changes (splash, plugins, version) need a new APK/IPA.
- HTTPS is required for the service worker + install prompt. Render/Vercel
  provide HTTPS automatically.
- iOS PWAs use WebKit; a few web APIs differ from Chromium — test on a real
  iPhone before relying on a feature.
