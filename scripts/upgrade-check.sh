#!/usr/bin/env bash
# Upgrade check (spec 172, task P0-07): prove HEAD's migrations upgrade a
# POPULATED database at the baseline, not only an empty one.
#
#   DATABASE_URL=<empty scratch db> scripts/upgrade-check.sh [base-ref]
#
# 1. Migrate the baseline (default origin/main: what production runs) and seed it.
# 2. Fingerprint every table, migrate HEAD, migrate HEAD again (must be a no-op).
# 3. Existing rows unchanged, except tables a release declares in UPGRADE_ALLOW_CHANGED.
# 4. The upgraded schema equals a fresh HEAD schema (catalog-check manifest).
# 5. The baseline's own behaviour tests still pass on the upgraded schema, so a
#    rollback to the previous image is safe (UPGRADE_N1_TESTS overrides the list).
set -euo pipefail

BASE="${1:-origin/main}"
: "${DATABASE_URL:?DATABASE_URL must point at an EMPTY scratch database}"
ROOT="$(git rev-parse --show-toplevel)"
WORK="$(mktemp -d)"
cleanup() { git -C "$ROOT" worktree remove --force "$WORK/base" >/dev/null 2>&1 || true; rm -rf "$WORK"; }
trap cleanup EXIT

say() { echo "[upgrade] $*"; }
dbexec() { (cd "$1/packages/db" && pnpm exec tsx "${@:2}"); }

say "baseline $BASE"
git -C "$ROOT" worktree add --detach "$WORK/base" "$BASE" >/dev/null
(cd "$WORK/base" && pnpm install --frozen-lockfile --prefer-offline --silent)
dbexec "$WORK/base" scripts/migrate.ts >/dev/null
dbexec "$WORK/base" src/scripts/seed_all.ts >/dev/null
dbexec "$ROOT" scripts/fingerprint.ts >"$WORK/before.json"

say "migrate HEAD"
dbexec "$ROOT" scripts/migrate.ts | grep -E "ledger|WARNING|applied _post|NOTICE" || true
say "migrate HEAD again (must apply nothing)"
dbexec "$ROOT" scripts/migrate.ts >"$WORK/second.log"
if grep -qE "applied _post|WARNING" "$WORK/second.log"; then
  cat "$WORK/second.log"; say "FAIL: second run was not a no-op"; exit 1
fi

say "existing rows"
dbexec "$ROOT" scripts/fingerprint.ts --compare "$WORK/before.json"

say "upgraded schema equals a fresh schema"
dbexec "$ROOT" scripts/catalog-check.ts >/dev/null

N1="${UPGRADE_N1_TESTS:-access-control admin-entities rtt-attendance-marking teaching-sessions pairing-responses repo-privacy-pages}"
say "baseline behaviour tests on the upgraded schema: $N1"
(cd "$WORK/base" && node --import tsx --test $(for t in $N1; do echo "tests/behaviour/$t.test.ts"; done))
say "PASS"
