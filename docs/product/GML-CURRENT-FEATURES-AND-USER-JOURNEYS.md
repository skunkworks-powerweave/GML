# GOLDENMILE LMS

**Current Features & User Journey Specification**

## 1. Goldenmile LMS at a glance

Goldenmile LMS is Goldenmile's own website for its teacher and leadership training in Ladakh. Each person signs in with their own account and sees only what their work needs. It works on a computer or a phone. Every feature was tried on a laptop screen and many also at a phone's screen size, in a computer browser rather than on a real phone. A few admin tasks are still awkward on a phone (section 5). English is the main language; Hindi and Bhoti are also available as working drafts that no reviewer has checked yet.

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
- **Learning material and submissions.** Teachers see the subjects for their district or zone: lessons, readings, self-paced modules, quizzes and live webinars. They mark work done and upload "teach-back" videos for expert review. *Example:* Tsering joins a mathematics webinar from its Join link. *Limitation:* the quiz editor can still make a quiz live with no questions (M9, section 5).
- **Learning kept after a transfer.** A subject a teacher had already started stays open after she moves, so she can finish it. Started means a lesson or reading ticked, a quiz or self-paced course begun, a teach-back video sent, or a webinar attended. It carries the label "Started at an earlier school", and the postings page lists what was kept. Subjects she never touched follow her current school. Scores and attempts are never lost or duplicated. *Example:* Fatima Bano moves from GMS Drass to GHS Kargil; a Drass subject she had started stays open.
- **Teaching records.** Teachers keep classes, students, lesson plans and classroom sessions, take class attendance, record marks, and send plans for admin approval. A lesson plan is private to its author until she first sends it for approval; administrators, mentors and observers cannot read an unsent draft. Anyone else who opens a classroom session that uses a lesson from an unsent plan sees a sentence instead of the lesson, and an admin cannot move such a session to another teacher without clearing the lesson. Deleting a teacher deletes her unsent plans and their lessons; a plan she has sent stays, with no owner. The admin tables add and edit only the programme's own outlines; a teacher writes her plans on her Teaching pages. *Limitation:* unsent classroom sessions are not private. Staff can already read them, and the screen now says so. The marks list counts an absent student as marked (M12).
- **Mentoring.** A mentor and mentee share meetings, quarterly forms, commitments and videos. Cancelled meetings are kept. Each pairing card counts the meetings booked or held ("1 meeting", "2 meetings") and gives the date of the latest one held, never a future booking. Protected by the Mentorship section password.
- **Classroom observation.** A cycle runs: teacher's pre-observation form, observer's rubric, teacher's reflection, then sign-off by the mentor or an admin. Protected by the Observation section password.
- **Attendance and progress.** Administrators record session attendance (see B). *Example:* "My RTT progress" shows Tsering's lessons done, quizzes passed and sessions attended.

### B. Training and programme management

- **Programmes and groups.** RTT and ASCEND are separate programmes with groups and phases. *Example:* "ASCEND 0.1". *Limitation:* the RTT Phases table also lists ASCEND's phases, and cannot add one for ASCEND (M14).
- **Enrolment.** Every active teacher is enrolled in RTT automatically, in the group RTT-ALL, as soon as her teacher record exists; the enrolments table shows the source "added automatically with the teacher". Making the record inactive withdraws the enrolment; making it active again reopens it, unless an admin had closed it. An active teacher's RTT enrolment cannot be deleted, only withdrawn. Admins enrol ASCEND participants in ASCEND; the wrong kind is refused. People without e-mail can be enrolled without a login. A one-off catch-up for teachers already on record is built but has not been run on live data (see section 5).
- **One login, many responsibilities.** A person keeps one login for all her duties. If her teacher or mentor record becomes inactive but she still holds another live duty (a trainer role, or an active ASCEND profile), the login stays open as a basic Member account with those duties only. It locks only when none is left. The check runs on every page, so ending a role takes effect on the person's next page. The videos she uploaded as a teacher close with her teacher record: a kept login no longer opens her classroom, observation or mentorship videos. She keeps the WhatsApp clips she sends that are attached to nothing. *Example:* Dawa's teacher record is inactive but she still trains a webinar, so she keeps Training and Inbox and loses the teacher pages. Nawang, a Member whose only role was revoked, can no longer sign in. *Limitation:* Users still lists a locked login as an active account (M11).
- **Trainers, assistants and volunteers.** Admins give a programme role, then assign sessions. When a role ends, access stops on the person's next page. A programme role is never deleted, only revoked with a reason, so the history stays.
- **Trainer certification.** An indigenous trainer can be assigned only after certification is recorded. Saving a certification for a teacher who is not recorded as an active government-school teacher in Ladakh shows a warning; it never blocks. *Example:* Rinchen's certificate GML-IT-2026-001.
- **Sessions and attendance.** Webinars carry a link, in-person days a venue. Only Super Admins and Programme Admins record and correct attendance: present, late, absent or excused, with webinar minutes. If one row is wrong, for example minutes on an Absent row, nothing is saved: the sheet comes back as it was typed, and the message names the person to correct. An ASCEND group's sheet lists its "Participants", an RTT sheet its "Teachers". There is no deadline, each mark says who made it and when, and the audit log keeps every change (from, to, minutes). A trainer or assistant sees the same sheet read-only. Nobody appears on her own list. Marks that trainers made before this rule stay as history. Training-observer feedback is locked once submitted.
- **Session material.** A trainer assigned to an RTT session opens "Session material" from Training: the session's module (or every module of its subject), their lessons and the subject's readings, read only. It shows no progress, quizzes or other teachers' records. Assistants, observers and support staff do not get it. *Example:* Rinchen, assigned to Reading comprehension, sees its modules.

### C. ASCEND: leadership development

- **Leadership profiles.** School or institution (or none), zone, district, state, designation, year joined the role, expected retirement and training language. The designation is free text of 1 to 120 characters (Headmaster, ZEO, ZRP, Principal, DIET Coordinator and so on); earlier values are kept. A participant can change her own designation on her profile page, and admins edit it in the participants table. It never gives or limits access. *Example:* an admin sets Phuntsog's designation to "DIET Coordinator".
- **Participation.** "My programmes" shows the group, phases, sessions with link or venue, and attendance.
- **Consent forms.** Participants upload a PDF or photo (up to 9 MB), stored privately; admins can upload a paper form. Admins verify or reject. A received form cannot be replaced by the participant; a correction is an admin's upload, which another admin verifies. The consent wording is always shown in English, also on Hindi and Bhoti pages. *Limitation:* an admin can upload on screen only when there is no form or it was rejected, so a correction to a received or verified form cannot yet be filed there (M8). The app does not yet stop the admin who uploaded a correction from verifying it herself (M7, an owner decision in section 5).
- **Consent retention report.** A report page for admins lists each stored original consent form with the date it is due for deletion: 90 days after the last enrolment it covers has ended. A form is not due while its participant is still enrolled, or if she was never enrolled. The report deletes nothing. The deletion itself is built but switched off. IT can switch it on only after GML's written legal approval. There is no schedule. Only a Super Admin can delete, at most 100 forms at a time, after confirming. A deleted original is gone for good; its record, status and verification stay, and the participant's page says the original was deleted.
- **Assignments and feedback.** Participants save drafts with files, answers and links, then send. An admin approves or asks for changes with a comment; the participant sends a new attempt. Earlier attempts stay on record. A trainer reviews too when an admin has ticked "Reviews submissions" on her trainer role, for her programme or her group. She can approve or ask for changes, but not reject. She sees names only (no e-mail, phone, school or consent), never reviews her own work, and loses the right when the role is revoked or the box is unticked. Her Training page shows how many submissions wait for her.
- **Completion rules.** The group page shows each person's sessions, tasks, consent and phases. An admin sets up a completion rule for a programme or one group: the required phases, tasks and sessions, and the minimum attendance (80% by default). Present and late count as attended; excused does not. A rule is not met until every listed session has been held. A rule is off until an admin turns it on, and the group page first shows who it would complete. When a participant meets an active rule she is completed automatically. No rule comes switched on; GML sets up the ASCEND rule.
- **Completion by hand.** An admin can still record "completed" or "not completed", and must write a reason for either. Gaps show as warnings and do not block it. An admin's own enrolment is completed by another admin. An automatic completion keeps what counted for her when it was recorded: the listed phases, her group's listed tasks and the listed sessions that had been held. Only a correction to her own records, such as a mark changed from present to absent, can mean those are no longer met. The group page then warns, and an admin revokes the completion (the enrolment reopens, with a reason) or keeps it. Changing a rule, its items or its sessions (cancelling, restoring or moving one) never brings the warning. Completion is not certification.
- **RTT cycles.** A completion rule for RTT never closes the enrolment; it only records that a cycle was completed. GML has not yet defined an RTT cycle, so none is set up.

### D. Administration and reporting

- **Accounts.** Admins create logins with a starting password that must be changed at first sign-in. After **Create account** the form empties for the next account, starting password included, so the admin notes the password first. People can also request an account.
- **Bulk onboarding.** An admin uploads a CSV (up to 200 rows) for one ASCEND group. Each row finds or creates the participant's profile and enrols her; a row with an e-mail also creates a Member login, or links her existing login without changing it. A row without e-mail gives a profile and enrolment but no login. People are matched by e-mail, else by name and phone; a name alone never matches. Names are compared ignoring capitals and reading any run of spaces, a no-break space included, as one space, so a name pasted from a web page finds her profile instead of making a second one. Account requests and the admin tables' CSV import compare names the same way. An existing profile is never changed, nobody is reactivated, and uploading the same file again changes nothing. No password is ever in the file, the report or the logs. A new login has no password anyone knows until an admin sets a first password on Users at handover, and the person must change it at first sign-in. The report shows each row's outcome and can be downloaded. It counts every person it enrolled, a new one too, whose row says "Enrolled in this cohort". *Limitation:* there is no activation e-mail yet, because e-mail delivery is not switched on.
- **Programme oversight.** Home lists what is waiting for each person. Admins also see a Programmes panel for one programme or all.
- **Reports and downloads.** Reports by programme, group, phase, district and zone, with spreadsheet (CSV) downloads. *Example:* a list of who trained and assisted at each session. The group download also shows each participant's designation and completion, and it agrees with the group page and the participant's own page. *Limitation:* for RTT, the group page, its downloads and the reports count no sessions and no trainers (M10).
- **History and protection.** Important changes are logged with who and when. Sent work cannot be edited, nobody can approve their own work or change the status of their own enrolment, and records cannot be moved to another person. A form sent from a page the person may no longer use, such as a quiz left open while her teacher record was made inactive, is not saved: the page reloads and shows the Forbidden page, or the sign-in page if she is signed out. The Forbidden page's Go home button is readable. On a site served over plain http, such as the local demo, pages no longer tell the browser to switch to https; a live site must use https, and the deployment check refuses a public address without it. *Limitation:* the audit log page is hard to read: details are cut off, people show as codes and times are in UTC (M13). Its download is readable.

## 4. User journeys

**Journey 1: Tsering using RTT**

1. Tsering signs in; Home shows what is next. Her RTT enrolment was made automatically with her teacher record.
2. She opens RTT Training: her phase and subjects.
3. She opens Reading comprehension: a module with two lessons and a required reading, which she marks done, and the quiz "Reading comprehension: check your understanding", which she takes. Until she takes it, Home counts it as an open quiz.
4. She joins a webinar; an administrator marks her present.

*Result:* My RTT progress shows her lessons, quizzes and attendance.

**Journey 2: Fatima Bano transferring from Drass to Kargil**

1. An admin records her transfer from GMS Drass to GHS Kargil: new school, year left, year started.
2. Both postings stay on her profile with their years. Her RTT enrolment is untouched.
3. Her quiz results, attendance, observations and mentoring records stay with her.
4. Her subjects now follow the Kargil school. "Multigrade teaching in Drass", a Drass-only subject she had started by attending its webinar, stays open, marked "Started at an earlier school", so she can finish it. Drass-only subjects she never touched disappear.

*Result:* full school history; new learning follows the current school, and started learning can be finished.

**Journey 3: Stanzin training a session, an administrator taking attendance**

1. Stanzin opens Training: only the three assigned ASCEND sessions appear, each with a View attendance link.
2. After Webinar 1, a Programme Admin opens it and takes attendance: marks each person, adds minutes, and saves. Minutes on an Absent row are refused: nothing is saved, the marks stay as she typed them, and the message names the person to correct.
3. Stanzin chooses View attendance on Webinar 1. The same list appears, read only, with no Save. It lists the group's "Participants"; a trainer never appears on her own list.
4. A later correction (late to present) is made by an admin, not by Stanzin.

*Result:* each mark records who made it and when, and each change is logged.

**Journey 4: Tashi completing ASCEND**

1. An admin enrols Tashi in ASCEND 0.1; her Home lists her consent form and tasks.
2. She uploads her consent form, which reads in English; an admin verifies it.
3. She attends Webinar 1; an admin marks her present for 55 minutes.
4. She sends her School improvement plan. Stanzin, whose trainer role an admin has marked as reviewing submissions, asks for changes with a comment; her second attempt is approved.
5. If GML has switched on a completion rule for ASCEND 0.1 and she meets it, she is completed automatically. Where no rule is on, an admin reviews her record and records completion, with a reason.

*Result:* My programmes shows Completed, and reports count her.

**Journey 5: A mentor and an observer supporting a teacher**

1. Dr. Anjali, the mentor, opens Mentorship with its section password.
2. Dr. Anjali logs a meeting, later marks it held or missed, and updates commitments. Tsering's pairing card counts the meetings and gives the date of the latest one held.
3. Lobzang, the classroom observer, opens an assigned cycle after Tsering's pre-observation form and fills in the rubric.
4. Tsering adds her reflection; Dr. Anjali signs the cycle off.

*Result:* Tsering's mentoring and observation records stay together.

**Journey 6: A Programme Admin managing ASCEND**

1. The admin adds a participant (zone, district and state fill in from the school), or uploads a CSV for a whole group; its report counts everyone it enrolled.
2. The admin enrols the participant in ASCEND 0.1 (the upload does this itself). For a new login, the admin sets a first password on Users at handover.
3. The admin assigns trainers to sessions (an indigenous trainer needs certification first) and ticks "Reviews submissions" for trainers who should review.
4. After each session, the admin takes attendance.
5. The admin checks the group page, then downloads the programme report.

*Result:* the report, group page and participant pages show the same completion.

**Journey 7: Rinchen, teacher and indigenous trainer**

1. Rinchen signs in once, with the teacher account.
2. Teacher pages and Training both appear.
3. Rinchen views the attendance of a webinar she trains, read only, and opens the Session material of an RTT session she teaches: a module, its lessons and a reading. Karma, a volunteer, submits feedback on the session.
4. If Rinchen's teacher record becomes inactive, the teacher pages close but the login stays open for Training and her trainer duties. It locks only when no responsibility remains.

*Result:* one login for both roles; an inactive teacher record closes only the teacher pages.

## 5. What is built, and what is still pending

**Built and checked.** The new rules in sections 3 and 4 were built in five stages and checked by automated tests that run the real code against a real test database. The gates of stages 2 and 3 found three failing tests, fixed before the next stage began (`7dd585d`, `08e53f3`), and stage 1's parallel run passed when it was run again. A security review of the five stages then found 7 faults, 4 medium and 3 low. All 7 were fixed and checked again (`6a7215b`, `35826ac`, `d24eac2`, `b5f9524`). A second review of those fixes found 2 low faults: one is fixed (`198577a`), the other is listed below. The demonstration script was brought up to date for the new rules (`4c2e35f`). Section 6 names the commits and tests.

**Acceptance test and final verification.** On 29 October testers used every feature and the whole demonstration script in a real browser, on the local demo of version `70b137b`, for every role, on a laptop screen and, for many pages, a phone-sized screen. Of 33 features, 7 passed, 26 passed with faults and none failed. They found 1 critical fault, 14 medium and 69 low (the report numbers the medium ones M1 to M14). The critical fault, the 4 medium faults a demo would show (M1 to M4) and 4 low ones are fixed (section 6). The final verification then ran on the fixed versions, `b515574` and `e77bf2f`. Every automatic check passed on both, and every behaviour test that can run on this computer passed three times running (gate logs `v4-feat`, `v4-int`). The browser tests passed 119 of 119 twice, each from a fresh reset. Each fixed fault was checked again on screen, and the hand check of six screens passed 12 of 12. Two earlier runs are not counted. In the first, one test borrowed another test's data (fixed in `81abba0`) and six crashed when the computer ran out of memory; a restart of the computer cut off the second.

**Not tested:** video processing, WhatsApp and e-mail with the real services, backups and restore, real phones and cameras, screen readers, Firefox and Safari, a shared test website and hosted staging. Every phone test used a computer browser set to a phone's width. Nothing was run against the live website or its database.

**Languages.** The English text is final. The Hindi and Bhoti text is machine-drafted and has not been reviewed: the approved rules add 206 new strings and reword 5 in each language, and the fixes since then add 5 and reword 7 more, all listed for Tashi in `docs/i18n-review/existing-strings-backlog.md`.

**Today versus the GML team's requests.** The 21 October team feedback answered several open questions, and the owner approved the rules on 23 October. The table shows each request and what is now built. All of it is built and tested on a local test computer. None of it is released, and none of it has been tried on a shared test website or on live data.

| Topic | Team request (21 October) | Built now |
|---|---|---|
| Existing RTT teachers | Enrol all; earlier records still need approval | Every active teacher is enrolled in RTT automatically, new teachers too. A catch-up for teachers already on record is built and tested on test data shaped like live data: it never changes a teacher record, gives an inactive teacher with real RTT activity a withdrawn enrolment (dates are assumptions), and gives nobody an invented one. It has not been run on live data. It needs the owner's approval after IT's read-only preview. |
| Learning after a transfer | Keep them available | Built narrowly: a subject she had already started stays open, with no expiry, and new subjects follow her current school. Scores and attempts are kept. |
| Inactive teacher who still trains | Separate teacher and trainer accounts (a second account cannot be an indigenous trainer) | Built another way, as approved on 23 October: one login with several responsibilities. An inactive teacher record closes only the teacher pages. The login locks only when no responsibility remains. Two accounts were not built. |
| Correcting attendance | GML team and admins | Built: only Super Admins and Programme Admins record and correct attendance, with no deadline. Trainers and assistants view it. Every change is logged. Programme Admins are not limited to their own programmes. |
| Lesson-plan drafts | GML team and admins | Built as approved: an unsent lesson plan is private to its author, administrators included, until she first sends it for approval. Deleting a teacher deletes her unsent plans. Unsent classroom sessions are not covered. The audit log still shows admins that an unsent plan exists, with its subject, grade and term (an owner decision, below). |
| Trainers opening RTT material | GML team and admins | Built: a trainer assigned to an RTT session opens that session's material read only. Assistants, observers and support staff do not. |
| Keeping consent forms | Three months, then the spreadsheet only | Built: a report of originals due 90 days after the last enrolment ended, and a deletion that stays switched off until GML's written legal approval and IT's switch. The rest of the profile is not trimmed after 90 days. That is a legal question. |
| Locking checked work | Lock after confirmation | Unchanged: sent attempts and received forms were already locked. A correction to a received form is an admin's upload, verified by another admin. The app does not yet enforce the second admin (M7) or offer that upload on screen (M8). |
| Language | Consent and materials in English only; Tashi checks other text | English is the main language. The consent wording is always shown in English. Hindi and Bhoti stay as unreviewed machine drafts until Tashi checks them. |

The owner's 23 October approvals also cover free-text designation, trainer review of submissions, automatic completion, bulk onboarding and the certification warning. Section 3 describes them.

**What would change for people.**

- Administrators take every session's attendance; trainers and assistants only view it.
- No trainer reviews submissions until an admin ticks "Reviews submissions" on her role.
- Unsent lesson plans disappear from administrators', mentors' and observers' views.
- Deleting a teacher also deletes the lesson plans she never sent; the plans she sent stay.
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

**Owner decisions, open.** These came from the acceptance test and the security review. None blocks the demo; until each is answered, the app stays as it is.

- May the admin who filed a first paper consent form also verify it (M7)? Demo step 1.3 does this. Either the "another admin verifies" rule covers corrections only, or first forms too.
- Should a blank observation form entered on a teacher's behalf say so (OBS-D2)? Today the page says "on behalf of the teacher" only once the form is entered, and a mentor who enters the reflection cannot then sign that cycle off.
- Should a participant's second attempt start with her first attempt's answer filled in (ASC-D2)? Today it starts empty, so she types her answer and uploads her files again.
- Should marking a session that has not happened yet show a warning (SET-D6)? Today it is allowed, as there is no deadline, and such marks count only once the session is held.
- Should the demo schools get a school type (TR-D10)? Today none has one, so the certification warning fires for every demo teacher and the case without a warning cannot be shown.
- The audit log shows Programme and Super Admins that a teacher has an unsent lesson plan, with its subject, grade and term, although they cannot read the plan. Options: (a) leave those details out of the log while the plan is unsent; (b) hide those log rows while the plan is unsent; (c) accept it.

**Faults that wait until after the demo.** The other ten medium faults wait, with the low faults the acceptance-test report groups with them, in the order of its "Can wait" list. Each is open.

- When two admins edit the same row, the second save silently undoes the first (M6).
- An admin can verify a corrected consent form she uploaded herself (M7, an owner decision above).
- An admin cannot file a correction to a received or verified consent form on screen (M8).
- A quiz can be made live with no questions (M9).
- A copied sign-in cookie still works for up to 15 minutes after sign-out. Using it needs a stolen cookie (access D2, a low fault).
- The RTT group page, its downloads and the reports count no RTT sessions and no trainers (M10).
- Users shows a locked login as an ordinary active account (M11).
- The marks list counts an absent student as marked (M12).
- The RTT Phases table also lists ASCEND's phases and cannot add one for ASCEND (M14).
- On a phone, Take attendance and Revoke appear only inside Edit row, below the whole form (M5). Some wide tables on a phone also cut off columns, the Help button covers part of Sign off, the self-paced player runs under the tab bar, and a mentor who also trains has seven tabs, whose Menu tab is cut off on phones narrower than 390 dots (low faults on the same list).
- The audit log page cuts off details, shows people as codes and gives times in UTC (M13). System settings and the quiz history also give times in UTC (low faults on the same list).

**Known small faults, open.** None blocks the final check. Each is open.

- The acceptance test's other low and cosmetic faults: wording, refusal messages, layout and accessibility. They wait after the faults above, in the report's order.
- The audit log's view of unsent plans: see the owner decisions above.
- Names: invisible characters (a zero-width space, a soft hyphen) and letters composed another way in Unicode are not folded, so such a name can still make a second profile in onboarding. In the admin tables' CSV import, a place or link name with a Turkish dotted İ or a Greek final sigma is refused as "no record named that", never matched wrongly. Closing it needs a wider name fold.
- A WhatsApp clip that a kept login sent while she was still a teacher, attached to nothing, stays open to her by its address. No page lists it. Closing it needs a record of the role she sent it as.
- The admin tables' CSV import answers a hidden null character in a link-name or duplicate-check cell with a general error instead of naming the line. Nothing is saved. Closing it needs the per-line refusal that onboarding has.
- The database check does not confirm that the required triggers, such as the one that deletes a deleted teacher's unsent plans, exist and are switched on. Closing it needs a new check.
- One database update (`_post/027`) was changed in place before release. A test or demo database that ran an earlier version keeps the earlier functions until it is reset. Nothing has been run on the live database.
- The programme branch alone (`b515574`) keeps two faults that the redesigned version fixes (`e77bf2f`): the Forbidden page's Go home link is hard to read, and Create account keeps the starting password in the form. The redesigned version is the one demonstrated.
- Left by the fixes: on an ASCEND sheet, the rare refusal for someone not on the list still says "teachers" (only for a hand-made request or two admins saving at once). After a refused save, the coloured label beside each mark still shows the saved mark, while the selected button and the minutes show what was typed, and the row at fault is not highlighted (the message names her). In Hindi, a pairing with no meetings takes the singular word.
- Also left by the fixes: two style rules in `globals.css` stay as they are. `.gml-btn-ink` is no longer needed, and the heading-weight rule can still override a heading's own weight. No committed test checks the demo's learning material or a minutes box left with the cursor in it when Enter is pressed; the on-screen check after the fixes covered both.
- Cosmetic: every RTT reading on the subject page carries a "PDF" badge, the seeded web link included (visible in demo step 8.1), and the consent retention page's back link has no arrow.

**External approvals still open.**

- Deleting consent originals: GML's written retention policy and a privacy and legal review; then IT switches deletion on and removes the files from the disaster-recovery copy.
- The RTT catch-up on live data: the owner's explicit approval, IT's read-only preview first, and a rehearsal on a restored copy of live data.
- A shared test website and real-service tests: IT.
- Pushing, merging, running the automatic checks online and deploying: the owner.
- Reviewed Hindi and Bhoti: Tashi.
- Activation e-mails: IT turning on e-mail delivery. Until then an admin sets each first password.

**Before a shared demo or live use:** IT confirms that testing cannot affect the live website and sets up a shared test site; Goldenmile gives the approvals above and answers the owner decisions; the faults that wait are fixed or accepted; the update, including the RTT catch-up, is rehearsed on a copy of live data; native speakers review Hindi and Bhoti; key journeys are repeated on real phones.

**Readiness today:** the new rules are built, tested and walked through in a browser on a local test computer; the faults the acceptance test listed for before the demo are fixed and checked again; shared test website not ready; live use not ready.

## 6. Where each item is built and checked

Everything below is on the programme branch, up to commit `b515574`. The redesigned version receives it by merge (last `97bd41c`); the last row is on the redesigned version only (`e77bf2f`). Behaviour tests (`<name>.test.ts`, in `tests/behaviour`) run the real code on a real database. Source-rule tests (`test_NNN`, in `tests/governance`) read the source. Browser tests (`tests/e2e`, on the redesigned version only) use the demo in a real browser. Every test below passed in the final verification on `b515574` and `e77bf2f` (gate logs `v4-feat` and `v4-int`; the browser tests twice). They were not run again for this document. The acceptance test's report and the record of the final verification are kept on the test computer (`D:/GML/.tmp/uat/UAT-REPORT.md`, `D:/GML/.tmp/lead-scripts/uat-fixes-final-result.json`).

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
| Unsent plans deleted with their teacher; a moved session; only programme outlines in the admin tables | `b5f9524`; database `_post/028` | `admin-draft-plans-grid`, `teaching-draft-privacy`, `seed-after-purge`, `test_187` |
| A kept login without the videos she uploaded as a teacher | `d24eac2` | `role-deactivation-live-grants`, `test_186` |
| A completion lapses only by her own records | `6a7215b`; database `_post/027` | `completion-rules-sql`, `test_191` |
| Names compared with one rule for spaces | `35826ac` | `ascend-onboarding`, `admin-ascend-participants`, `admin-csv-import-twice`, `account-request-approve` |
| No switch to https on a plain-http site | `b5c1d0f`, `216ced0` | `csp`, `scorm-content`, `test_180`, script test `preflight-sh` |
| A refused form reloads the page (acceptance test LC-D2) | `e4b1fc0`, `29fad53` | `proxy-role-matrix`, `auth-initial-password` |
| Attendance kept as typed after a refusal; "Participants" (M2) | `1ed0f69` | `cohort-attendance`, `rtt-attendance-marking`, browser test `03-ascend` |
| Onboarding report counts every enrolment (M3) | `6734fcd` | `ascend-onboarding`, browser test `05-admin` |
| Mentor card: the latest meeting held; "1 meeting" (M4) | `b515574` | `mentorship-meeting-counts` |
| Learning material for Reading comprehension in the demo (M1) | `2919a09` | seeded from a fresh start before each browser test run, and checked on screen; no behaviour test |
| Readable Go home button; Create account empties its form | `e77bf2f` | browser tests `02-permissions`, `05-admin` |
