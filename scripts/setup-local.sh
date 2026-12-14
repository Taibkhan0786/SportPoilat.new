#!/bin/bash
# Local development setup helper.
# Sets up a PostgreSQL database for local dev (since the schema now uses Postgres
# for Vercel/Netlify compatibility).
#
# Option 1: Use a free Neon database (recommended — no local install needed)
#   1. Go to https://neon.tech, create a free project
#   2. Copy the connection string
#   3. Create .env: echo 'DATABASE_URL=postgresql://...' > .env
#   4. Run: bun run setup
#
# Option 2: Run Postgres locally with Docker
#   docker run -d --name shortspilot-pg -p 5432:5432 \
#     -e POSTGRES_USER=shortspilot -e POSTGRES_PASSWORD=shortspilot \
#     -e POSTGRES_DB=shortspilot -v shortspilot-pgdata:/var/lib/postgresql/data \
#     postgres:16-alpine
#   echo 'DATABASE_URL=postgresql://shortspilot:shortspilot@localhost:5432/shortspilot' > .env
#   bun run setup
#
# After setup, start dev server: bun run dev

set -e
cd "$(dirname "$0")/.."

if [ ! -f .env ]; then
  echo "ERROR: .env file not found."
  echo "Create one with DATABASE_URL pointing to a PostgreSQL database."
  echo "See scripts/setup-local.sh for instructions."
  exit 1
fi

echo "=== Generating Prisma client ==="
bun x prisma generate

echo ""
echo "=== Pushing schema to database ==="
bun run db:push

echo ""
echo "=== Seeding database (admin user + plans) ==="
bun x tsx prisma/seed.ts

echo ""
echo "=== Setup complete! ==="
echo "Login: admin@shortspilot.ai / admin12345"
echo "Start dev server: bun run dev"
