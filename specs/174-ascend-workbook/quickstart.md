# Quickstart

## Tests
```bash
export DATABASE_URL=...            # a disposable local database, migrated; never a shared one
node --test --import tsx tests/behaviour/workbook-*.test.ts
```
Without `DATABASE_URL` the database tests are skipped and the command still succeeds. Always look at the skip count.

## Try it
1. Sign in as a programme administrator. Programmes, Workbook: open the activity, preview it, publish it.
2. Release it to a cohort with an opening date.
3. Sign in as a participant of that cohort. My learning: open the activity, write, leave, come back, submit.
4. As the administrator, open Workbook progress and the submitted answers.

## Upgrade check

`scripts/upgrade-check.sh` compares every existing table before and after the migrations. This release changes one existing value on purpose: `_post/030` adds the notice kind `workbook` to the settings row. Run it with

```bash
UPGRADE_ALLOW_CHANGED=system_settings bash scripts/upgrade-check.sh
```
