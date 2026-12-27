# Goldenmile LMS demo script: RTT and ASCEND

About 60 minutes. Start from a fresh demo (`bash scripts/demo/up.sh --reset`,
[RUNBOOK.md](RUNBOOK.md)). Open `workspace/demo/accounts.json` for the
passwords and the section passwords; it is on this machine only.

**Branch.** Run the demo and the browser tests from `integration/redesign-programmes`: it is
`feat/programme-foundation` plus the redesigned screens these documents describe (Home's
Programmes panel, the new navigation). `feat/programme-foundation` alone has the earlier screens.

Tip: use one normal browser window and one private window, so two people can be
signed in at once (an admin and a participant, say). An account's first visits
open a four-step tour; **Skip tour** closes it. Sign-in takes 1 to 3 seconds.
The programme admin's sidebar must be scrolled to reach **All tables**; Home's
**All tables** tile is quicker. Steps marked 📱 are worth showing on a phone (or
the browser's phone view): the screens were checked at 412 px (a Pixel 7), and
those checked at 360 px fit too, except Prof. Iqbal's seven-tab phone bar, whose
Menu tab is cut off below 390 px (it can still be tapped).

The browser suite in `tests/e2e` (`03-ascend`, `04-rtt`, `05-admin`, with `01`
and `02` for roles and permissions and `06` for the phone pages) walks this
script, the steps the approved rules changed or added included (AP-A to AP-M,
`specs/172-programme-foundation/approved-rules/PLAN.md` section 9.3): 119 tests,
which passed twice on the final integration commit (`test-evidence.md`, "Final
verification (V)"). Run it on a fresh reset, then reset again before presenting.
Menu names depend on the role: a teacher's and a super admin's first item is
**Home**, everyone else's is **Dashboard**; both are the page at `/dashboard`.

## Release note: what changed with the approved rules

What the owner approved on 23 Oct (AP-A to AP-M) is built in this demo. Say so
when a step shows it:

- **Attendance is taken by GML administrators only.** From this release on,
  admins take every session's attendance; trainers and assistants see their
  sessions' sheets read only.
- **No trainer reviews until an admin ticks "Reviews submissions"** on her role.
  In the demo only Stanzin's ASCEND role is ticked.
- **Every active teacher is enrolled in RTT automatically**, and so is every
  teacher added later.
- **Completion** needs a reason for either outcome, and happens automatically
  only once an admin turns a completion rule on. Both demo rules start off.
- **The designation is free text**; a participant can change her own.
- **Unsent lesson plans are private to their author**, administrators included.
- **Learning a teacher started before a transfer stays open** to her.
- **One login, many responsibilities:** a closed teacher record keeps a login
  that still has a live duty; a login with nothing left is refused.
- **Bulk onboarding** of participants from a CSV, with no passwords in any file.
- **Consent retention** is a dry run: deleting originals is switched off until
  GML's legal approval.
- The participant's consent wording is shown in English. Hindi and Bhoti are
  machine drafts, not reviewed.

Since the security review of 29 Oct (`approved-rules/PLAN.md` section 17), say
so if asked:

- **Deleting a teacher deletes her unsent lesson plans**, with their lessons;
  the delete's confirmation says so. A draft never becomes a programme outline
  that other staff can read.
- **A kept login cannot open the videos she uploaded as a teacher** (classroom,
  observation and mentorship videos); an administrator retrieves one for her.
  Dawa, in section 11, is such a login.
- **An automatic completion lapses only through her own records.** If a correction to her
  marks, phase records or attempts breaks what she was completed on, her block
  warns that the requirements are no longer met, and the completion stays until
  an admin revokes it. Changing the rule or its requirements, or cancelling,
  restoring or moving a session, never flags anyone.

## 1. The programme admin sets the scene (5 min) — `progadmin`

1. **Dashboard**: the Programmes panel, with ASCEND chosen to begin with (the
   selector above it and **Show** switch to Refresher Teacher Training or all
   programmes). Its figures: Active enrolments, Cohorts running, Sessions held
   (last 30 days), Attendance, Consent forms waiting for verification,
   Assignment attempts waiting for review, Completions recorded. Each figure
   opens the page behind it. Choose Refresher Teacher Training: Active
   enrolments is the ten active teachers, every one enrolled automatically.
2. **Programmes → ASCEND 0.1** (cohort page): the roster (Padma Lhamo, Phuntsog
   Wangyal, Tashi Palmo, in name order) with each one's sessions attended, required
   tasks, consent and phases; below it **Trainers and assistants**, the people
   allocated to each session. Each row's **Reason** box reads only "Reason
   (required for either ou…": its label is cut off; just type the reason when a
   step needs one (5.1; 6.3's revoke box is another one, "Why it is revoked").
3. **Phuntsog Wangyal** has no e-mail and no login ("No login is linked to this
   participant"). Open his page from the roster and, under **Upload a paper
   consent form**, choose ASCEND and any PDF. It shows as Received; **Open the
   consent forms** and verify it there. (Presenter note: whether the admin who
   filed a form may also verify it is an open question for the owner.)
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
   The consent section is in English whatever language she has chosen.
3. **Send your consent form**: choose a PDF (or take a photo) and **Send**; it is
   stored in the private documents bucket and shows "Received. An administrator
   will check it." She can open what she sent. A file that is not really a PDF,
   JPEG or PNG is refused whatever its name. (She cannot replace a form that has
   been received or verified.)
4. **My tasks → School improvement plan → Start**: add an image or PDF under
   **Your files** (**Add file**), write the answer, add a link, **Save draft**
   as often as she likes, then **Send**. Sending with nothing in it is refused
   in words. Once sent the attempt is read-only (Submitted).
5. **My profile**: under **Your designation** she changes "ZEO" (for example to
   "Zonal Education Officer") and **Save**s: "Your designation is saved.", and it
   is still there after a reload.

## 3. Attendance: the administrator marks, the trainers read (6 min) 📱 — `progadmin`, then `stanzin` and `deachen`

1. Programme admin, on the laptop: **All tables → Training sessions → Webinar 1 →
   Take attendance** (ASCEND's sessions are in this table too; **Mark training
   attendance** lists RTT sessions only). On a phone the table's cards show no
   Take attendance: open **Edit row** and scroll to its foot instead. The sheet
   lists the cohort's three participants, under "Participants (3)". Tashi present, 55 minutes;
   Padma late, 40 minutes; Phuntsog absent. **Save attendance**: "Saved: 3 marks
   changed", and each row says "Marked by Demo Programme Admin" and the time.
   (Minutes count only with Present or Late; minutes on an Absent row refuse the
   whole form, which stays as typed and names the row: "Minutes count only for
   someone marked Present or Late. Clear the minutes of Phuntsog Wangyal, or
   change their mark. Nothing was saved.")
2. Stanzin (trainer): **Training** lists only his three ASCEND sessions.
   **Webinar 1 → View attendance**: the same marks, with no radios and no Save:
   "Attendance is recorded and corrected by GML administrators. This is a
   read-only view." He is never on his own sheet. Show this one on a phone.
3. Deachen (assistant): **Training** shows only the two sessions he assists
   (Webinar 1 and the Leh day). His read-only sheet shows no consent status, and
   the attendance list `/attendance` stays forbidden to him.

## 4. Review and resubmission (6 min) — `progadmin`, `stanzin`, `tashi`, `superadmin`

1. Programme admin: **Consent forms** (from Programmes, or the Home figure) →
   verify Tashi's form.
2. Stanzin, whose role has "Reviews submissions" ticked: **Training** now says
   "1 submission waits for your review" and opens **Approvals**. The request
   shows her attempt inline (answer, link and file; open the image), her name
   only, and no link into `/admin`. Write a comment ("Add how you will measure
   the goal each month") → **Request changes**. Without a comment it is refused
   ("Write a comment…") and the request stays pending. He can approve or request
   changes; rejecting stays an administrator's. Show `/approvals` on a phone too.
   (Deachen, Karma, Tashi and Rinchen are refused `/approvals`: Rinchen trains
   too, but her role is not ticked.)
3. Tashi: Home says "Changes were requested on your task", and her inbox has
   "Assignment needs changes" which opens attempt 1; she sees the feedback,
   starts **attempt 2**, revises, sends.
4. Super admin: **Approvals** → approve attempt 2 ("School improvement plan · #2").
   (Nobody can decide a request she submitted herself.)

## 5. Completion and reports (5 min) — `superadmin`

1. **Programmes → ASCEND 0.1**: Tashi's row now reads "1 of 1 session · 1 of 1
   required tasks · Consent verified", and her block **Completion requirements:
   ASCEND 0.1 completion** says "Automatic completion is off for this rule; this
   shows what it would decide" and "Still needed: …". **Record as completed**
   needs a reason: the form will not send without one, and the server refuses
   one sent empty ("Write the reason for this outcome."). With a reason it is
   recorded, and her **My programmes** then says "Completed on <today>".
2. **Download as CSV** (byte order mark, audited): Tashi completed, 1 attended,
   55 minutes, consent verified, required tasks 1 of 1, and in the trailing
   columns her designation and `completion_method` "admin"; and **Download
   allocation as CSV**: who trained and assisted at each session.
3. **Programmes → Programme reports**: one row per programme, cohort and phase;
   filter by district or zone; for ASCEND 0.1 Active 2, Completed 1, 1 session
   held, "2 of 3" attended of possible, tasks "1 of 3" (scroll the table sideways
   to see the tasks column): the cohort page's and the CSV's figures. Home's
   Programmes panel (ASCEND) counts both ASCEND groups, demo B too: Active 3,
   Cohorts running 2, Sessions held 3, Attendance 3 of 5, Completions 1.

## 6. Automatic completion, live (5 min) — `progadmin`, `superadmin`

Cohort **ASCEND 0.1 demo B** has one participant, Sonam Dolkar (no login): Phase
1 completed, present at the first of two held sessions, unmarked at the second.

1. **All tables → Completion rules → Demo B completion**: **Edit**, set **On** to
   yes, **Save changes**.
   On the cohort page her block no longer says automatic completion is off, and
   reads "Required sessions attended: 1 of 2", below the 80% the rule needs.
2. **All tables → Training sessions → Demo B session 2 → Take attendance**: Sonam
   present, **Save attendance**. Back on the cohort page: "Completed automatically
   on <today>", and Home's Completions goes up by 1.
3. The programme admin reads there that only a Super Admin can take it back. As
   `superadmin`, in another window: **Revoke completion**, with a reason:
   "Completion revoked."; her enrolment is Active again, and Completions goes
   back. The rule now says a completion under it was revoked, so any new one is
   recorded by hand.

## 7. RTT: the indigenous trainer, a volunteer, the attendance (6 min) — `progadmin`, `rinchen`, `tsering`, `iqbal`, `karma`

1. Programme admin: **All tables → Training sessions → Reading comprehension: live
   webinar → Take attendance**: Tsering present, Fatima late, **Save attendance**.
2. Rinchen: her teacher pages (**My teaching**, **RTT Training**) plus
   **Training**: the "Reading comprehension: live webinar" where she is the
   trainer. **View attendance** shows the marks read only (never her own row);
   **Session material** shows the subject's material, read only: the module
   "Reading for meaning in Classes 3 to 5" with its learning objectives, its two
   lessons ("Talk before you read", "Retell it in your own words") and the
   reading "Reading comprehension: an overview (Wikipedia)". (Presenter note:
   the reading opens Wikipedia, an outside site; do not click it if the room is
   offline. The same holds at 8.1.) Tsering's subject page shows Present.
3. Prof. Iqbal: **Training** lists the CPA webinar with **View attendance**.
4. Karma (a volunteer training observer): **Training → Observe the training** →
   Rinchen's form: Delivery, Pedagogy, Content, Participant engagement,
   Recommendations, Overall comment → **Save draft** or **Submit**. Once
   submitted it is read-only. She has no attendance or material link, and the
   material page's address answers not found for her.

## 8. RTT regression: teacher, mentor, observer (6 min)

1. Tsering (teacher): Home ("What's next"), **RTT Training** (Phase 2 is "Your
   phase", three subjects; **CPA in mathematics** has its webinar with a **Join**
   link; **Reading comprehension** has a module with two lessons to **Mark done**,
   a required reading and the quiz "Reading comprehension: check your
   understanding", which Home counts as an open quiz until she takes it; the
   reading carries a "PDF" tag although it is a web link, a known cosmetic
   fault), **My teaching**, **My observations** (the Observation section password,
   `sectionPasswords.observation` in the accounts file): cycle OBS-2026-001,
   Nominated.
2. Dr. Anjali Bhatt (mentor): **My mentees** (the Mentorship section password,
   `sectionPasswords.mentorship`): five pairings. Rinchen's is in review: its
   card's chip says "review", in lower case, where the filter above says "In
   review" (a known wording fault). Tsering's card reads "1 meeting" with no
   last date, since her one meeting is next week's. Open Tsering's: the meeting
   next week (4:00 pm, by video call, 45 min); **+ Log meeting** with a past date and
   **Save meeting** (it shows Held and the count goes from 1 to 2 meetings; back
   on **My mentees** her card reads "2 meetings · last <that date>");
   **Mark as missed** (the count drops back) and **Mark as held**.
3. Lobzang Tundup (observer): **Observation cycles** (the Observation section
   password): the four cycles assigned to him, OBS-2026-001 to 004.

## 9. Draft lesson plans stay private (3 min) — `anjali`, `observer`, `progadmin`, `tsering`

1. Tsering has an unsent plan, "Fractions, Grade 4, Term 2". Dr. Anjali's and
   Lobzang's plan lists in the repository do not show it; the programme admin
   does not find it under **All tables → Course outlines**, and its address
   answers not found for her.
2. Tsering opens her draft in **My teaching** and sends it for approval. The
   programme admin now sees it in **Approvals**.

## 10. A transfer keeps history and started learning (3 min) — `progadmin`

**Data → Teachers → Fatima Bano → Postings**: transfer her from GMS Drass to GHS
Kargil this year (**New school**, the year she left, the year she started,
**Record transfer**). Her profile (**Open profile**) now shows both postings with
years (GMS Drass 2026–2026, GHS Kargil 2026–present) and her RTT enrolment is
untouched. Back on her postings page, **Learning kept from earlier postings**
lists "Multigrade teaching in Drass": she was marked present at its webinar, so
it stays open to her although Kargil does not teach it.

## 11. Multi-role, kept and locked logins (3 min)

- Padma Lhamo: a teacher's menus plus **My programmes** (she is also an ASCEND
  participant, headmistress of GMS Nyoma); her Home carries both.
- Prof. Iqbal Hussain: a mentor's menus plus **Training** (he trains the CPA
  webinar).
- Dawa Chondol: her teacher record is closed, but she trains the Activity-based
  EVS webinar, so her login is kept as a member's: Home, Inbox and Settings plus
  **Training**, and no Teaching, RTT, Repo, Admin, Programmes or Observation.
  `/teaching` and `/rtt` are refused; `/training` opens.
- Nawang Gyalson: her only programme role was revoked, so her login is locked:
  sign-in says "This account is not active. Contact your programme
  administrator."

## 12. Administration: designation, retention, auto-enrolment, onboarding (8 min) — `progadmin`, `superadmin`

1. **Designation.** **All tables → ASCEND participants → Phuntsog Wangyal**:
   type "DIET Coordinator" as his designation and save. The ASCEND 0.1 cohort
   page shows it after his name, and so does the cohort CSV.
2. **Consent retention.** **Consent forms → Retention**: "Deleting originals is
   switched off. IT turns it on only after GML's written legal approval (see the
   runbook). Until then this page is a report only." There is no delete button,
   and the forms are listed as "Still taking part". The consent queue and Home's
   consent figure are unchanged.
3. **Auto-enrolment.** **All tables → Teachers → Add new**: a new teacher at any
   school. She is at once in the **All RTT participants** group (code RTT-ALL),
   her row under **All tables → Programme enrolments** has the source "added
   automatically with the teacher", and Home's RTT Active enrolments goes up
   by 1. (Show her row only: that group page's session and attendance figures
   read 0 for RTT, a known fault waiting to be fixed.)
4. **Bulk onboarding.** **Programmes → Onboard participants**: choose ASCEND 0.1
   and press **Download sample**. Upload three rows, each with "yes" under
   identityVerified: a new person with an e-mail, Phuntsog (matched by his name
   and phone, no e-mail), and a row with neither e-mail nor phone. **Check only**
   saves nothing and says "Ready", "Already in" ("Already in this cohort
   (Active)") and "Refused" ("Give an email address or a phone number."), with a
   check number. The programme admin goes no further: only a Super Admin applies
   a list. As `superadmin`, the same file has the same number; **Apply this one
   row** makes the login and enrols her, and the same file again has nothing to
   apply. The new person cannot sign in: nobody knows her password. On **Users**
   (People & Accounts on Home) the `superadmin` presses **Set password** on her
   account, which a programme admin may not; she signs in with it and lands on
   Settings to choose her own.
5. **One login at a time** (`superadmin`). **People & Accounts → Create an
   account**: e-mail, full name, role Member and an initial password (type one or
   **Generate**; it is shown in plain text in the form so it can be read out or
   noted before **Create account**, and nowhere afterwards: the form empties for
   the next account). Sign in as that person in the private window: the app
   shows Settings with "Choose your own password to continue" and a locked menu;
   she enters the initial password and her own twice, and her Home opens. Back as
   admin, give her a programme role (**All tables → Programme staff → Add new**:
   her login, ASCEND, role support) and she sees **Training** on her next page
   (empty until she is staffed on a session). Sign out (top right).

## What not to claim during the demo

- It runs on a local stack: real Supabase Auth and Storage, but not the hosted
  project, and no backups. Video transcoding, WhatsApp and e-mail delivery are
  not running.
- The approved rules are built, but nothing is released: no push, no merge into
  `main`, no staging, no production. Migrating production, which enrols every
  teacher in RTT, needs the owner's approval after IT's checks.
- Deleting consent originals stays switched off until GML's retention policy and
  a legal review approve it.
- Hindi and Bhoti are machine drafts, not reviewed. Twelve questions are still
  open for the owner (`specs/172-programme-foundation/decisions.md`), six of them
  from the acceptance test and the security review; the demo shows the defaults
  built for them.
- The acceptance test's faults that were not fixed before the demo are listed in
  `docs/demo/FINAL-DEMO-READINESS-REPORT.md` (section 6, "Waiting until after
  the demo"). Do not claim the admin tables work on a phone, the audit log is
  easy to read, the RTT group page's figures are right, or that Users shows a
  locked login as locked (M11: it lists Nawang as an active Member, step 12.4).
