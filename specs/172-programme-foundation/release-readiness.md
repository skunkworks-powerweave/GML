# Release readiness 172

**Status: NOT READY.** Nothing in spec 172 is merged, deployed or migrated anywhere except local scratch databases.

## Phase 0 gates (no schema change may merge to `main` before these)

| Gate | Owner | State |
|---|---|---|
| P0-01 What a merge to `main` deploys (Jenkins "GML-Staging"), and the rollback owner | DevOps | Open |
| P0-02 Real staging (own Supabase, host, domain, GitHub env); QA moved off production | IT | Open |
| P0-03 PR #23 merged (one pool per process) | Owner (a merge deploys) | Open. Merged locally on this branch |
| P0-07 Upgrade check in CI | Lead | Implemented. CI not run until the branch is pushed |
| P0-08 Migration guards | Lead | Implemented |

## Other prerequisites

- **P0-06:** IT runs the read-only catalog check against production (see `quickstart.md`). Not run.
- **P0-09:** the redesign is pushed, reviewed, merged and released. Not done; the owner must approve.
- **P0-10:** release runbook (mandatory pre-release backup, CSV freeze, rollback floors). Not written yet.
- **P0-11:** owner sign-off on the MVP-blocking business questions (`decisions.md`). Pending.
- **Backup and restore:** the drill covers the database only (`storage_verified:false`). A storage drill is planned in QR-06.

## Behaviour changes in R1 that operators must know about

- **Every role's account is re-read on each request.**
  - A deactivated mentor, observer or teacher loses access immediately, not at token expiry.
  - Role changes apply on the next request.
  - A mentor whose `mentors` record is inactive is signed out, as teachers already are.
  - Before release, run the catalog check's `mentorLoginsWithoutActiveMentorRow` count against production. Accounts with an *inactive* row will be locked out.
- **Load:** one extra primary-key read per request for non-admin roles. PR #23 must be merged first.
- **Sessions with videos:** deleting a classroom session with videos attached is refused in the admin grid.
- **Account approval** links an existing unlinked roster row (same school, same phone) instead of creating a duplicate, and stores the phone on the login.
