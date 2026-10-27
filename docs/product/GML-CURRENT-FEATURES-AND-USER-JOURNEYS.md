# GOLDENMILE LMS

**Current Features & User Journey Specification**

## 1. Goldenmile LMS at a glance

Goldenmile LMS is Goldenmile's own website for its teacher and leadership training in Ladakh. Each person signs in with their own account and sees only what their work needs. It works on a computer or a phone. English is the main language; Hindi and Bhoti are also available as working drafts that no reviewer has checked yet.

In **RTT (Refresher Teacher Training)**, teachers work through their phase, subjects, lessons and quizzes, keep their teaching records, and are supported by mentors and classroom observers. In **ASCEND**, education leaders such as headmasters and zonal officers join a group, hand in a consent form, attend sessions and submit reviewed assignments.

One place holds the people, schools, sessions, attendance, work, progress and reports for both programmes, so the GML team can see who took part and who has completed.

## 2. User roles and responsibilities

Each login has one **account type**: Super Admin, Programme Admin, Teacher, Mentor, Observer, or Member (a basic account for trainers, volunteers and ASCEND participants). Admins can also give a person **programme responsibilities**, such as trainer for one group. A responsibility adds to what the person can do; it does not change the account type.

| User | What they can do |
|---|---|
| Super Admin | Everything a Programme Admin can do, plus create admins, change section passwords and settings, and permanently erase a consent form. Only a Super Admin can delete expired consent originals, and only if IT has switched that on (it is off). |
| Programme Admin | Manage people (except admins), schools, programmes, groups, enrolments, sessions, trainers and certifications; record and correct attendance (with the Super Admin, the only people who can); verify consent; review work; set up completion rules and record or revoke completion; onboard participants in bulk; see all reports and the consent retention report. |
| Teacher | Use RTT learning, including subjects already started before a transfer; keep classes, students, lesson plans (private until first sent) and classroom sessions; see own progress and observation cycles. |
| Mentor | Follow mentees: log meetings, fill in quarterly forms, track commitments, sign off observation cycles. |
| Classroom Observer | Fill in the observer form and scores for assigned observation cycles. |
| Trainer | See only their assigned sessions and view, but not change, their attendance. Open the session material of an RTT session they teach. Review submissions (approve or ask for changes) only when an admin has ticked "Reviews submissions" on their role. |
| Assistant Trainer | See their assigned sessions and read their attendance sheet: names, school, place, designation and training language, but not consent status. Cannot change it. |
| Indigenous Trainer | A certified teacher who also trains: keeps every teacher page and gains Training, with a trainer's rights above. |
| Volunteer | A trainer, assistant or training observer marked as a volunteer, with exactly that duty's access. A training observer writes feedback on a trainer's session. |
| ASCEND Participant | See own programme, sessions and attendance; upload consent; submit and resubmit assignments; change own designation; see progress and completion. |
| Several responsibilities | One login shows all of them together, for example teacher pages plus "My programmes", or Mentorship plus Training. If the teacher or mentor record becomes inactive, the login stays open for the responsibilities that remain and locks only when none remains. |

## 3. Current features

### A. RTT: teacher learning and support

- **Profiles and school history.** Profiles show current school, grades, past postings and participation. Admins record transfers and correct years without losing old postings. *Example:* both GMS Drass and GHS Kargil appear on Fatima Bano's profile.
- **Learning material and submissions.** Teachers see the subjects for their district or zone: lessons, readings, self-paced modules, quizzes and live webinars. They mark work done and upload "teach-back" videos for expert review. *Example:* Tsering joins a mathematics webinar from its Join link.
- **Learning kept after a transfer.** A subject a teacher had already started stays open after she moves, so she can finish it. Started means a lesson or reading ticked, a quiz or self-paced course begun, a teach-back video sent, or a webinar attended. It carries the label "Started at an earlier school", and the postings page lists what was kept. Subjects she never touched follow her current school. Scores and attempts are never lost or duplicated. *Example:* Fatima Bano moves from GMS Drass to GHS Kargil; a Drass subject she had started stays open.
- **Teaching records.** Teachers keep classes, students, lesson plans and classroom sessions, take class attendance, record marks, and send plans for admin approval. A lesson plan is private to its author until she first sends it for approval; administrators, mentors and observers cannot read an unsent draft. Anyone else who opens a classroom session that uses a lesson from an unsent plan sees a sentence instead of the lesson. *Limitation:* unsent classroom sessions are not private. Staff can already read them, and the screen now says so.
- **Mentoring.** A mentor and mentee share meetings, quarterly forms, commitments and videos. Cancelled meetings are kept. Protected by the Mentorship section password.
- **Classroom observation.** A cycle runs: teacher's pre-observation form, observer's rubric, teacher's reflection, then sign-off by the mentor or an admin. Protected by the Observation section password.
- **Attendance and progress.** Administrators record session attendance (see B). *Example:* "My RTT progress" shows Tsering's lessons done, quizzes passed and sessions attended.

### B. Training and programme management

- **Programmes and groups.** RTT and ASCEND are separate programmes with groups and phases. *Example:* "ASCEND 0.1".
- **Enrolment.** Every active teacher is enrolled in RTT automatically, in the group RTT-ALL, as soon as her teacher record exists; the enrolments table shows the source "added automatically with the teacher". Making the record inactive withdraws the enrolment; making it active again reopens it, unless an admin had closed it. An active teacher's RTT enrolment cannot be deleted, only withdrawn. Admins enrol ASCEND participants in ASCEND; the wrong kind is refused. People without e-mail can be enrolled without a login. A one-off catch-up for teachers already on record is built but has not been run on live data (see section 5).
- **One login, many responsibilities.** A person keeps one login for all her duties. If her teacher or mentor record becomes inactive but she still holds another live duty (a trainer role, or an active ASCEND profile), the login stays open as a basic Member account with those duties only. It locks only when none is left. The check runs on every page, so ending a role takes effect on the person's next page. *Example:* Dawa's teacher record is inactive but she still trains a webinar, so she keeps Training and Inbox and loses the teacher pages. Nawang, a Member whose only role was revoked, can no longer sign in.
- **Trainers, assistants and volunteers.** Admins give a programme role, then assign sessions. When a role ends, access stops on the person's next page. A programme role is never deleted, only revoked with a reason, so the history stays.
- **Trainer certification.** An indigenous trainer can be assigned only after certification is recorded. Saving a certification for a teacher who is not recorded as an active government-school teacher in Ladakh shows a warning; it never blocks. *Example:* Rinchen's certificate GML-IT-2026-001.
- **Sessions and attendance.** Webinars carry a link, in-person days a venue. Only Super Admins and Programme Admins record and correct attendance: present, late, absent or excused, with webinar minutes. There is no deadline, each mark says who made it and when, and the audit log keeps every change (from, to, minutes). A trainer or assistant sees the same sheet read-only. Nobody appears on her own list. Marks that trainers made before this rule stay as history. Training-observer feedback is locked once submitted.
- **Session material.** A trainer assigned to an RTT session opens "Session material" from Training: the session's module (or every module of its subject), their lessons and the subject's readings, read only. It shows no progress, quizzes or other teachers' records. Assistants, observers and support staff do not get it. *Example:* Rinchen, assigned to Reading comprehension, sees its modules.

### C. ASCEND: leadership development

- **Leadership profiles.** School or institution (or none), zone, district, state, designation, year joined the role, expected retirement and training language. The designation is free text of 1 to 120 characters (Headmaster, ZEO, ZRP, Principal, DIET Coordinator and so on); earlier values are kept. A participant can change her own designation on her profile page, and admins edit it in the participants table. It never gives or limits access. *Example:* an admin sets Phuntsog's designation to "DIET Coordinator".
- **Participation.** "My programmes" shows the group, phases, sessions with link or venue, and attendance.
- **Consent forms.** Participants upload a PDF or photo (up to 9 MB), stored privately; admins can upload a paper form. Admins verify or reject. A received form cannot be replaced by the participant; a correction is an admin's upload, which another admin verifies. The consent wording is always shown in English, also on Hindi and Bhoti pages.
- **Consent retention report.** A report page for admins lists each stored original consent form with the date it is due for deletion: 90 days after the last enrolment it covers has ended. A form is not due while its participant is still enrolled, or if she was never enrolled. The report deletes nothing. The deletion itself is built but switched off. IT can switch it on only after GML's written legal approval. There is no schedule. Only a Super Admin can delete, at most 100 forms at a time, after confirming. A deleted original is gone for good; its record, status and verification stay, and the participant's page says the original was deleted.
- **Assignments and feedback.** Participants save drafts with files, answers and links, then send. An admin approves or asks for changes with a comment; the participant sends a new attempt. Earlier attempts stay on record. A trainer reviews too when an admin has ticked "Reviews submissions" on her trainer role, for her programme or her group. She can approve or ask for changes, but not reject. She sees names only (no e-mail, phone, school or consent), never reviews her own work, and loses the right when the role is revoked or the box is unticked. Her Training page shows how many submissions wait for her.
- **Completion rules.** The group page shows each person's sessions, tasks, consent and phases. An admin sets up a completion rule for a programme or one group: the required phases, tasks and sessions, and the minimum attendance (80% by default). Present and late count as attended; excused does not. A rule is not met until every listed session has been held. A rule is off until an admin turns it on, and the group page first shows who it would complete. When a participant meets an active rule she is completed automatically. No rule comes switched on; GML sets up the ASCEND rule.
- **Completion by hand.** An admin can still record "completed" or "not completed", and must write a reason for either. Gaps show as warnings and do not block it. An admin's own enrolment is completed by another admin. If a correction later means the requirements are no longer met, the group page warns, and an admin revokes the completion (the enrolment reopens, with a reason) or keeps it. Completion is not certification.
- **RTT cycles.** A completion rule for RTT never closes the enrolment; it only records that a cycle was completed. GML has not yet defined an RTT cycle, so none is set up.

### D. Administration and reporting

- **Accounts.** Admins create logins with a starting password that must be changed at first sign-in. People can also request an account.
- **Bulk onboarding.** An admin uploads a CSV (up to 200 rows) for one ASCEND group. Each row finds or creates the participant's profile and enrols her; a row with an e-mail also creates a Member login, or links her existing login without changing it. A row without e-mail gives a profile and enrolment but no login. People are matched by e-mail, else by name and phone; a name alone never matches. An existing profile is never changed, nobody is reactivated, and uploading the same file again changes nothing. No password is ever in the file, the report or the logs. A new login has no password anyone knows until an admin sets a first password on Users at handover, and the person must change it at first sign-in. The report shows each row's outcome and can be downloaded. *Limitation:* there is no activation e-mail yet, because e-mail delivery is not switched on.
- **Programme oversight.** Home lists what is waiting for each person. Admins also see a Programmes panel for one programme or all.
- **Reports and downloads.** Reports by programme, group, phase, district and zone, with spreadsheet (CSV) downloads. *Example:* a list of who trained and assisted at each session. The group download also shows each participant's designation and completion, and it agrees with the group page and the participant's own page.
- **History and protection.** Important changes are logged with who and when. Sent work cannot be edited, nobody can approve their own work or change the status of their own enrolment, and records cannot be moved to another person.

## 4. User journeys

**Journey 1: Tsering using RTT**

1. Tsering signs in; Home shows what is next. Her RTT enrolment was made automatically with her teacher record.
2. She opens RTT Training: her phase and subjects.
3. She works through lessons and readings, marks them done, and takes a quiz.
4. She joins a webinar; an administrator marks her present.

*Result:* My RTT progress shows her lessons, quizzes and attendance.

**Journey 2: A teacher transferring from Kargil to Leh**

1. An admin records the transfer: new school, year left, year started.
2. Both postings stay on her profile with their years.
3. Her quiz results, attendance, observations and mentoring records stay with her.
4. Her subjects now follow the Leh school. A Kargil-only subject she had already started stays open, marked "Started at an earlier school", so she can finish it. Kargil-only subjects she never touched disappear.

*Result:* full school history; new learning follows the current school, and started learning can be finished.

**Journey 3: Stanzin training a session, an administrator taking attendance**

1. Stanzin opens Training: only the three assigned ASCEND sessions appear, each with a View attendance link.
2. After Webinar 1, a Programme Admin opens it and takes attendance: marks each person, adds minutes, and saves.
3. Stanzin chooses View attendance on Webinar 1. The same list appears, read only, with no Save. It shows the group's participants; a trainer never appears on her own list.
4. A later correction (late to present) is made by an admin, not by Stanzin.

*Result:* each mark records who made it and when, and each change is logged. Minutes on an absent row are refused.

**Journey 4: Tashi completing ASCEND**

1. An admin enrols Tashi in ASCEND 0.1; her Home lists her consent form and tasks.
2. She uploads her consent form, which reads in English; an admin verifies it.
3. She attends Webinar 1; an admin marks her present for 55 minutes.
4. She sends her School improvement plan. Stanzin, whose trainer role an admin has marked as reviewing submissions, asks for changes with a comment; her second attempt is approved.
5. If GML has switched on a completion rule for ASCEND 0.1 and she meets it, she is completed automatically. Where no rule is on, an admin reviews her record and records completion, with a reason.

*Result:* My programmes shows Completed, and reports count her.

**Journey 5: A mentor and an observer supporting a teacher**

1. Dr. Anjali, the mentor, opens Mentorship with its section password.
2. Dr. Anjali logs a meeting, later marks it held or missed, and updates commitments.
3. Lobzang, the classroom observer, opens an assigned cycle after Tsering's pre-observation form and fills in the rubric.
4. Tsering adds her reflection; Dr. Anjali signs the cycle off.

*Result:* Tsering's mentoring and observation records stay together.

**Journey 6: A Programme Admin managing ASCEND**

1. The admin adds a participant (zone, district and state fill in from the school), or uploads a CSV for a whole group.
2. The admin enrols the participant in ASCEND 0.1 (the upload does this itself). For a new login, the admin sets a first password on Users at handover.
3. The admin assigns trainers to sessions (an indigenous trainer needs certification first) and ticks "Reviews submissions" for trainers who should review.
4. After each session, the admin takes attendance.
5. The admin checks the group page, then downloads the programme report.

*Result:* the report, group page and participant pages show the same completion.

**Journey 7: Rinchen, teacher and indigenous trainer**

1. Rinchen signs in once, with the teacher account.
2. Teacher pages and Training both appear.
3. Rinchen views the attendance of a webinar she trains, read only, and opens the Session material of an RTT session she teaches. Karma, a volunteer, submits feedback on the session.
4. If Rinchen's teacher record becomes inactive, the teacher pages close but the login stays open for Training and her trainer duties. It locks only when no responsibility remains.

*Result:* one login for both roles; an inactive teacher record closes only the teacher pages.

## 5. What is built, and what is still pending

**Built and checked.** On 22 October the features then built were walked through in a real browser, on computer and phone-sized screens, for every role, with real sign-in and file storage on a test computer and made-up people. Some of those steps have since changed, for example trainers no longer mark attendance. The new rules in sections 3 and 4 are built in five stages and checked by automated tests that run the real code against a real test database. The full gate passed on the final commit `6ae7e9e`, which holds all five stages: a new database migrated twice, the database catalogue check, type check, code-style check, full build, source-rule tests, script tests, every behaviour test one by one and in parallel, and the upgrade check. The earlier stage gates were not all green the first time: those of stages 2 and 3 found three failing tests, fixed before the next stage began (`7dd585d`, `08e53f3`), and stage 1's parallel run passed when it was run again. The new rules have not yet been walked through in a browser, and the demonstration script has not yet been updated for them. Section 6 names the commits and tests.

**Not tested:** video processing, WhatsApp with the real service, e-mail, backups, a shared test website, hosted staging and real phones. Nothing was run against the live website or its database.

**Languages.** The English text is final. The Hindi and Bhoti text is machine-drafted and has not been reviewed: these changes add 206 new strings and reword 5 in each language, listed for Tashi in `docs/i18n-review/existing-strings-backlog.md`.

**Today versus the GML team's requests.** The 21 October team feedback answered several open questions, and the owner approved the rules on 23 October. The table shows each request and what is now built. All of it is built and tested on a local test computer. None of it is released, and none of it has been tried on a shared test website or on live data.

| Topic | Team request (21 October) | Built now |
|---|---|---|
| Existing RTT teachers | Enrol all; earlier records still need approval | Every active teacher is enrolled in RTT automatically, new teachers too. A catch-up for teachers already on record is built and tested on test data shaped like live data: it never changes a teacher record, gives an inactive teacher with real RTT activity a withdrawn enrolment (dates are assumptions), and gives nobody an invented one. It has not been run on live data. It needs the owner's approval after IT's read-only preview. |
| Learning after a transfer | Keep them available | Built narrowly: a subject she had already started stays open, with no expiry, and new subjects follow her current school. Scores and attempts are kept. |
| Inactive teacher who still trains | Separate teacher and trainer accounts (a second account cannot be an indigenous trainer) | Built another way, as approved on 23 October: one login with several responsibilities. An inactive teacher record closes only the teacher pages. The login locks only when no responsibility remains. Two accounts were not built. |
| Correcting attendance | GML team and admins | Built: only Super Admins and Programme Admins record and correct attendance, with no deadline. Trainers and assistants view it. Every change is logged. Programme Admins are not limited to their own programmes. |
| Lesson-plan drafts | GML team and admins | Built as approved: an unsent lesson plan is private to its author, administrators included, until she first sends it for approval. Unsent classroom sessions are not covered. |
| Trainers opening RTT material | GML team and admins | Built: a trainer assigned to an RTT session opens that session's material read only. Assistants, observers and support staff do not. |
| Keeping consent forms | Three months, then the spreadsheet only | Built: a report of originals due 90 days after the last enrolment ended, and a deletion that stays switched off until GML's written legal approval and IT's switch. The rest of the profile is not trimmed after 90 days. That is a legal question. |
| Locking checked work | Lock after confirmation | Unchanged: sent attempts and received forms were already locked. A correction to a received form is an admin's upload, verified by another admin. |
| Language | Consent and materials in English only; Tashi checks other text | English is the main language. The consent wording is always shown in English. Hindi and Bhoti stay as unreviewed machine drafts until Tashi checks them. |

The owner's 23 October approvals also cover free-text designation, trainer review of submissions, automatic completion, bulk onboarding and the certification warning. Section 3 describes them.

**What would change for people.**

- Administrators take every session's attendance; trainers and assistants only view it.
- No trainer reviews submissions until an admin ticks "Reviews submissions" on her role.
- Unsent lesson plans disappear from administrators', mentors' and observers' views.
- A Member whose last responsibility has ended is locked out at her next page.
- Every active teacher gains an RTT enrolment once the catch-up runs.
- A completion decision, either way, needs a reason. Nobody changes the status of her own enrolment.
- The designations list is gone from the admin tables; a designation is typed.

**Still open.** These do not block what is built; the defaults above apply until they are answered.

- What makes up an RTT cycle. Until GML defines it, no RTT cycle rule exists.
- Whether an excused absence counts as attended (today it does not).
- Whether late joiners are exempt from required sessions held before they enrolled (today they are not).
- Whether the rest of a profile is trimmed after the 90 days (not built).
- Whether an old verified consent is still valid on re-enrolment after its original is deleted.
- Whether Programme Admins should be limited to their own programmes (today they are not).

**External approvals still open.**

- Deleting consent originals: GML's written retention policy and a privacy and legal review; then IT switches deletion on and removes the files from the disaster-recovery copy.
- The RTT catch-up on live data: the owner's explicit approval, IT's read-only preview first, and a rehearsal on a restored copy of live data.
- A shared test website and real-service tests: IT.
- Pushing, merging, running the automatic checks online and deploying: the owner.
- Reviewed Hindi and Bhoti: Tashi.
- Activation e-mails: IT turning on e-mail delivery. Until then an admin sets each first password.

**Before a shared demo or live use:** IT confirms that testing cannot affect the live website and sets up a shared test site; Goldenmile gives the approvals above; the new screens are walked through in a real browser on computer and phone, and the demonstration script is brought up to date; the update, including the RTT catch-up, is rehearsed on a copy of live data; native speakers review Hindi and Bhoti; key journeys are repeated on real phones.

**Readiness today:** the new rules are built and tested on a local test computer; the local demonstration still has to be walked through in a browser with them; shared test website not ready; live use not ready.

## 6. Where each item is built and checked

Everything below is on the programme branch, up to commit `6ae7e9e`. The redesigned version receives it by merge. Behaviour tests (`<name>.test.ts`, in `tests/behaviour`) run the real code on a real database. Source-rule tests (`test_NNN`, in `tests/governance`) read the source. The tests were run in the stage gates, not again for this document.

| Item | Built (merge commit) | Checked by |
|---|---|---|
| Automatic RTT enrolment and catch-up | `a086017`, `7df1fed`, `abec9ae`; database `39d38e9` | `rtt-enrolment-backfill`, `admin-enrolment-rules`, `programme-rules-schema` |
| Learning kept after a transfer | `094993b` | `rtt-transfer-continuity` |
| One login, many responsibilities | `323aec7` | `role-deactivation-live-grants`, `proxy-kept-login`, `ui-nav-inactive-record`, `test_186` |
| Attendance by administrators only | `bec84f9` | `rtt-attendance-marking`, `test_188` |
| Trainer review of submissions | `d1370cd`, `543d1dc`, `c2208f7` | `approvals-trainer-review`, `admin-programme-staff`, `test_184` |
| Session material | `da2fce7` | `training-material` |
| Certification warning | `80eb1ab` | `admin-certifications` |
| Free-text designation | `935ba4a` | `admin-ascend-participants`, `admin-ascend-participant-detail`, `programmes-participant` |
| Consent retention report | `8abf5c3`, `6be2e8f` | `consent-retention`, `programmes-participant`, `test_189` |
| Bulk onboarding | `9ecc86e` | `ascend-onboarding`, `test_190` |
| Completion rules and automatic completion | `cc23af1`, `13e3c22`, `6994192`, `61343d5`, `a3efe42` | `completion-rules-sql`, `worker-completion-sweep`, `admin-completion-rules`, `programme-auto-completion`, `test_191` |
| Completion shown to participants and in downloads | `6be2e8f` | `programme-completion`, `programmes-participant`, `teacher-participation` |
| English consent wording | `6be2e8f` | `programmes-participant` |
| Private draft lesson plans | `48f8df1`, `abec9ae` | `teaching-draft-privacy`, `admin-draft-plans-grid`, `test_187` |
| Demo data for these rules | `0a44953` | seeded twice from a fresh start; no behaviour test |
