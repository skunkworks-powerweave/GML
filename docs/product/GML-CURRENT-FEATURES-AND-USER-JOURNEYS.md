# GOLDENMILE LMS

**Current Features & User Journey Specification**

**RTT + ASCEND**

*Describes the integrated test version (`integration/redesign-programmes`, commit `ae1000b`), reviewed on 22 October 2026. It runs only in a local demonstration. The live website still runs the earlier RTT-only version.*

## 1. Goldenmile LMS at a glance

Goldenmile LMS is Goldenmile's own website for its teacher and leadership training in Ladakh. Each person signs in with their own account and sees only what their work needs. It works on a computer or a phone, in English, Hindi and Bhoti.

In **RTT (Refresher Teacher Training)**, teachers work through their phase, subjects, lessons and quizzes, keep their teaching records, and are supported by mentors and classroom observers. In **ASCEND**, education leaders such as headmasters and zonal officers join a group, hand in a consent form, attend sessions and submit reviewed assignments.

One place holds the people, schools, sessions, attendance, work, progress and reports for both programmes, so the GML team can see who took part and who has completed.

## 2. User roles and responsibilities

Each login has one **account type**: Super Admin, Programme Admin, Teacher, Mentor, Observer, or Member (a basic account for trainers, volunteers and ASCEND participants). Admins can also give a person **programme responsibilities**, such as trainer for one group. A responsibility adds to what the person can do; it does not change the account type.

| User | What they can do |
|---|---|
| Super Admin | Everything a Programme Admin can do, plus create admins, change section passwords and settings, and permanently erase a consent form. |
| Programme Admin | Manage people (except admins), schools, programmes, groups, enrolments, sessions, trainers and certifications; verify consent; review work; record completion; see all reports. |
| Teacher | Use RTT learning; keep classes, students, lesson plans and classroom sessions; see own progress and observation cycles. |
| Mentor | Follow mentees: log meetings, fill in quarterly forms, track commitments, sign off observation cycles. |
| Classroom Observer | Fill in the observer form and scores for assigned observation cycles. |
| Trainer | See only their assigned sessions and take attendance. |
| Assistant Trainer | See their assigned sessions, but not the participant list or attendance sheet. |
| Indigenous Trainer | A certified teacher who also trains: keeps every teacher page and gains Training. |
| Volunteer | A trainer, assistant or training observer marked as a volunteer, with exactly that duty's access. A training observer writes feedback on a trainer's session. |
| ASCEND Participant | See own programme, sessions and attendance; upload consent; submit and resubmit assignments; see progress and completion. |
| Several responsibilities | One login shows all of them together, for example teacher pages plus "My programmes", or Mentorship plus Training. |

## 3. Current features

### A. RTT: teacher learning and support

- **Profiles and school history.** Profiles show current school, grades, past postings and participation. Admins record transfers and correct years without losing old postings. *Example:* both GMS Drass and GHS Kargil appear on Fatima Bano's profile.
- **Learning material and submissions.** Teachers see the subjects for their district or zone: lessons, readings, self-paced modules, quizzes and live webinars. They mark work done and upload "teach-back" videos for expert review. *Example:* Tsering joins a mathematics webinar from its Join link.
- **Teaching records.** Teachers keep classes, students, lesson plans and classroom sessions, take class attendance, record marks, and send plans for admin approval.
- **Mentoring.** A mentor and mentee share meetings, quarterly forms, commitments and videos. Cancelled meetings are kept. Protected by the Mentorship section password.
- **Classroom observation.** A cycle runs: teacher's pre-observation form, observer's rubric, teacher's reflection, then sign-off by the mentor or an admin. Protected by the Observation section password.
- **Attendance and progress.** Trainers or admins take session attendance. *Example:* "My RTT progress" shows Tsering's lessons done, quizzes passed and sessions attended.

### B. Training and programme management

- **Programmes and groups.** RTT and ASCEND are separate programmes with groups and phases. *Example:* "ASCEND 0.1".
- **Enrolment.** Admins enrol teachers in RTT and ASCEND participants in ASCEND; the wrong kind is refused. People without e-mail can be enrolled without a login.
- **Trainers, assistants and volunteers.** Admins give a programme role, then assign sessions. When a role ends, access stops on the person's next page.
- **Trainer certification.** An indigenous trainer can be assigned only after certification is recorded. *Example:* Rinchen's certificate GML-IT-2026-001.
- **Sessions and attendance.** Webinars carry a link, in-person days a venue. Trainers mark present, late, absent or excused, with webinar minutes. Training-observer feedback is locked once submitted.

### C. ASCEND: leadership development

- **Leadership profiles.** School or institution (or none), zone, district, state, designation, year joined the role, expected retirement and training language. *Limitation:* the designation list is not yet agreed.
- **Participation.** "My programmes" shows the group, phases, sessions with link or venue, and attendance.
- **Consent forms.** Participants upload a PDF or photo (up to 9 MB), stored privately; admins can upload a paper form. Admins verify or reject. A received form cannot be replaced.
- **Assignments and feedback.** Participants save drafts with files, answers and links, then send. An admin approves or asks for changes with a comment; the participant sends a new attempt. Earlier attempts stay on record.
- **Completion.** The group page shows each person's sessions, tasks, consent and phases. Admins record completion; gaps show as warnings and do not block it.

### D. Administration and reporting

- **Accounts.** Admins create logins with a starting password that must be changed at first sign-in. People can also request an account.
- **Programme oversight.** Home lists what is waiting for each person. Admins also see a Programmes panel for one programme or all.
- **Reports and downloads.** Reports by programme, group, phase, district and zone, with spreadsheet (CSV) downloads. *Example:* a list of who trained and assisted at each session.
- **History and protection.** Important changes are logged with who and when. Sent work cannot be edited, nobody can approve their own work, and records cannot be moved to another person.

## 4. User journeys

**Journey 1: Tsering using RTT**

1. Tsering signs in; Home shows what is next.
2. She opens RTT Training: her phase and subjects.
3. She works through lessons and readings, marks them done, and takes a quiz.
4. She joins a webinar; the trainer marks her present.

*Result:* My RTT progress shows her lessons, quizzes and attendance.

**Journey 2: A teacher transferring from Kargil to Leh**

1. An admin records the transfer: new school, year left, year started.
2. Both postings stay on her profile with their years.
3. Her quiz results, attendance, observations and mentoring records stay with her.
4. Her subjects now follow the Leh school. Kargil-only subjects disappear, even unfinished ones.

*Result:* full school history; learning access based only on the current school.

**Journey 3: Stanzin conducting a session**

1. Stanzin opens Training: only the three assigned ASCEND sessions appear.
2. Stanzin opens Webinar 1 and chooses Take attendance.
3. The list shows the group's participants; a trainer never appears on their own list.
4. Stanzin marks each person and adds minutes, then saves.

*Result:* each mark records who made it and when. Minutes on an absent row are refused.

**Journey 4: Tashi completing ASCEND**

1. An admin enrols Tashi in ASCEND 0.1; her Home lists her consent form and tasks.
2. She uploads her consent form; an admin verifies it.
3. She attends Webinar 1 and is marked present for 55 minutes.
4. She sends her School improvement plan; the admin asks for changes; her second attempt is approved.
5. An admin reviews her record and records completion.

*Result:* My programmes shows Completed, and reports count her.

**Journey 5: A mentor and an observer supporting a teacher**

1. Dr. Anjali, the mentor, opens Mentorship with its section password.
2. Dr. Anjali logs a meeting, later marks it held or missed, and updates commitments.
3. Lobzang, the classroom observer, opens an assigned cycle after Tsering's pre-observation form and fills in the rubric.
4. Tsering adds her reflection; Dr. Anjali signs the cycle off.

*Result:* Tsering's mentoring and observation records stay together.

**Journey 6: A Programme Admin managing ASCEND**

1. The admin adds a participant; zone, district and state fill in from the school.
2. The admin enrols the participant in ASCEND 0.1.
3. The admin assigns trainers to sessions (an indigenous trainer needs certification first).
4. The admin checks the group page, then downloads the programme report.

*Result:* the report, group page and Home show the same figures.

**Journey 7: Rinchen, teacher and indigenous trainer**

1. Rinchen signs in once, with the teacher account.
2. Teacher pages and Training both appear.
3. Rinchen takes webinar attendance; Karma, a volunteer, submits feedback on the session.
4. **Limitation:** if Rinchen's teacher record becomes inactive, the whole login locks, Training included. A fix is prepared but not approved or switched on.

*Result:* one login for both roles while the teacher record is active.

## 5. What is built, and what is still pending

**Built and checked.** Sections 3 and 4 were walked through in a real browser, on computer and phone-sized screens, for every role, with real sign-in and file storage on a test computer and made-up people. Saved work stayed after reloading and signing in again.

**Not tested:** video processing, WhatsApp, e-mail, backups, a shared test website and real phones.

**Today versus the GML team's requests.** The 21 October team feedback answers several open questions. These answers are requests: not yet confirmed as final rules, and not built.

| Topic | Today | Team request (21 October) |
|---|---|---|
| Existing RTT teachers | Enrolled by hand | Enrol all; earlier records still need approval |
| Learning after a transfer | Old-school subjects disappear | Keep them available |
| Inactive teacher who still trains | Whole login locked | Separate teacher and trainer accounts (a second account cannot be an indigenous trainer) |
| Correcting attendance | Trainers and admins, no deadline; future sessions can be marked | GML team and admins |
| Lesson-plan drafts | Screen says private, but admins, mentors and observers can read them | GML team and admins |
| Trainers opening RTT material | Not possible for trainer-only accounts | GML team and admins |
| Keeping consent forms | No time limit; super admin erases one at a time | Three months, then the spreadsheet only |
| Locking checked work | Sent attempts and received forms are already locked | Lock after confirmation |
| Language | English, Hindi, Bhoti; Hindi and Bhoti unreviewed | Consent and materials in English only; Tashi checks other text |

Other proposed rules still await sign-off; they are listed in the Final Demo Readiness Report.

**Needs changes once decided:** automatic RTT enrolment, attendance deadline, designation list, certification warning, draft privacy, trainer access to RTT material, consent retention.

**Before a shared demo or live use:** IT confirms that testing cannot affect the live website and sets up a shared test site; Goldenmile approves the rules and the changes are built and checked; native speakers review Hindi and Bhoti; key journeys are repeated on real phones; the update is rehearsed on a copy of live data.

**Readiness today:** local demonstration ready; shared test website not ready; live use not ready.
