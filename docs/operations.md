# Operations

Day-2 runbook. Deployment itself lives in [`../README-deploy.md`](../README-deploy.md);
this covers what you do afterwards.

---

## Daily

Nothing. The stack is meant to be left alone.

## Weekly

Check that the restore drill passed:

```bash
cat workspace/last_restore_drill.json
```

`"result": "ok"` and a `ranAt` within the last seven days. The same time is on
`/admin/system-settings` under Backup & restore status, with the last backup's:
both jobs append a `backup.*` / `restore.*` row to the audit log after each run
(docs/audit-actions.md), and warn in their own log when they could not. A drill that failed
says so, `"result": "failed"` with an `error`, instead of leaving no file. If it
is failed, or stale past 30 days, `scripts/deploy.sh` will refuse to deploy —
that refusal is the point, not an obstacle to work around. Fix the cause and
re-run `bash scripts/restore.sh`; `/var/lib/gml/drill.log` has the detail.

Note `"storage_verified": false` is expected and correct: the drill exercises
the database only. See [SM-5](substrate-moats.md#sm-5--backups-are-proven-restorable).

## Monthly

- Spot-check the Storage mirror: pick a known object key and confirm it exists
  under `$BACKUP_S3_BUCKET/storage/`.
- Review `/admin/audit` for anything unexpected.
- Check Supabase egress against the quota (see README-deploy.md §9). It is the
  line item most likely to surprise you.

---

## Rotating a section-gate password

`/admin/gates` → Rotate. The new password is shown **once**; only the hash is
stored.

Rotation deletes the live grants for that section, so everyone must re-enter it.
That is what rotation means, and it did not use to be true: the gate compared a
cookie to the string `"1"` and never read the grant rows, so rotating revoked
nobody and every issued cookie survived its full 8 hours.

A deploy never rotates a gate, with one exception: a gate whose current
password is empty, which the seed wrote while an unset `GATE_PASSWORD_*`
reached it as `""`. Nobody can open such a gate, so `deploy.sh`'s seed step
replaces it the way Rotate does and prints the new password.

## Deactivating a member of staff

`/admin/users` → Deactivate. Three things happen: the profile goes inactive (the
access-token hook then refuses to mint tokens), their sessions end on every
device, and the auth user is banned so the correct password no longer works.

The application refuses their next request: it asks every time whether the session
still exists. **Residual exposure is Supabase Storage**, which accepts an upload
with the access token already in their browser until that token expires. That is why
the token lifetime should be 900 s (README-deploy.md §2.2b). Know the bound rather
than assuming it is zero.

## Someone has forgotten their password

With `AUTH_EMAIL_ENABLED=false` (the default), there is no self-service reset:
an administrator sets a new one at `/admin/users` and hands it over. Setting a
password ends that user's other sessions, which is the right behaviour when you
are not certain why they lost access.

## Onboarding ASCEND participants and handing over their logins (spec 172, AP-I)

**Where.** `/admin/programmes` → "Onboard participants" (programme admins and super admins). Choose one planned or running cohort of a tracking programme and a CSV of at most 200 rows; the page lists the columns and has a sample to download. Each row needs `fullName`, `institutionKind`, and an e-mail or a phone. Places (`school`, `zone`, `district`, `state`) are written as the participants table names them. A file with an unknown column, or with any column named like a password, is refused whole, and nothing is written: **a file must never carry passwords**.

**What each row does.** It finds her profile (by the e-mail's login, else by name and phone) or makes one, and enrols her in the cohort; with an e-mail it also finds or makes her login and links it. A name alone never matches: a row with no phone whose name an unlinked profile already has is refused, so add her phone or link her by hand on her page. Onboarding never changes a stored profile, never changes an existing login's role, and never reactivates a profile, a login or a withdrawn enrolment: the report says why a row was left alone. A new login is a `member`; programme roles are given in the Programme staff grid. Each row is all or nothing, and one bad row does not stop the others. Uploading the same file again changes nothing (every row "Unchanged"), so after fixing the refused rows you can upload the whole file again.

**People without e-mail** get a profile and an enrolment and no login. A later upload of the same name and phone with her e-mail makes the login and links it.

**Handing over a login.** A new login has a random password that nobody knows: it is not stored, shown, logged or audited, and the report carries none. Until handover nobody can sign in with it, and her page (`/admin/programmes/participants/<id>`) shows "Has never signed in" with a link to Users. At handover, on `/admin/users`, use "Set password" on her account and give her the password through the channel you already use for that; she must choose her own at first sign-in (she lands on Settings). Do not put passwords in a spreadsheet or a group chat. One-time recovery links are not used: link previews in WhatsApp and mail scanners open them and use them up. When IT turns e-mail delivery on (`AUTH_EMAIL_ENABLED=true`), she can also use "Forgot password" herself (`shortcut:` an activation e-mail button is not built).

**When a row reports a leftover account.** "An account exists outside the user list; ask IT": GoTrue already has a login for that address with no row in the user list (an earlier crash). IT removes it in the Supabase dashboard (Authentication → Users), and the row is uploaded again. "The login for … could not be removed": a row failed after its login was made and the rollback could not delete it; remove it the same way before uploading the row again. "The account for … could not be removed and stays on Users, inactive": the rollback could not delete the account's row in the user list, so its login stays too; IT deletes that row from `public.users` first (the login cannot go while it exists), then the login in the dashboard, before the row is uploaded again.

**Audit.** `ascend_onboarding.row` for each applied row, `admin.user.create` for each new login, and one `ascend_onboarding.bulk_import` per upload with the counts (`docs/audit-actions.md`).

## A video will not play

1. `/admin/transcode-jobs`. Two lists: **Dead jobs, every queue** at the top
   is what the queue itself has given up on -- attempts exhausted, with the
   last error it recorded, retention sweeps included -- and the table below
   is every transcode ATTEMPT, one row each.
2. **Dead** means attempts are exhausted and it needs a human. A **failed**
   attempt whose video ("Video now") is still `queued` will be retried by
   itself -- failures back off 1 minute, then 10 -- and the teacher sees
   "Transcoding in progress" meanwhile. A failed attempt of a video that is
   itself `failed` needs a human.
3. Retry re-enqueues it. Each attempt is its own row, and only a video's
   latest attempt offers Retry or Drop, only while the video itself is failed
   and nothing is queued or running for it. An older failed attempt of a video
   that a later attempt fixed says "superseded by a later attempt"; acting on
   it used to break a playable video. Retry does work for a video that was
   transcoded before — the dedupe key is scoped to live jobs precisely so a
   deliberate retry is possible.
4. If the job succeeded but playback fails, check `/api/health` for
   `storage: false`.

## SCORM packages

SCORM **1.2**, one SCO per package. A package belongs to an RTT subject;
learners open it from that subject's page, and it resumes where they left it.

- **Adding one.** `/admin/scorm`, as a **super_admin** — nobody else can. A
  package's scripts run on the LMS's own origin as whoever opens it (they must,
  to reach the SCORM API), so uploading one is as powerful as signing in as
  every person who will launch it. Only upload packages from a source you trust.
- **What is refused, and says why:** anything over 20 MB (Caddy refuses bodies
  over 25 MB), more than 2000 files or 100 MB unpacked; SCORM 2004 (re-export
  as 1.2); several launchable items (export as one SCO); file names that leave
  the package; file types outside the allowlist in
  `apps/web/src/lib/scorm/files.ts` (Flash `.swf`, server scripts, executables
  — strip them and re-zip). Nothing is stored unless the whole package passes.
- **Withdrawing one.** "Withdraw from learners" on `/admin/scorm/[id]` hides it
  everywhere; learners' records and the files are kept, and "Restore" brings it
  back. There is no delete.
- **What is tracked** (`/admin/scorm/[id]`): each learner's status, score, time
  and first finish, as the module reports them. SCORM 1.2 is self-reported by
  design. A learner's best status is kept, so reviewing a passed module does not
  undo the pass. With a mastery score in the manifest, a score is recorded as
  passed or failed once the module says it has finished, or when it exits.
- **Who sees it.** Administrators: every package on `/admin/scorm`. On
  `/rtt/progress`, under that page's rules: a teacher sees how many of each
  subject's modules she has completed; programme and super admins see every
  teacher's record, and a mentor her mentees' once the mentorship section is
  unlocked. An administrator's own "Open as a learner" is listed on the
  package's page, labelled "not counted", and left out of its counts.
- **Storage.** Files live in the private `scorm-packages` bucket
  (`_post/009`), served to learners through `/api/scorm/content/...` — the one
  route whose Content-Security-Policy allows inline script. Audit rows:
  `scorm.*` in [`audit-actions.md`](audit-actions.md).
- **A failed upload** removes whatever it had stored. If Storage refuses that
  clean-up too, the web log says `[scorm] a failed upload's clean-up left up to
  N … objects under <id>/`: nothing refers to them, so delete that folder from
  the `scorm-packages` bucket in the Supabase dashboard.

## The queue is backing up

```bash
docker compose logs -f worker
docker compose ps worker     # healthy?
```

The worker healthcheck asks whether it can still reach the queue. A worker that
is running but cannot claim looks identical to an idle one from the outside,
which is why the check exists — previously the container had no healthcheck at
all and a crash-loop was invisible.

A job whose worker died (killed, OOM, the box restarting) is taken back by the
lease reaper once its lease lapses -- up to 15 minutes after the worker's last
heartbeat, checked every minute. The reaper also closes that attempt's row in
`/admin/transcode-jobs` as failed ("worker stopped responding"). With attempts
left the job then runs again by itself; on its last attempt it is dead-lettered,
the video is marked failed, and that failed row carries Retry. The worker log
says which: "requeued jobs with expired leases" or "dead-lettered jobs with
expired leases".

Every minute the worker also fails any attempt row still 'running', and any
video still 'transcoding', that no queued or running job belongs to any more --
rows left by a worker killed before the reaper repaired them, which nothing
else would ever touch. Each gets a failed row with Retry and Drop; the log
line is "failed stranded transcode rows (no live job)". "could not repair the
rows of a reaped job" means the reaper took a job back but could not fix its
rows; the job's next attempt, or for a dead job that sweep, fixes them.

## Disk filling up

`/var/lib/gml` holds local dumps, pruned after 14 days by `scripts/backup.sh`,
and -- once README-deploy.md 2.5's data-root step is done -- Docker's data root,
`/var/lib/gml/docker`: images, build cache and the volumes, including the
worker's `/tmp` (the `worker_scratch` volume, its ffmpeg scratch). Without that
step all of it sits under `/var/lib/docker` on the 30 GiB root disk, and
`bash scripts/preflight.sh` FAILs saying so. Check with
`docker info --format '{{.DockerRootDir}}'` and `docker system df`.

Each successful `deploy.sh` removes dangling images (never `:current` or
`:previous`) and build cache unused for a week. Nothing else prunes them; after
many failed deploys, `docker image prune -f` is safe to run by hand.

Scratch is removed
after every transcode, including one interrupted by a deploy or `docker
compose stop` -- the worker hands its job back to the queue and exits within
seconds of SIGTERM (its `stop_grace_period` is 30 s). A worker killed hard
enough to skip that (OOM, SIGKILL, the box losing power) leaves its scratch
behind, and the next worker to start removes any that has not changed for 15
minutes.

If scratch is growing anyway, a worker is being killed repeatedly — check for
OOM kills (`dmesg -T | grep -i oom`). The likely cause is `WORKER_CONCURRENCY`
above 1.

---

## Reading the audit log

`/admin/audit`. Action names are documented in
[`audit-actions.md`](audit-actions.md).

Two things to know:

- The log is append-only and enforced at the database
  ([SM-1](substrate-moats.md#sm-1--the-audit-log-is-append-only)). You cannot
  edit or delete a row, and neither can anyone else.
- `user_id` may name a user who no longer exists. That is intentional — it
  preserves attribution across a deletion.

---

## Students whose school or grade disagrees with their class

A student's school and grade are those of her class: the grid, the CSV import
and a teacher's add-student screen refuse anything else, and a trigger on
`learners` (`_post/016`) refuses it from any other writer. Editing a CLASS's
school or grade takes its students with it, in the same transaction, from any
writer (`_post/017`). Students saved before those rules are NOT rewritten. This
read-only query lists them:

```sql
SELECT l.id, l.name, l.roll_number,
       ls.name AS student_school, cs.name AS class_school,
       l.grade AS student_grade, c.grade AS class_grade
  FROM learners l
  JOIN classes c  ON c.id = l.class_id
  JOIN schools ls ON ls.id = l.school_id
  JOIN schools cs ON cs.id = c.school_id
 WHERE l.school_id <> c.school_id OR l.grade <> c.grade
 ORDER BY cs.name, c.grade, l.name;
```

Such a student can still be edited for anything else (guardian, name, active).
Changing her class, school or grade -- in the grid, by CSV, or in SQL -- needs
the three to agree afterwards: leave the school and grade blank to take the
class's. That is the repair: in the grid, Edit her and empty School and Grade;
by CSV, import `id,schoolId,grade` with the two cells empty; in SQL,
`UPDATE learners SET school_id = c.school_id, grade = c.grade FROM classes c
WHERE c.id = learners.class_id AND learners.id = '<her id>'`.

When a class's school or grade is edited, only the students who agreed with its
OLD school and grade follow it; one already on the list above is left as she was
and stays on it. A class's grade can be corrected whatever its students: there
is no other class to move them to first, since a school has one class per grade.

---

## Erasing a consent form (spec 172, AS-05)

A super admin erases a form on `/admin/programmes/consent` (tick "Delete the form for good", then Erase). In one transaction the consent row becomes `erased` (it stays, as the record that a consent existed and was erased), its `files` row is marked deleted, and `consent.erased` is audited; then the object is removed from the `documents` bucket. From that moment `/api/documents/<file id>` answers 410 to everyone.

Two copies can outlive that, and both need a person:

1. **The object, if its removal failed.** The app logs `consent <id> erased but its object was not removed`. Remove it by hand: in the Supabase dashboard, Storage → `documents` → the key in `files.object_key` for that consent's `file_id`.
2. **The disaster-recovery mirror.** `scripts/backup.sh` mirrors every bucket with `rclone copy`, which never deletes, so the DR bucket still holds the form under `storage/documents/<key>`. Delete that object from the DR bucket as well, and note the date in the request that asked for the erasure. Database dumps keep the consent row (which holds no form content), not the file.

Whether withdrawal must lead to erasure is not decided yet (BQ-24: needs legal review under the DPDP Act 2023). Nothing is erased automatically. How long an original is kept is the retention target below, which stays switched off until it is approved.

**A digital consent (ASCEND MEL).** A consent filled in on screen has no stored file, so there is no object to remove and no DR-bucket copy (steps 1 and 2 above do not apply). Erasing it, from the same page, sets the consent row to `erased` and, in the same statement, the database redacts the evidence row `ascend_consent_submissions` (the Part A answers, the acknowledgements, the signer name and the place become empty; `redacted_at` is set; the form version, the date and the method stay). What outlives it is the database dump and any restored copy: treat a dump taken before the erasure as holding the evidence until it ages out of the backup window, and note the date in the request that asked for the erasure. The participant's submitted questionnaires are not deleted by this; they stop counting in the MEL dashboard averages, the baseline and endline comparison and both CSV exports as soon as she has no received or verified consent (a retention rule for them is a release item, R-05 in the MEL decisions).

## Consent form retention (spec 172, AP-G)

**The policy.** GML's approved target (AP-G): an original consent form is deleted 90 days after the participant's participation ends, and only essential administrative information is kept. Participation ends when her last enrolment in the form's scope is closed (completed, not completed or withdrawn): her enrolments in the form's programme, or all of them for a general form. While any of those is active or paused the original is kept, and a re-enrolment restarts the clock. A form whose participant was never enrolled in its scope is never due; a person decides. The date is computed whenever it is read, never stored.

**What deletion removes and keeps.** It removes the stored file, its original filename and the review note. It keeps the consent row with its status and who verified it and when, the profile, the enrolments, and the file's checksum, size and type. A verified form therefore still counts as verified on the cohort pages, the reports and Home; `/api/documents/<file id>` answers 410 for it, as for an erased form.

**The legal gate is off.** Deleting originals is switched off in every shipped configuration: `CONSENT_ORIGINAL_DELETION` is commented out in `.env.example`, and `docker-compose.yml` passes it to the app with an empty default, which is off. Nothing but the exact value `enabled` turns it on (`true` or `1` do not). It is not an admin setting on purpose: no administrator can switch it on in the UI. IT sets `CONSENT_ORIGINAL_DELETION=enabled` in `.env` and runs `scripts/deploy.sh` **only** after GML's formal retention policy and a privacy and legal review approve deletion in writing, and names that approval in the change request. Removing the line and redeploying switches it off again.

**The dry run.** `/admin/programmes/consent/retention` (the "Retention" link on the consent queue) lists every original still stored, with when participation ended, the date after which the original goes, and its state: due, due on a later date, still taking part, or not enrolled. Programme admins and super admins can read it, and with the gate off it shows "Deleting originals is switched off" and no button, for everyone. Viewing it deletes nothing and writes nothing.

**Deleting, once the gate is on.** A super admin ticks "Delete these originals for good" and presses "Delete N originals". The page sends the due forms it showed, at most 100; press again for the next 100. Each form is checked again under lock, and one that is no longer due (she was re-enrolled meanwhile, or it was erased) is skipped. In one transaction each original is marked deleted and `consent.original_deleted` is audited with its `objectKey`, beside one `consent.retention_run` row with the counts; then the objects are removed from the `documents` bucket. If that removal fails, the app logs `originals deleted but their objects were not removed`: remove them by hand as for an erasure (step 1 above), using the `objectKey` of each audit row.

**Nothing runs on a schedule.** No worker job, cron or script deletes originals, even with the gate on (`tests/governance/test_189_consent_deletion_gated.test.mjs` keeps them away from it). Running it automatically would be a code change, reviewed as one, not a setting.

**The disaster-recovery copy.** `scripts/backup.sh` mirrors buckets with `rclone copy`, which never deletes, so after every deletion run delete the same objects from the DR bucket, under `storage/documents/<key>`. The keys of a run:

```sql
SELECT metadata->>'objectKey' FROM audit_log
 WHERE action = 'consent.original_deleted' AND created_at > '<date of the run>';
```

**Downloads are not exempt.** Exporting participants' data to CSV or opening it in Excel does not end the duties that come with it: a downloaded file is still personal data under the DPDP Act 2023, and the retention deletion does not reach it. Keep downloads only for as long as the task needs them, never keep copies of consent forms outside the LMS, and delete local copies when done.

**Not built.** Minimising the rest of the profile (phone, Hindi name, years, training language) after the 90 days is a legal question for GML, not part of this mechanism.

## What is NOT monitored

Stated so nobody assumes otherwise:

- There is no alerting. Nothing pages anyone. `/api/health` returns 503 when
  something is wrong; wiring that to an uptime monitor is a five-minute job and
  has not been done.
- There are no application metrics — no request rates, no latency histograms, no
  queue-depth time series. `/admin/transcode-jobs` shows an instantaneous depth.
- Log aggregation is `docker compose logs`. Rotation is configured in
  `docker-compose.yml` at 10 MB × 3 files per service (its `x-logging`
  anchor) and 20 MB × 5 for `caddy`, about 190 MB across the stack, and needs
  no operator action. With no alerting and no metrics these logs are the only
  forensic record. Caddy writes one JSON access line per request (client IP,
  method, URI with its query string, status, duration; cookies and
  Authorization redacted, and so are the `hub.verify_token`, `code` and
  `token_hash` query parameters, in its error lines too -- a new
  secret-bearing query parameter must be added to `query_secrets` in
  `docker/Caddyfile`) -- about
  1 KB each, so its 100 MB holds on the order of 100,000 requests, roughly one
  to two weeks for fifty users. Read them with
  `docker compose logs caddy | grep '"logger":"http.log.access'`; raise the
  caddy service's `max-size` / `max-file` if more history is wanted.

For a single-instance internal tool with fifty users this is a defensible
position. It is a position, not an oversight, and it should be revisited if the
programme grows.
