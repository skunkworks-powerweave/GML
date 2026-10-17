# Research 172 — audit findings

The full evidence is in `plan.md`. This file only records where to look and what to trust.

- **Current state.** Verified at `fcf6535`: `plan.md` §B. It covers the stack, architecture, a 20-area feature inventory and reusable assets.
- **Requirements matrix.** `plan.md` §C.2: 93 rows, with statuses and path:line evidence. Four adversarial verifiers corrected 11 rows.
- **Architecture decisions.** `plan.md` §F, ADR-01 to ADR-28.
- **Unverified.** Production schema, RLS state, JWT expiry, Postgres major version and data volumes could not be checked, because production Supabase was not reachable during the audit. `packages/db/scripts/catalog-check.ts` (P0-06) is the read-only way to obtain them.
- **Corrections to watch for.** Some audit-era notes are wrong. Do not reuse them:
  - The seed inserts Phase 1–3 only on an empty database (`seed.ts:53-58`), not on every deploy.
  - `mentors` has `name` and no phone column.
  - Non-admins do not see subject-less RTT sessions, because `eq(rttSubjects.active, true)` is NULL under a LEFT JOIN. Only admins would see them.
