#!/bin/sh
# Container start: create/upgrade the database automatically, seed plans + admin, start the app.
set -e
mkdir -p "${UPLOAD_DIR:-/data/uploads}"
# Only create a local data dir for SQLite file: URLs — a no-op for postgres://.
case "$DATABASE_URL" in
  file:*) mkdir -p "$(dirname "${DATABASE_URL#file:}")" ;;
esac

# Auto-derive PUBLIC_BASE_URL from Render's external URL if not explicitly set
# (used for OAuth redirect URIs). Render sets RENDER_EXTERNAL_URL automatically.
if [ -z "$PUBLIC_BASE_URL" ] && [ -n "$RENDER_EXTERNAL_URL" ]; then
  PUBLIC_BASE_URL="$RENDER_EXTERNAL_URL"
  export PUBLIC_BASE_URL
fi

echo "[entrypoint] creating/updating database schema…"
node_modules/.bin/prisma db push --skip-generate

echo "[entrypoint] seeding plans + admin account (idempotent)…"
node_modules/.bin/tsx prisma/seed.ts

echo "[entrypoint] starting ShortsPilot AI on port ${PORT:-3000}"
exec node .next/standalone/server.js
