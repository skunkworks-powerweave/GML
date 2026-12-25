# Quickstart

## Tests
```bash
export DATABASE_URL=...            # a disposable local database, migrated; never a shared one
node --test --import tsx tests/behaviour/ascend-cycle1-*.test.ts
```
Without `DATABASE_URL` the database tests are skipped and the command still succeeds. Always look at the skip count.

## Upgrade
```bash
UPGRADE_ALLOW_CHANGED=system_settings bash scripts/upgrade-check.sh 672aad7c
```
`672aad7c` is the recorded live version. DevOps confirms the deployed commit first; with another one, repeat the check with it.

## The way back
1. **Before anybody uses it.** Put back the older application version, then run `contracts/remove-0058.sql`. It refuses once a
   code was used, a photo exists or a review was written.
2. **Afterwards the database stays.** The older version runs on it and loses nothing: people sign in with their e-mail address
   and the same password. Usernames, reviews and photos are invisible until the new version is back.
3. **The older version is less strict.** It lets Programme Admins admit people to ASCEND, set passwords for ASCEND logins and
   switch them on, and so reach private notes. Before it takes traffic, do one of these:
   - keep the service in maintenance and correct forward, or
   - block `/admin/users`, `/admin/programmes/onboarding`, `/admin/programmes/participants`, `/admin/programmes/cohorts`,
     `/admin/data` and `/api/admin/data` in the reverse proxy for everybody except Super Admins' addresses, or
   - for that time, switch off every administrator who is not Super Admin.
   The database rules of `_post/033` stay active in every case: a login with work cannot be exchanged or removed. A password
   change is not covered by them.
4. Afterwards read the audit list for `admin.user.*`, `ascend_participants.*` and `programme_enrolments.*` of that time.

Prefer a correction forward to any way back once participants have written something.
