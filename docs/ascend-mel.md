# ASCEND monitoring, evaluation and learning (MEL)

What the module does, the rules that must survive a change, and what to do when this branch meets the redesign branch. Branch `feat/ascend-mel`, built on `672aad7c` (v1.0.0-rc.2).

## What it does

- **Membership.** Admin > Users shows a Super Admin "Is this user an ASCEND participant? Yes / No". Yes needs an ASCEND cohort and links the person's existing participant profile (a minimal one is made only if there is none). No withdraws the open enrolment and keeps every record. No role was added. Code: `apps/web/src/lib/mel/membership.ts`.
- **Digital consent.** The approved English and Hindi form (v2), ten separate commitments, typed name and place. It is a `consent_documents` row with `source = 'digital'` and no file, plus an immutable evidence row (`ascend_consent_submissions`) holding the form version hash and the answers. Same lifecycle as paper (received, verified, rejected, superseded, withdrawn, erased). Paper upload is unchanged. A typed acknowledgement is not a handwritten signature and the page says so. Code: `lib/mel/consent.ts`, `programmes/consent`.
- **Baseline and endline questionnaire.** One versioned instrument (15 questions, sections A to F, scale 1 to 5) administered twice. Drafts are kept on the server; a submit is final; no score, no pass or fail. Code: `lib/mel/survey.ts`, `programmes/survey/[kind]`.
- **Availability.** A questionnaire is closed for a cohort until a programme admin opens it (optional dates in India time; consent needed first: received or verified). Re-checked on the server on every request. Code: `lib/mel/windows.ts`.
- **Dashboard and export.** `/admin/programmes/mel` (Programme Admin, Super Admin): counts, a filterable participant list, availability controls, averages (shown with at least 5 submissions behind them), baseline against endline for the same participants. CSV export at `/api/admin/programmes/mel/export?set=responses|tracking`: a reference number and the participant's name (`participant_name`, added after UAT; the dashboard page already shows these administrators the name), never a phone number, e-mail or signature; formula safe, names included; audited as `mel.export`. Code: `lib/mel/dashboard.ts`.

## Rules that must survive a change

- The four evidence tables (`mel_instruments`, `ascend_consent_submissions`, `ascend_survey_responses`, `ascend_survey_answers`) refuse DELETE and most UPDATE by trigger (`_post/029`). Do not edit them to correct data. The behaviour tests clean up with `SET session_replication_role = replica` on their own connection; never do that on a real database.
- Windows start closed. Closing deletes nothing.
- A participant whose consent is withdrawn, erased, rejected or missing is left out of averages, comparisons and exports.
- Operating rule: close the endline window **before** marking a cohort's enrolments completed. A completed enrolment cannot answer.
- Nothing outside the app's own flows may name `consent_documents` (governance test_189).

## Migration numbers collide with `feat/gml-package-integration`

This branch adds `0052_ascend_mel.sql` and `_post/029_ascend_mel_guards.sql`. The redesign branch uses `0052` to `0061` and `_post` up to `033`. Whichever merges second renumbers.

1. Merge the redesign first, rebase this on it.
2. Rename to the next free numbers (`0062_ascend_mel.sql`, `_post/034_ascend_mel_guards.sql`); do not edit the SQL.
3. Delete `meta/0052_snapshot.json` and this branch's `_journal.json` entry; run `drizzle-kit generate` against the combined schema; check the generated SQL is the MEL tables and the two `consent_documents` changes only; give the journal entry a `when` later than the latest one.
4. Update `packages/db/scripts/catalog-expected.json` and the migration-count constants and pins in `tests/governance/test_182_migration_discipline.test.mjs` (`RELEASED_NUMBERED_MAX`, `RELEASED_POST_MAX`, `released-migrations.sha256`).
5. Migrate a fresh database; rerun governance, the behaviour suite and the browser suite (`tests/e2e/playwright.mel.config.ts`); rerun an upgrade test: a database at the combined predecessor holding paper consents, migrated forward (every old consent must read `source = 'upload'`).
6. A database that already ran this branch's `0052` (a local UAT database) is dropped and migrated fresh: the renumbered migration would otherwise be recorded under a new name and tried again.

Rollback: before the first digital consent or questionnaire row exists, drop the five tables and the `source` column and restore `file_id NOT NULL`. After that, switch collection off instead (close every window) and take a dump first; dropping evidence tables is the programme owner's decision.

## Open decisions for the owner

R-01 legal standing of a typed acknowledgement; R-02 Part C of the consent form does not name questionnaire responses; R-04 native review of the Hindi and Tibetan text; R-05 retention of digital consent evidence and answers; R-06 keyed reference for exports that leave the organisation; R-07 may a completed enrolment answer the endline; R-08 a restart path for drafts when a new questionnaire version ships.
