#!/usr/bin/env bash
# Start the local Goldenmile demo (docs/demo/RUNBOOK.md):
#   1. a disposable LOCAL Supabase stack, project "gml-demo" (real GoTrue and
#      Storage; scripts/demo/supabase/config.toml), beside any other stack;
#   2. the app's migrations and its own seed (geography, schools, teachers,
#      RTT content, forms), with section passwords generated here;
#   3. the demo cast and data (packages/db/src/scripts/seed_demo.ts);
#   4. the web app, built for production and served on http://localhost:3000.
#
# Usage: bash scripts/demo/up.sh [--reset] [--dev] [--no-app]
#   --reset   throw the demo stack's data away first and start again from empty
#   --dev     run `next dev` instead of a production build
#   --no-app  stop after the data; build and start the app yourself (RUNBOOK, "Browser tests")
#
# Needs Docker and the Supabase CLI 2.x (SUPABASE_CLI, default `npx --no-install
# supabase`). Writes only under workspace/demo (git-ignored): .env with the
# local stack's keys, accounts.json with every demo password. Never points at a
# hosted project: seed_demo.ts refuses anything that is not localhost.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
WORKDIR="$ROOT/scripts/demo"
OUT="$ROOT/workspace/demo"
CLI=${SUPABASE_CLI:-"npx --no-install supabase"}
RESET=0 DEV=0 APP=1
for arg in "$@"; do
  case "$arg" in
    --reset) RESET=1 ;;
    --dev) DEV=1 ;;
    --no-app) APP=0 ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done
mkdir -p "$OUT"
log() { printf '[demo] %s\n' "$*"; }

# The image versions this stack was tested with, so a machine that already has
# them does not pull newer ones (the CLI reads these pins).
mkdir -p "$WORKDIR/supabase/.temp"
for pin in "postgres-version=17.6.1.167" "gotrue-version=v2.196.0" "rest-version=v16.2" "storage-version=v1.72.1" "pgmeta-version=v0.98.0"; do
  f="$WORKDIR/supabase/.temp/${pin%%=*}"
  [ -f "$f" ] || printf '%s' "${pin#*=}" > "$f"
done

if [ "$RESET" = 1 ]; then
  log "removing the demo stack and its data"
  $CLI stop --workdir "$WORKDIR" --no-backup >/dev/null 2>&1 || true
  rm -f "$OUT/accounts.json"
fi

log "starting the local Supabase stack (gml-demo)"
# An already running stack is fine: status below still reads its keys.
$CLI start --workdir "$WORKDIR" >"$OUT/supabase-start.log" 2>&1 || $CLI status --workdir "$WORKDIR" >/dev/null 2>&1 || { tail -20 "$OUT/supabase-start.log" >&2; exit 1; }

# The stack's URL and keys, as KEY="value" lines.
status=$($CLI status --workdir "$WORKDIR" -o env 2>/dev/null)
get() { printf '%s\n' "$status" | sed -n "s/^$1=\"\{0,1\}\([^\"]*\)\"\{0,1\}$/\1/p" | head -1; }
API_URL=$(get API_URL); DB_URL=$(get DB_URL); PUBLISHABLE=$(get PUBLISHABLE_KEY); SECRET=$(get SECRET_KEY)
[ -n "$API_URL" ] && [ -n "$DB_URL" ] && [ -n "$PUBLISHABLE" ] && [ -n "$SECRET" ] || { echo "could not read the stack's keys from 'supabase status'" >&2; exit 1; }

# Section passwords: generated once, kept for later runs.
gate() { node -e "console.log(require('crypto').randomBytes(9).toString('base64url'))"; }
if [ -f "$OUT/.env" ]; then
  # shellcheck disable=SC1091
  set -a; . "$OUT/.env"; set +a
fi
cat >"$OUT/.env" <<EOF
# Written by scripts/demo/up.sh for the LOCAL demo stack. Not a real project.
NEXT_PUBLIC_SUPABASE_URL=$API_URL
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=$PUBLISHABLE
SUPABASE_SECRET_KEY=$SECRET
DATABASE_URL=$DB_URL?sslmode=disable
APP_URL=http://localhost:3000
AUTH_EMAIL_ENABLED=false
GATE_PASSWORD_OBSERVATION=${GATE_PASSWORD_OBSERVATION:-$(gate)}
GATE_PASSWORD_MENTORSHIP=${GATE_PASSWORD_MENTORSHIP:-$(gate)}
GATE_PASSWORD_ADMIN=${GATE_PASSWORD_ADMIN:-$(gate)}
DEMO_ACCOUNTS_FILE=$OUT/accounts.json
EOF
set -a; . "$OUT/.env"; set +a

log "migrations"
(cd "$ROOT/packages/db" && pnpm exec tsx scripts/migrate.ts) >"$OUT/migrate.log" 2>&1 || { tail -20 "$OUT/migrate.log" >&2; exit 1; }
log "the app's seed (geography, schools, teachers, RTT content, forms, section passwords)"
(cd "$ROOT/packages/db" && pnpm exec tsx src/scripts/seed_all.ts) >"$OUT/seed.log" 2>&1 || { tail -20 "$OUT/seed.log" >&2; exit 1; }
log "the demo cast and data"
(cd "$ROOT/packages/db" && pnpm exec tsx src/scripts/seed_demo.ts) 2>&1 | tee "$OUT/seed-demo.log"
[ -f "$OUT/accounts.json" ] || { echo "no accounts file was written" >&2; exit 1; }
log "accounts and passwords: $OUT/accounts.json (git-ignored)"

[ "$APP" = 1 ] || { log "data ready; the app was not started (--no-app)"; exit 0; }
if [ "$DEV" = 1 ]; then
  log "starting next dev on http://localhost:3000"
  exec pnpm --filter @gml/web dev
fi
log "building the web app (production)"
pnpm --filter @gml/web build >"$OUT/build.log" 2>&1 || { tail -30 "$OUT/build.log" >&2; exit 1; }
log "serving on http://localhost:3000 (Ctrl+C stops the app; scripts/demo/down.sh stops the stack)"
PORT=3000 exec pnpm --filter @gml/web start
