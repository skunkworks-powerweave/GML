# Quickstart 172 — verifying this work locally

All commands run from the repository root, against a **scratch** local Postgres. Never point them at production, except the read-only catalog check, which IT runs.

```bash
# Migration discipline (governance, no database)
node --test tests/governance/test_182_migration_discipline.test.mjs

# Behaviour suite, against an empty scratch database
DATABASE_URL=postgres://...@127.0.0.1:<port>/<scratch>?sslmode=disable pnpm --filter @gml/db exec tsx scripts/migrate.ts
DATABASE_URL=... pnpm test:behaviour

# Upgrade check: migrates origin/main, seeds it, upgrades to HEAD twice and
# compares rows, schema and main's own tests (needs an EMPTY scratch database)
DATABASE_URL=... bash scripts/upgrade-check.sh origin/main

# Read-only catalog check (IT runs this against production before each schema
# release; inside the migrate container):
docker compose run --rm migrate pnpm exec tsx scripts/catalog-check.ts
```

**When a schema release ships:**
1. Regenerate `packages/db/scripts/catalog-expected.json` from a fresh database (`--write-expected`).
2. Append the release's files to `tests/governance/released-migrations.sha256`.
3. Bump the two `RELEASED_*_MAX` constants in `test_182`.
