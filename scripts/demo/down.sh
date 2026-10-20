#!/usr/bin/env bash
# Stop the local demo stack (docs/demo/RUNBOOK.md). Its data is kept for the next
# `up.sh`; pass --reset to up.sh, or --wipe here, to throw it away.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
CLI=${SUPABASE_CLI:-"npx --no-install supabase"}
if [ "${1:-}" = "--wipe" ]; then
  $CLI stop --workdir "$ROOT/scripts/demo" --no-backup
  rm -f "$ROOT/workspace/demo/accounts.json"
else
  $CLI stop --workdir "$ROOT/scripts/demo"
fi
