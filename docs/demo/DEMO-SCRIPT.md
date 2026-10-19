# Goldenmile LMS demo script: RTT and ASCEND

About 45 minutes. Start from a fresh demo (`bash scripts/demo/up.sh --reset`,
[RUNBOOK.md](RUNBOOK.md)). Open `workspace/demo/accounts.json` for the
passwords and the section passwords; it is on this machine only.

Tip: use one normal browser window and one private window, so two people can be
signed in at once (an admin and a participant, say). Steps marked 📱 are worth
showing on a phone (or the browser's phone view): every page works at 390 px.

## 1. The programme admin sets the scene (5 min) — `progadmin`

1. **Home**: the Programmes panel. Choose ASCEND: enrolments, cohorts running,
   sessions held, attendance, consent forms waiting, attempts waiting for review,
   completions. Each figure opens the page behind it.
2. **Programmes → ASCEND 0.1** (cohort page): the roster (Tashi Palmo, Padma
   Lhamo, Phuntsog Wangyal), their sessions, tasks and consent; the trainers and
   assistants allocated to each session.
3. **Phuntsog Wangyal** has no e-mail and no login. Open his page from the roster
   and upload his signed **paper consent** (any PDF). It shows as Received; verify
   it from **Consent forms**.
4. **Data → Programme enrolments**: the form takes a teacher for RTT or an ASCEND
   participant for ASCEND, never the wrong kind (try enrolling a teacher in
   ASCEND: refused in words).

## 2. The ASCEND participant (8 min) 📱 — `tashi`

1. **Home → Today** lists what is waiting on her: her consent form and the
   "School improvement plan".
2. **My programmes**: ASCEND 0.1, phases, sessions (Webinar 1 held, Webinar 2 and
   the Leh visit day to come, with their links and venue).
3. **Send your consent form**: choose a PDF or take a photo; it is stored in the
   private documents bucket and shows Received. (She cannot replace a form that
   has been received or verified.)
4. **My tasks → School improvement plan → Start**: add an image or PDF as
   evidence, write the answer, add a link, **Send**. The attempt is now read-only.

## 3. The trainer and the assistant (5 min) 📱 — `stanzin`, then `deachen`

1. Stanzin: **Training** lists only his three ASCEND sessions. **Webinar 1 → Take
   attendance**: Tashi present, 55 minutes; Padma late, 40 minutes; Phuntsog
   absent. Save. Each mark names him and the time. (Minutes count only with
   Present or Late; anything else is refused.)
2. Deachen (assistant): sees the same sessions but cannot take attendance.

## 4. Review and resubmission (6 min) — `progadmin`, `tashi`, `superadmin`

1. Programme admin: **Consent forms** → verify Tashi's form. **Approvals →
   Assignment** → write a comment ("Add how you will measure the goal each
   month") → **Request changes**.
2. Tashi: the notification opens her attempt; she sees the feedback, starts
   **attempt 2**, revises, sends.
3. Super admin: **Approvals** → approve attempt 2. (Nobody can decide a request
   she submitted herself.)

## 5. Completion and reports (4 min) — `superadmin`

1. **Programmes → ASCEND 0.1**: Tashi's indicators (sessions, required tasks,
   consent verified, phases); **Record as completed**. The indicators warn, they
   never decide (BQ-25).
2. **Download as CSV** (byte order mark, audited) and **Download allocation as
   CSV**: who trained and assisted at each session.
3. **Programmes → Reports**: one row per programme, cohort and phase; filter by
   district or zone; the figures equal the cohort page's.

## 6. RTT: a teacher who is also an indigenous trainer (6 min) — `rinchen`, `karma`

1. Rinchen: her teacher pages (**My teaching**, **RTT Training**) plus
   **Training**: the "Reading comprehension" webinar where she is the trainer.
   Take attendance: every teacher of the programme except herself (nobody marks
   her own attendance).
2. Karma (a volunteer training observer): **Training → observe Rinchen** → the
   five-part feedback → Submit. It cannot be changed afterwards.

## 7. RTT regression: teacher, mentor, observer (6 min)

1. Tsering (teacher): Home, **RTT Training** (her phase, subjects; the CPA webinar
   with its Join link), **My teaching**, **My observations** (section password
   `observation`): cycle OBS-2026-001.
2. Dr. Anjali Bhatt (mentor): **My mentees** (section password `mentorship`):
   Tsering's pairing, the meeting next week; log a meeting and its outcome.
3. Lobzang Tundup (observer): **Observation cycles**: the four cycles assigned to him.

## 8. A transfer keeps history (3 min) — `progadmin`

**Data → Teachers → Fatima Bano → Postings**: transfer her from GMS Drass to GHS
Kargil this year. Her profile now shows both postings with years; her RTT records
are untouched.

## 9. Multi-role people (2 min)

- Padma Lhamo: a teacher's menus plus **My programmes** (she is also an ASCEND
  participant, headmistress of GMS Nyoma).
- Prof. Iqbal Hussain: a mentor's menus plus **Training** (he trains the CPA webinar).

## 10. Onboarding and sign-out (2 min) — `superadmin`

**People & Accounts → New login**: a member login for a new volunteer; the initial
password is shown once. Sign in as that person in the private window: the app asks
for a new password first. Back as admin, give her a programme role (Data →
Programme staff) and she sees **Training** on her next page. Sign out.

## What not to claim during the demo

- It runs on a local stack: real Supabase Auth and Storage, but not the hosted
  project, and no backups. Video transcoding and WhatsApp are not running.
- Business rules still awaiting approval are listed in the final demo readiness
  report; the demo shows today's behaviour, not those proposals.
