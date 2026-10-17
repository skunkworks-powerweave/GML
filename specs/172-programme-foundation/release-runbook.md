# Release runbook 172 (P0-10)

For IT and DevOps. One page per schema release R1–R7 of spec 172; the same steps every time. Commands come from `README-deploy.md` (§4 Upgrading, §7 backup and restore) and `quickstart.md`.

**This is a draft for IT review.** Nothing in spec 172 is pushed, merged or deployed. No step here may run against production until the Phase 0 gates in `release-readiness.md` are closed, above all P0-01 (what a merge to `main` deploys) and P0-02 (a real staging).

## The rules

1. **The database is never rolled back.** `scripts/rollback.sh` swaps images only. Migrations are forward-only. If a migration itself is wrong, the only way back is §7's restore, which loses everything written since the backup.
2. **A merge to `main` is a deploy** (today via the Jenkins job, per DevOps R-1). Merge only inside the release window, with the steps below done first.
3. **Staging first.** Every schema release is rehearsed on staging from a restored production dump before production.
4. **One schema release at a time.** Do not batch R2–R7 into one deploy.

## Before the release (the day before)

| # | Step | Who | Pass when |
|---|---|---|---|
| 1 | Run the read-only catalog check against **production** and send the output: `docker compose run --rm migrate pnpm exec tsx scripts/catalog-check.ts` | IT | Exit code 0; `foreignLedgerRows` is 0; no broken invariant. A non-zero exit or any diff stops the release |
| 2 | Read the counts the release will act on (meeting durations that are not numbers, orphan recording links, `mentorLoginsWithoutActiveMentorRow`) and tell the owner who will be affected | IT + owner | Owner has seen them |
| 3 | Rehearse on staging: restore a fresh production dump, deploy the release, run steps 7–10 below | IT | All pass on staging |
| 4 | Announce the window to admins: **no CSV imports and no grid edits** from 30 minutes before to the end of the release | Owner | Announced |

## The release

| # | Step | Pass when |
|---|---|---|
| 5 | **Fresh backup, off the box**, taken after the CSV freeze starts: `bash scripts/backup.sh` (the full run, not the database-only one `deploy.sh` takes). Confirm the off-site copy exists | The backup and its off-site copy are listed with today's time |
| 6 | Deploy: `./scripts/deploy.sh` (or the merge that triggers it, once P0-01 says how). It migrates **before** anything that is serving changes; if a migration fails, the old containers keep serving | `deploy.sh` finishes; the migrate log shows each migration's self-check passed and no `lock_timeout` error |
| 7 | Copy every `[migrate] NOTICE:` line from the deploy output into the release record. They are the only record of data the migration changed (README-deploy §4) | Saved |
| 8 | Post-deploy invariants: run the catalog check again | Exit code 0 |
| 9 | Smoke: `/api/health` reports the expected migration count and storage including `documents`; `/login` renders; `tests/integration/smoke.test.mjs` against the site passes | All green |
| 10 | Manual checks (staging and production): a teacher's dashboard and `/rtt` look as before; mentor and observer counts unchanged; a `member` test login sees only Home, Inbox and Settings; an admin opens `/admin/programmes` | All as expected |
| 11 | Lift the CSV freeze | Admins told |

## If something goes wrong

- **A migration fails:** nothing to do on the site; the previous containers keep serving. Keep the log, do not re-run by hand, and report it.
- **The new images misbehave after a successful migration:** `./scripts/rollback.sh`, but only above the rollback floor:
  - once any non-RTT session exists, no image older than migration 0047;
  - once ASCEND phases exist (0048 adds them), no image older than 0045;
  - once a meeting has been cancelled under 0050, no image older than 0050.
  Below the floor, fix forward instead.
- **The data is wrong:** stop. Restoring the backup from step 5 loses every write since. That is the owner's decision, never a script's.

## Release record (one per release)

Release and commit, date and time, who ran it, catalog-check outputs before and after, backup name and off-site location, migrate NOTICE lines, smoke results, manual check results, anything rolled back.
