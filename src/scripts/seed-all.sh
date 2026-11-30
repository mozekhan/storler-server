#!/usr/bin/env bash
# scripts/seed-all.sh
#
# Runs the full seed sequence. Idempotent — safe to run multiple times.
#
# USAGE:
#   chmod +x scripts/seed-all.sh
#   MONGODB_URI="mongodb://..." ./scripts/seed-all.sh

set -e

if [ -z "$MONGODB_URI" ]; then
  echo "MONGODB_URI env var is required."
  echo "Usage: MONGODB_URI='mongodb://...' ./scripts/seed-all.sh"
  exit 1
fi

echo ""
echo "═══════════════════════════════════════════════════════"
echo "  STORE MANAGEMENT — TEST DATA SEED"
echo "═══════════════════════════════════════════════════════"
echo ""

echo "→ [1/4] Seeding platform admin…"
node scripts/seed-platform-admin.js
echo ""

echo "→ [2/4] Seeding plans…"
node scripts/seed-plans.js
echo ""

echo "→ [3/4] Seeding test business + stores + users + data…"
node scripts/seed-test-business.js
echo ""

echo "→ [4/4] Verifying seed…"
node scripts/seed-verify.js
echo ""

echo "═══════════════════════════════════════════════════════"
echo "  SEED COMPLETE"
echo "═══════════════════════════════════════════════════════"



