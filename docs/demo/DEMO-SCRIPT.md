# Goldenmile LMS demo script: RTT and ASCEND

About 45 minutes. Start from a fresh demo (`bash scripts/demo/up.sh --reset`,
[RUNBOOK.md](RUNBOOK.md)). Open `workspace/demo/accounts.json` for the
passwords and the section passwords; it is on this machine only.

**Branch.** Run the demo and the browser tests from `integration/redesign-programmes`: it is
`feat/programme-foundation` plus the redesigned screens these documents describe (Home's
Programmes panel, the new navigation). `feat/programme-foundation` alone has the earlier screens.

Tip: use one normal browser window and one private window, so two people can be
signed in at once (an admin and a participant, say). An account's first visits
open a four-step tour; **Skip tour** closes it. Steps marked 📱 are worth
showing on a phone (or the browser's phone view): every page works at 390 px.

Every step below is walked, with what the screen must show, by the browser suite
in `tests/e2e` (`03-ascend`, `04-rtt`, `05-admin`; run it on a fresh reset, then
reset again before presenting). Menu names depend on the role: a teacher's and
a super admin's first item is **Home**, everyone else's is **Dashboard**; both
are the page at `/dashboard`.

## 1. The programme admin sets the scene (5 min) — `progadmin`

1. **Dashboard**: the Programmes panel, with ASCEND chosen to begin with (the
   selector above it and **Show** switch to Refresher Teacher Training or all
   programmes). Its figures: Active enrolments, Cohorts running, Sessions held
   (last 30 days), Attendance, Consent forms waiting for verification,
   Assignment attempts waiting for review, Completions recorded. Each figure
   opens the page behind it.
2. **Programmes → ASCEND 0.1** (cohort page): the roster (Padma Lhamo, Phuntsog
   Wangyal, Tashi Palmo, in name order) with each one's sessions attended, required
   tasks, consent and phases; below it **Trainers and assistants**, the people
   allocated to each session.
3. **Phuntsog Wangyal** has no e-mail and no login ("No login is linked to this
   participant"). Open his page from the roster and, under **Upload a paper
   consent form**, choose ASCEND and any PDF. It shows as Received; **Open the
   consent forms** and verify it there.
4. **All tables → Programme enrolments** (under Programmes): the form takes a
   teacher for RTT or an ASCEND participant for ASCEND, never the wrong kind.
   Try a teacher in ASCEND: "ASCEND enrols ASCEND participants, not teachers…"
   appears under the Teacher box and, as "Teacher: …", above **Add row**;
   nothing is saved and the form keeps the choices, so they can be corrected.

## 2. The ASCEND participant (8 min) 📱 — `tashi`

1. **Dashboard → Today** lists what is waiting on her: "Send your consent
   form", and "Start your task" for both tasks, Reflection on Webinar 1 and
   School improvement plan.
2. **My programmes**: ASCEND · ASCEND 0.1 with her counts (Sessions held 1,
   Sessions to come 2, Not marked 1 …), the three phases (Phase 1 In progress),
   **Upcoming sessions** (Webinar 2 with its link; the Leh visit day with its
   venue) and **Earlier sessions** (Webinar 1, "Your attendance: Not marked").
3. **Send your consent form**: choose a PDF (or take a photo) and **Send**; it is
   stored in the private documents bucket and shows "Received. An administrator
   will check it." She can open what she sent. A file that is not really a PDF,
   JPEG or PNG is refused whatever its name. (She cannot replace a form that has
   been received or verified.)
4. **My tasks → School improvement plan → Start**: add an image or PDF under
   **Your files** (**Add file**), write the answer, add a link, **Save draft**
   as often as she likes, then **Send**. Sending with nothing in it is refused
   in words. Once sent the attempt is read-only (Submitted).

## 3. The trainer and the assistant (5 min) 📱 — `stanzin`, then `deachen`

1. Stanzin: **Training** lists only his three ASCEND sessions. **Webinar 1 → Take
   attendance**: the sheet lists the cohort's three participants, never himself.
   Tashi present, 55 minutes; Padma late, 40 minutes; Phuntsog absent. **Save
   attendance**: "Saved: 3 marks changed", and each mark names him and the time.
   (Minutes count only with Present or Late; minutes on an Absent row refuse the
   whole form: "Minutes count only for someone marked Present or Late. Clear the
   minutes of anyone else, or change their mark. Nothing was saved.")
2. Deachen (assistant): **Training** shows only the two sessions he assists
   (Webinar 1 and the Leh day) with no **Take attendance**; the sheet's address
   is refused.

## 4. Review and resubmission (6 min) — `progadmin`, `tashi`, `superadmin`

1. Programme admin: **Consent forms** (from Programmes, or the Home figure) →
   verify Tashi's form. **Approvals → Assignment** → open the record to read her
   answer, link and file → write a comment ("Add how you will measure the goal
   each month") → **Request changes**. Without a comment it is refused ("Write a
   comment…") and the request stays pending.
2. Tashi: Home says "Changes were requested on your task", and her inbox has
   "Assignment needs changes" which opens attempt 1; she sees the feedback,
   starts **attempt 2**, revises, sends.
3. Super admin: **Approvals** → approve attempt 2 ("School improvement plan · #2").
   (Nobody can decide a request she submitted herself.)

## 5. Completion and reports (4 min) — `superadmin`

1. **Programmes → ASCEND 0.1**: Tashi's row now reads "1 of 1 session · 1 of 1
   required tasks · Consent verified" (the warnings left, such as phases not
   completed, never decide: BQ-25); **Record as completed**.
2. **Download as CSV** (byte order mark, audited): Tashi completed, 1 attended,
   55 minutes, consent verified, required tasks 1 of 1; and **Download
   allocation as CSV**: who trained and assisted at each session.
3. **Programmes → Programme reports**: one row per programme, cohort and phase;
   filter by district or zone; for ASCEND 0.1 Active 2, Completed 1, 1 session
   held, "2 of 3" attended of possible, tasks "1 of 3": the cohort page's and the
   CSV's figures, and Home's Programmes panel shows the same.

## 6. RTT: a teacher who is also an indigenous trainer (6 min) — `rinchen`, `karma`

1. Rinchen: her teacher pages (**My teaching**, **RTT Training**) plus
   **Training**: the "Reading comprehension: live webinar" where she is the
   trainer. Take attendance: the nine other teachers of the programme (nobody
   marks her own attendance); Tsering present, Fatima late, **Save attendance**.
   Tsering's subject page then shows Present.
2. Karma (a volunteer training observer): **Training → Observe the training** →
   Rinchen's form: Delivery, Pedagogy, Content, Participant engagement,
   Recommendations, Overall comment → **Save draft** or **Submit**. Once
   submitted it is read-only.

## 7. RTT regression: teacher, mentor, observer (6 min)

1. Tsering (teacher): Home ("What's next"), **RTT Training** (Phase 2 is "Your
   phase", three subjects; **CPA in mathematics** has its webinar with a **Join**
   link), **My teaching**, **My observations** (the Observation section password,
   `sectionPasswords.observation` in the accounts file): cycle OBS-2026-001,
   Nominated.
2. Dr. Anjali Bhatt (mentor): **My mentees** (the Mentorship section password,
   `sectionPasswords.mentorship`): five pairings (Rinchen's is In review) →
   Tsering's: the meeting next week (4:00 pm, by video call, 45 min); **+ Log
   meeting** with a past date and **Save meeting** (it shows Held and the count
   goes from 1 to 2 meetings); **Mark as missed** (the count drops back) and
   **Mark as held**.
3. Lobzang Tundup (observer): **Observation cycles** (the Observation section
   password): the four cycles assigned to him, OBS-2026-001 to 004.

## 8. A transfer keeps history (3 min) — `progadmin`

**Data → Teachers → Fatima Bano → Postings**: transfer her from GMS Drass to GHS
Kargil this year (**New school**, the year she left, the year she started,
**Record transfer**). Her profile (**Open profile**) now shows both postings with
years (GMS Drass 2026–2026, GHS Kargil 2026–present) and her RTT enrolment is
untouched.

## 9. Multi-role people (2 min)

- Padma Lhamo: a teacher's menus plus **My programmes** (she is also an ASCEND
  participant, headmistress of GMS Nyoma); her Home carries both.
- Prof. Iqbal Hussain: a mentor's menus plus **Training** (he trains the CPA
  webinar).

## 10. Onboarding and sign-out (2 min) — `superadmin`

**People & Accounts → Create an account**: e-mail, full name, role Member and an
initial password (type one or **Generate**; it is shown in plain text in the form
so it can be read out, and nowhere afterwards). Sign in as that person in the
private window: the app shows Settings with "Choose your own password to
continue" and a locked menu; she enters the initial password and her own twice,
and her Home opens. Back as admin, give her a
programme role (**All tables → Programme staff → Add new**: her login, ASCEND,
role support) and she sees **Training** on her next page (empty until she is
staffed on a session). Sign out (top right).

## What not to claim during the demo

- It runs on a local stack: real Supabase Auth and Storage, but not the hosted
  project, and no backups. Video transcoding and WhatsApp are not running.
- Business rules still awaiting approval are listed in the final demo readiness
  report; the demo shows today's behaviour, not those proposals.
