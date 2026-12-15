# ShortsPilot AI — production image (Next.js + FFmpeg + Postgres).
# Run on Render / Railway / Fly.io / a VPS. ffmpeg is required for voiceover +
# final video render, so Vercel serverless (no ffmpeg) cannot run the full app.
FROM node:22-bookworm-slim

# ffmpeg = video rendering, fonts-dejavu = caption font, openssl = Prisma engine
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg fonts-dejavu-core fonts-noto-core openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json .npmrc ./
# --ignore-scripts: msedge-tts declares `preinstall: npx only-allow pnpm` which
# aborts non-pnpm installs. Skipping scripts is safe (sharp ships prebuilt
# binaries; prisma generate runs in the build step below).
RUN npm ci --ignore-scripts --no-audit --no-fund

COPY . .
# Generate the Prisma client from the schema. Uses the local v6 binary directly
# instead of `npx`, which can resolve to Prisma 8 and fail with
# "generate is a Prisma 7 command and is not available in Prisma 8".
RUN node_modules/.bin/prisma generate

# Standalone Next.js build. NODE_OPTIONS raises the V8 heap so the build does
# not OOM in memory-constrained Docker build environments (the standalone trace
# + ~80 routes can need ~3 GB; without this `next build` exits 1 in Docker
# while succeeding on a roomier dev machine).
#
# CRITICAL: Next's "standalone" server (server.js) does NOT serve .next/static
# or /public by itself — only the JS chunks referenced by server.js. Without
# copying them next to server.js, every _next/static/*.js and /public asset 404s
# and the page stays on the loading spinner forever (blank screen). This is the
# exact failure the user saw: deploy succeeded but the site was blank.
RUN NODE_OPTIONS=--max-old-space-size=4096 NEXT_TELEMETRY_DISABLED=1 npm run build \
 && cp -r .next/static .next/standalone/.next/static \
 && cp -r public .next/standalone/public

ENV NODE_ENV=production \
    HOSTNAME=0.0.0.0 \
    PORT=3000 \
    UPLOAD_DIR=/data/uploads \
    NEXT_TELEMETRY_DISABLED=1
# DATABASE_URL must be provided at runtime (a real PostgreSQL URL — Neon /
# Supabase / Render Postgres). The schema is `postgresql`, so a SQLite file:
# URL will NOT work. The entrypoint runs `prisma db push` + seed on boot.

VOLUME ["/data"]
EXPOSE 3000
CMD ["sh", "scripts/docker-entrypoint.sh"]
