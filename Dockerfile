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
RUN npx prisma generate && npm run build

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
