# Hindi and Bhoti review: redesign register and existing-strings backlog

Two separate pieces of review work. They have different owners and timelines, and they gate different things.

| | Redesign register | Existing-strings backlog |
|---|---|---|
| What | Every key the Goldenmile redesign adds or changes | Every Hindi and Bhoti string that existed before the redesign |
| Where | [`redesign-l10n-register.csv`](redesign-l10n-register.csv), one row per key | This file (the counts below) and the locale files themselves |
| Gates | **The multilingual production release of the redesign** | Nothing. It is reviewed on its own schedule |
| Checked by | `tests/governance/test_redesign_l10n_register.test.mjs`. The register and the bundles must agree. It does **not** require the rows to be reviewed | — |

All current Hindi and Bhoti text was machine-drafted and is unreviewed ([`../i18n-glossary.md`](../i18n-glossary.md)). Nothing in either list may be described as approved until a qualified reviewer has signed it off.

## The redesign register

**Columns**

| Column | Meaning |
|---|---|
| `key` | The message key, for example `nav.more` |
| `file` | The locale file the key lives in |
| `english` | The approved English (the design's label) |
| `hi_draft`, `bo_draft` | The text the bundles ship. The governance test keeps it identical to the locale files |
| `hi_origin`, `bo_origin` | Where the draft came from. See the table below |
| `screen` | Where the string appears |
| `glossary_terms` | Glossary terms the string contains |
| `hi_status`, `bo_status` | `draft-unreviewed`, `changes-requested` or `reviewed` |
| `reviewer`, `review_date` | Required once a row is marked `reviewed` |
| `notes` | Anything the reviewer should know |

**Origins**

| Origin | Meaning |
|---|---|
| `existing-key` | The same words already ship under another key. Copied, not re-translated |
| `prototype-draft` | Taken from the Claude Design prototype's machine drafts, after a glossary check |
| `claude-draft` | No usable draft existed, or the prototype's draft broke the glossary. Written for this change. Unreviewed |
| `glossary-latin` | A code that stays in Latin script in every language (RTT, CSV, PDF, Q1–Q4) |

**Review process.** The reviewer works through the CSV against the glossary:
1. Correct the draft in the three locale files and in the register, in the same change.
2. Set the row's status to `reviewed`, with the reviewer's name and the date (YYYY-MM-DD).
3. If a term conflicts with the glossary, the glossary owner decides. The existing term wins unless the glossary is changed.

### Release gate

The redesign may go to production in Hindi or Bhoti only when every register row has both `hi_status=reviewed` and `bo_status=reviewed`. To list the rows still open:

```bash
node -e "const t=require('fs').readFileSync('docs/i18n-review/redesign-l10n-register.csv','utf8').trim().split('\n').slice(1);console.log(t.filter(l=>!/,reviewed,reviewed,/.test(l)).length+' of '+t.length+' rows not reviewed in both languages')"
```

Attach that output to the release pull request.

The reviews needed are:
- **Hindi:** a qualified reviewer for the school-education register.
- **Bhoti:** a qualified reviewer for Ladakhi usage (Leh, Kargil).
- **QA:** checks the reviewed strings at 360 px and 1440 px, including Tibetan line height.

## Existing-strings backlog

These are the strings in the bundles before the redesign (BASE `fcf6535`). They are reviewed namespace by namespace. Counts are message leaves per language.

| Namespace | Strings |
|---|---|
| `brand`, `nav`, `navSection`, `crumb`, `role`, `action`, `status`, `gate`, `dashboard`, `language`, `login`, `password` (top-level `<locale>.json`) | 256 |
| `admin` | 330 |
| `adminData` | 744 |
| `approvals` | 82 |
| `grading` | 235 |
| `help` | 198 |
| `home` | 276 |
| `mentorship` | 247 |
| `observation` | 185 |
| `repo` | 351 |
| `rtt` | 419 |
| `teaching` | 346 |
| `video` | 255 |
| **Total** | **3,924** |

Suggested order: the chrome and login first (what every user reads), then `teaching` and `rtt` (teachers), then the admin namespaces.

## Strings added since BASE (spec 172 and the integration)

Spec 172 (programmes, training, ASCEND) and the redesign integration add or change these Hindi leaves (the Bhoti counts match, by the parity tests). The nav labels and the Home to-dos and Programmes panel are also rows of the register above; everything else is reviewed from this list. All are `claude-draft` until a reviewer signs them off, and the multilingual release gate applies to them as to the rest.

| Namespace | Added | Changed |
|---|---|---|
| chrome (`<locale>.json`: nav, crumb, brand ...) | 33 | 0 |
| `admin` | 258 | 0 |
| `adminData` | 370 | 0 |
| `approvals` | 2 | 0 |
| `help` | 76 | 10 |
| `home` | 27 | 0 |
| `mentorship` | 11 | 2 |
| `programmes` | 161 | 0 |
| `repo` | 27 | 1 |
| `rtt` | 14 | 0 |
| `teaching` | 4 | 0 |
| `training` | 33 | 0 |
| `video` | 1 | 0 |
| **Total** | **1,017** | **13** |

Suggested order: the participant's and trainer's pages (`programmes`, `training`, `home`) first, the consent wording before anything else in `programmes`, then `admin` and `adminData`.

## Strings added by the approved-rules plan (spec 172, waves 1 to 5)

The plan that builds the owner's 23 October approvals (AP-A to AP-M; `specs/172-programme-foundation/approved-rules/PLAN.md`) adds the Hindi and Bhoti leaves below, on top of the table above. The English is final. Every Hindi and Bhoti value is a machine draft with the same ICU arguments as the English, listed here as **draft-unreviewed for Tashi** (GML's reviewer, AP-K): origin `claude-draft`, `hi_status` and `bo_status` `draft-unreviewed`. Nothing here is reviewed, and the multilingual release gate applies to it as to the rest.

How the lists were made: every key of the en, hi and bo bundles was flattened at `c95b60a` (the last commit before the plan) and at `6ae7e9e` (waves 1 to 5) and compared. The three languages have identical key sets in every column. The integration branch carries the same additions between `acf44b8` (before spec 172's plan) and `269d759` (waves 1 to 4); wave 5 added no keys. None of these keys is a row of the redesign register.

| Namespace | Added | Changed | Removed |
|---|---|---|---|
| chrome (`<locale>.json`: crumb) | 3 | 0 | 0 |
| `admin` | 119 | 2 | 0 |
| `adminData` | 53 | 0 | 9 |
| `approvals` | 2 | 0 | 0 |
| `programmes` | 14 | 2 | 0 |
| `repo` | 1 | 0 | 0 |
| `rtt` | 2 | 0 | 0 |
| `teaching` | 2 | 1 | 0 |
| `training` | 10 | 0 | 1 |
| **Total, per language** | **206** | **5** | **10** |

So 206 new Hindi strings and 206 new Bhoti strings (412 in all) wait for review, and 5 reworded ones in each language (10 in all) need a second look. The 10 removed keys need no review.

A recount from BASE (`fcf6535`) to `269d759` gives 1,222 added and 14 changed leaves per language on the integration branch. The table above was counted before this plan and sums to 1,017 added and 13 changed. Use the recount for planning the whole backlog.

Suggested order: `programmes` first (what a participant reads: the completion block, the designation form and the deleted-original note), then `training`, `teaching` and `rtt` (trainers and teachers), then `admin` and `adminData`.

### Added keys

#### `<locale>.json` (chrome: nav, crumb, brand ...): 3 added

| Key | English |
|---|---|
| `crumb.material` | Session material |
| `crumb.retention` | Retention |
| `crumb.onboarding` | Onboard participants |

#### `admin.json`: 119 added

| Key | English |
|---|---|
| `client.onboarding.cohort` | Cohort |
| `client.onboarding.chooseCohort` | Choose a cohort |
| `client.onboarding.file` | CSV file |
| `client.onboarding.limit` | At most {max} rows in one file |
| `client.onboarding.submit` | Onboard these people |
| `client.onboarding.sending` | Working… |
| `client.onboarding.sampleDownload` | Download sample |
| `client.onboarding.summary` | {created} created, {linked} linked, {enrolled} enrolled, {unchanged} unchanged, {errors} with errors |
| `client.onboarding.outcome.created_login` | Login created |
| `client.onboarding.outcome.created_profile` | Profile created, no login |
| `client.onboarding.outcome.linked` | Existing login linked |
| `client.onboarding.outcome.enrolled` | Enrolled |
| `client.onboarding.outcome.unchanged` | Unchanged |
| `client.onboarding.outcome.error` | Error |
| `client.onboarding.report.download` | Download this report (CSV) |
| `client.onboarding.report.line` | Line |
| `client.onboarding.report.name` | Name |
| `client.onboarding.report.email` | Email |
| `client.onboarding.report.outcome` | Outcome |
| `client.onboarding.report.message` | Message |
| `client.onboarding.failed` | The file could not be sent. Check the connection and try again. |
| `teacherPostings.kept.title` | Learning kept from earlier postings |
| `teacherPostings.kept.intro` | Subjects she started before moving stay open so she can finish them. New subjects follow her current school. |
| `teacherPostings.kept.item` | {subject} · started {date} |
| `consent.retention.link` | Retention |
| `consent.retention.metaTitle` | Consent form retention |
| `consent.retention.title` | Consent form retention |
| `consent.retention.intro` | An original consent form is due for deletion 90 days after the last enrolment it covers has ended. The record, its status and who verified it are kept. This page lists what is due; it deletes nothing by itself. |
| `consent.retention.gateOff` | Deleting originals is switched off. IT turns it on only after GML's written legal approval (see the runbook). Until then this page is a report only. |
| `consent.retention.gateOn` | Deleting originals is switched on. Only a super admin can delete, and only the originals listed as due below. |
| `consent.retention.summary` | {due, plural, =0 {No originals are due for deletion.} one {# original is due for deletion.} other {# originals are due for deletion.}} |
| `consent.retention.counts.due` | {count, plural, one {# original due} other {# originals due}} |
| `consent.retention.counts.notYet` | {count, plural, one {# original not due yet} other {# originals not due yet}} |
| `consent.retention.counts.participating` | {count, plural, one {# original kept: still taking part} other {# originals kept: still taking part}} |
| `consent.retention.counts.neverEnrolled` | {count, plural, one {# original kept: not enrolled in its programme} other {# originals kept: not enrolled in their programme}} |
| `consent.retention.columns.participant` | Participant |
| `consent.retention.columns.programme` | Programme |
| `consent.retention.columns.status` | Status |
| `consent.retention.columns.ended` | Participation ended |
| `consent.retention.columns.deleteAfter` | Delete after |
| `consent.retention.columns.state` | State |
| `consent.retention.state.due` | Due |
| `consent.retention.state.notYet` | Due on {date} |
| `consent.retention.state.participating` | Still taking part |
| `consent.retention.state.neverEnrolled` | Not enrolled in this programme: kept until someone decides |
| `consent.retention.confirm` | Delete these originals for good |
| `consent.retention.delete` | {count, plural, one {Delete # original} other {Delete # originals}} |
| `consent.retention.done.deleted` | Originals deleted. Remove them from the disaster-recovery copy too (see the runbook). |
| `consent.retention.error.gate_closed` | Deleting originals is switched off, so nothing was deleted. |
| `consent.retention.error.confirm` | Tick the box to confirm deleting the originals. |
| `consent.retention.error.forbidden` | Only a super admin can delete originals. |
| `consent.retention.error.none` | None of those originals is due for deletion now. Nothing was deleted. |
| `consent.originalDeleted` | Original deleted on {date} |
| `cohort.rule.heading` | Completion requirements: {rule} |
| `cohort.rule.off` | Automatic completion is off for this rule; this shows what it would decide. |
| `cohort.rule.attendance` | Required sessions attended: {attended} of {required} ({pct}%), at least {min}% needed |
| `cohort.rule.pending` | {count, plural, one {# required session is} other {# required sessions are}} still to be held |
| `cohort.rule.phases` | Required phases done: {done} of {required} |
| `cohort.rule.tasks` | Required tasks done: {done} of {required} |
| `cohort.rule.outstanding` | Still needed: {items} |
| `cohort.rule.met` | All requirements met |
| `cohort.rule.wouldComplete` | Meets the requirements: completed automatically once the rule is turned on |
| `cohort.rule.ownAdmin` | An administrator's own enrolment is completed by another administrator |
| `cohort.rule.revokedBefore` | A completion under this rule was revoked: record any new one by hand |
| `cohort.completion.auto` | Completed automatically on {date} |
| `cohort.completion.admin` | Recorded as completed on {date}: {reason} |
| `cohort.completion.cycle` | {rule}: completed on {date} |
| `cohort.completion.lapsed` | The requirements are no longer met (since {date}). Revoke the completion, or record it by hand with a reason. |
| `cohort.completion.revoke` | Revoke completion |
| `cohort.completion.revokeReason` | Why it is revoked |
| `cohort.completion.recordCycle` | Record cycle completion |
| `cohort.recheck` | Check completion now |
| `cohort.done.revoked` | Completion revoked. |
| `cohort.done.rechecked` | Completion checked. |
| `cohort.error.revoke_reason_required` | Say why the completion is revoked. |
| `cohort.error.not_live` | That completion was already revoked. |
| `cohort.error.other_open` | She has another open enrolment in this programme: close it before reopening this one. |
| `cohort.error.rule_not_applicable` | That rule does not apply to this enrolment. |
| `programmes.onboardLink` | Onboard participants |
| `ascendParticipant.login.neverSignedIn` | Has never signed in |
| `ascendParticipant.login.setPassword` | Set a first password on Users |
| `onboarding.metaTitle` | Onboard participants |
| `onboarding.title` | Onboard participants |
| `onboarding.intro` | Upload a CSV of the people to add to one cohort. Each row finds or creates her profile and enrols her; a row with an email also creates or links her login. Uploading the same file again changes nothing. |
| `onboarding.noOverwrite` | An existing profile is never changed here: where a row differs from her profile, the row's values are ignored. Correct her details in the participants table. |
| `onboarding.format` | File format: a header line, then one row per person. The columns are the participants table's own field names plus email, in any order. An unknown column refuses the whole file. |
| `onboarding.required` | Required in every row: fullName, institutionKind, and at least one of email or phone. |
| `onboarding.formTable.column` | Column |
| `onboarding.formTable.required` | Required |
| `onboarding.formTable.example` | Example |
| `onboarding.formTable.yes` | Yes |
| `onboarding.formTable.no` | No |
| `onboarding.formTable.emailOrPhone` | Email or phone |
| `onboarding.formTable.placeExample` | A name or code as the participants table shows it |
| `onboarding.sample` | A sample file |
| `onboarding.activation` | New logins have no password anyone knows. When you hand one over, set a first password on Users; the person must change it at first sign-in. |
| `onboarding.error.emailOrPhone` | Give an email address or a phone number. |
| `onboarding.error.emailInvalid` | That email address is not valid. |
| `onboarding.error.repeatsLine` | Repeats line {line} |
| `onboarding.error.loginOtherKind` | That email belongs to a login that is not a member or teacher account. Nothing was changed. |
| `onboarding.error.loginInactive` | That email belongs to a login that is inactive or deleted. |
| `onboarding.error.profileInactive` | Her profile is inactive. It is never reactivated here: reactivate it in the participants table first. |
| `onboarding.error.profileHasOtherLogin` | Her profile is already linked to a different login. |
| `onboarding.error.emailBelongsToOther` | That login is linked to a different profile than the name and phone in this row. |
| `onboarding.error.ambiguousName` | A profile with this name already exists and this row has no phone: add her phone to tell them apart, or link her by hand. |
| `onboarding.error.otherOpenEnrolment` | Already enrolled in {cohort} |
| `onboarding.error.alreadyInCohort` | Already in this cohort ({status}) |
| `onboarding.error.authOrphan` | An account exists outside the user list; ask IT. |
| `onboarding.error.authFailed` | The login could not be created. Nothing was saved for this row. |
| `onboarding.error.passwordColumn` | The file has a column that looks like a password. A file must never carry passwords: remove that column. |
| `onboarding.error.tooManyRows` | The file has more than {max} rows. Split it into smaller files. |
| `onboarding.error.noRows` | The file has no rows. |
| `onboarding.error.unknownColumn` | Unknown column {column} |
| `onboarding.error.cohortNotTracking` | Choose a planned or running cohort of a programme that tracks participants. |
| `onboarding.error.forbidden` | Only programme admins and super admins can onboard participants. |
| `onboarding.error.twoProfiles` | Two profiles have this name and phone. Link her login by hand on her profile page. |
| `onboarding.error.rowFailed` | This row could not be saved. {outcome} |
| `onboarding.error.unnamedColumn` | Column {position} has no name: remove it from the file. |
| `onboarding.error.profileLeftBehind` | The account for {email} could not be removed and stays on Users, inactive. Ask IT to remove it before uploading this row again. |

#### `adminData.json`: 53 added

| Key | English |
|---|---|
| `entities.programme-enrolments.enum.source.auto` | added automatically with the teacher |
| `entities.completion-rules.label` | Completion rules |
| `entities.completion-rules.columns.programmeId` | Programme |
| `entities.completion-rules.columns.cohortId` | Cohort |
| `entities.completion-rules.columns.label` | Name |
| `entities.completion-rules.columns.closesEnrolment` | Closes the enrolment |
| `entities.completion-rules.columns.minAttendancePct` | Minimum attendance % |
| `entities.completion-rules.columns.active` | On |
| `entities.completion-rules.help.closesEnrolment` | Yes: meeting the rule completes the enrolment. No: it records a cycle completion and the enrolment stays open (RTT). |
| `entities.completion-rules.help.minAttendancePct` | 0 = attendance is not a requirement. 80 by default. |
| `entities.completion-rules.help.active` | Off until you turn it on. Each cohort page first shows who it would complete. |
| `entities.completion-rule-items.label` | Completion requirements |
| `entities.completion-rule-items.columns.ruleId` | Rule |
| `entities.completion-rule-items.columns.programmeId` | Programme |
| `entities.completion-rule-items.columns.phaseId` | Phase |
| `entities.completion-rule-items.columns.assignmentId` | Task |
| `entities.completion-rule-items.columns.rttSessionId` | Session |
| `entities.completion-rule-items.help.ruleId` | The completion rule this requirement belongs to. The rule must be off to add, change or remove requirements. |
| `entities.completion-rule-items.help.programmeId` | Leave blank: it is always the rule's programme. |
| `entities.completion-rule-items.help.phaseId` | A phase of the rule's programme. Fill in exactly one of Phase, Task or Session. |
| `entities.completion-rule-items.help.assignmentId` | A task of the rule's programme, for the rule's cohort or for every cohort. |
| `entities.completion-rule-items.help.rttSessionId` | A session the participant must attend. The rule's attendance percentage must be above 0. |
| `entities.programme-staff.columns.reviewsSubmissions` | Reviews submissions |
| `entities.programme-staff.help.reviewsSubmissions` | This trainer reviews the assignment attempts of the role's programme, or of its cohort when one is set. |
| `entities.ascend-participants.columns.designation` | Designation |
| `entities.ascend-participants.help.designation` | Her position in her own words (Headmaster, ZEO, ZRP, Principal, DIET Coordinator ...). It never gives or limits access. |
| `validation.enrolmentTeacherInactive` | This teacher's record is inactive, so she cannot have an open RTT enrolment. Reactivate the teacher first; her enrolment then reopens by itself. |
| `validation.enrolmentRttStays` | An RTT enrolment stays in RTT and with its teacher, so that an active teacher always has one. Withdraw it instead, and add a new enrolment for the other programme or person. |
| `validation.enrolmentOwnStatus` | This is your own enrolment: another administrator changes its status. |
| `validation.enrolmentOutcomeReason` | Write the reason for this outcome (or for correcting it) in Reason. |
| `validation.staffReviewsRole` | Only a trainer or an indigenous trainer can review submissions. |
| `validation.completionRuleNoItems` | Add at least one requirement before turning the rule on. |
| `validation.completionRuleSessionsNeedAttendance` | The rule lists sessions but its minimum attendance is 0. Set a percentage above 0, or remove the sessions. |
| `validation.completionRuleNoSessions` | This rule asks for attendance but lists no session. List a session, or set the minimum attendance to 0. |
| `validation.completionRuleOverlap` | Another active rule already completes these enrolments: {rule} |
| `validation.completionRuleLocked` | Turn the rule off to change its requirements |
| `validation.completionItemRuleActive` | The rule is on. Turn it off before changing its requirements. |
| `validation.completionItemOneKind` | Choose exactly one of Phase, Task or Session. |
| `validation.completionItemCohort` | This task or session is for a different cohort than the rule's cohort. |
| `validation.completionItemRttPhase` | RTT does not record phases per enrolment |
| `notice.certificationEligibility` | {teacher} is not recorded as a government-school teacher in Ladakh (school type, place or status). The certification is saved; check eligibility. |
| `dbError.staffReviewsRole` | only a trainer or an indigenous trainer can review submissions |
| `dbError.participantDesignation` | the designation must be 1 to 120 characters, with no spaces at the start or end |
| `dbError.completionRttCycle` | an RTT cycle rule cannot close enrolments: RTT is continuing, so a cycle only records that it was completed |
| `dbError.completionRuleLabel` | this programme already has a completion rule with this name |
| `dbError.completionRulePct` | the minimum attendance must be between 0 and 100 |
| `dbError.completionItemOneKind` | a requirement is exactly one of a phase, a task or a session |
| `dbError.completionItemTwice` | this rule already lists that requirement |
| `dbError.completionItemLink` | A requirement must be a phase, task or session of the rule's programme, and one listed in a completion rule cannot be deleted. Remove it from the rule first. |
| `dbError.enrolmentHasCompletion` | this enrolment has a completion record, so it cannot be deleted |
| `dbError.workbookEnrolmentKept` | This enrolment has workbook records, so it is kept. To end it, set its status to withdrawn. |
| `dbError.workbookTask` | This task belongs to a workbook activity. Change it in the workbook. |
| `guard.enrolmentRttActiveTeacher` | An active teacher always has an RTT enrolment, so this one cannot be deleted. Withdraw it instead, or deactivate the teacher. |
| `guard.enrolmentRttClosedKept` | An active teacher always keeps an RTT enrolment, so a closed one of hers is deleted only while she has an open one. Set another of her RTT enrolments to active first, or deactivate the teacher. |
| `guard.staffRoleUndeletable` | A programme role is a record of who served and is not deleted. To end it, use Revoke beside it, with a reason. |

#### `approvals.json`: 2 added

| Key | English |
|---|---|
| `queue.unnamed` | someone whose name is not recorded |
| `detail.attempt` | The attempt |

#### `programmes.json`: 14 added

| Key | English |
|---|---|
| `completion.heading` | Completion |
| `completion.attendance` | Required sessions attended: {attended} of {required} ({pct}%), at least {min}% needed |
| `completion.pending` | {count, plural, one {# required session is} other {# required sessions are}} still to be held |
| `completion.phases` | Required phases done: {done} of {required} |
| `completion.tasks` | Required tasks done: {done} of {required} |
| `completion.outstanding` | Still needed: {items} |
| `completion.met` | All requirements met |
| `completion.completedOn` | Completed on {date} |
| `completion.cycle` | {rule}: completed on {date} |
| `consent.originalDeleted` | The original form was deleted on {date} under the retention policy; its verification is kept. |
| `profile.designationForm.label` | Your designation |
| `profile.designationForm.save` | Save |
| `profile.designationForm.saved` | Your designation is saved. |
| `profile.designationForm.invalid` | Write up to 120 characters, or leave it empty. |

#### `repo.json`: 1 added

| Key | English |
|---|---|
| `teacher.cycleCompleted` | {rule}: completed on {date} |

#### `rtt.json`: 2 added

| Key | English |
|---|---|
| `hub.keptSubject` | Started at an earlier school |
| `marking.readOnly` | Attendance is recorded and corrected by GML administrators. This is a read-only view. |

#### `teaching.json`: 2 added

| Key | English |
|---|---|
| `sessions.lessonPrivate` | A lesson from the teacher's own plan, not yet sent for approval. |
| `approval.hint.draftShared` | A draft: only you can change it until you send it. Programme administrators, mentors and observers can already read it. |

#### `training.json`: 10 added

| Key | English |
|---|---|
| `viewAttendance` | View attendance |
| `materialLink` | Session material |
| `reviewsLink` | {count, plural, =0 {No submissions wait for your review} one {# submission waits for your review} other {# submissions wait for your review}} |
| `material.metaTitle` | Session material |
| `material.back` | ← Training |
| `material.intro` | The learning material of the session you teach. Read only. |
| `material.modules` | Modules |
| `material.readings` | Readings |
| `material.empty` | No material has been added for this subject yet. |
| `material.externalLink` | Open the link |

### Reworded keys

The English changed, and the Hindi and Bhoti values were drafted again with it. They are draft-unreviewed again.

| Namespace | Key | English now |
|---|---|---|
| `admin` | `cohort.reason` | Reason (required for either outcome) |
| `admin` | `cohort.error.reason_required` | Write the reason for this outcome. |
| `programmes` | `tasks.review.yes` | An administrator or your cohort's trainer reviews it |
| `programmes` | `profile.intro` | This is what is on record about you. You can change your designation here; to correct anything else, ask your programme coordinator. |
| `teaching` | `hub.intro` | {name}: your classes, students, lesson plans and sessions. A lesson plan is yours alone until you first send it for approval. |

### Removed keys

Nothing to review. The designations table left the admin tables (designation is free text), and trainers no longer take attendance. On the integration branch the Home to-do `dashboard.todos.markAttendance` went with it.

- `adminData`: `entities.designations.label`
- `adminData`: `entities.designations.columns.label`
- `adminData`: `entities.designations.columns.sequence`
- `adminData`: `entities.designations.columns.active`
- `adminData`: `entities.designations.columns.createdAt`
- `adminData`: `entities.designations.help.sequence`
- `adminData`: `entities.designations.help.active`
- `adminData`: `entities.ascend-participants.columns.designationId`
- `adminData`: `entities.ascend-participants.help.designationId`
- `training`: `takeAttendance`

## Strings added or changed by the lead's fixes and the security fixes (27 and 28 October 2026)

The section above was counted at `6ae7e9e`. After it, the lead's change after wave 6 (`226ae22`) and two of the fixes for the gate-9 security review (`task/sx-scope`: `f6c6bd5`, `778cba3`; `task/sx-onb`: `baa96be`) add 3 keys and reword 3, in en, hi and bo. This branch received them in `a9835a6` and `a4ab8a2`. The English is final. Every Hindi and Bhoti value is a machine draft with the same ICU arguments as the English, **draft-unreviewed for Tashi** (AP-K): origin `claude-draft`, `hi_status` and `bo_status` `draft-unreviewed`. None of these keys is a row of the redesign register.

How the lists were made: every key of the en, hi and bo bundles was flattened at `62b8018` (this file's first list) and at `70b137b` (before the UAT fixes) and compared. The three languages have identical key sets.

### Added keys

| Namespace | Key | English |
|---|---|---|
| `admin` | `onboarding.error.nulCharacter` | The {column} cell holds a hidden null character (U+0000), which cannot be saved. Retype that cell. |
| `adminData` | `deleteEffects.triggers.unsentPlans` | the lesson plans she never sent, with their lessons |
| `adminData` | `validation.outlineProgrammeOnly` | Only the programme's own outlines are added and edited here. A teacher's lesson plan is written on her Teaching pages and decided in the approvals queue. |

### Reworded keys

The Hindi and Bhoti values were drafted again with the English. They are draft-unreviewed again.

| Namespace | Key | English now |
|---|---|---|
| `adminData` | `deleteEffects.unlinks.course_outlines.owner_teacher_id` | her lesson plans sent for approval (left with no owner) |
| `adminData` | `entities.course-outlines.help.ownerTeacherId` | Empty: the programme's outline, the only kind added or edited here. A teacher's own lesson plan names her; she writes it on her Teaching pages. |
| `adminData` | `entities.rtt-subjects.help.zoneId` | Or one zone only. Teachers see the subjects of their own district and zone. A subject a teacher has started stays with her, marked "Started at an earlier school", after a transfer or when the subject is moved to another place. |

## Strings added or changed by the UAT fixes (29 October 2026)

The fixes after the user acceptance test of `70b137b` (branches `task/uat-attendance`, `task/uat-onboarding` and `task/uat-mentoring`) add 2 keys and reword 4, in en, hi and bo. The English is final. Every Hindi and Bhoti value is a machine draft with the same ICU arguments as the English, **draft-unreviewed for Tashi** (AP-K): origin `claude-draft`, `hi_status` and `bo_status` `draft-unreviewed`. None of these keys is a row of the redesign register.

### Added keys

| Namespace | Key | English |
|---|---|---|
| `admin` | `onboarding.enrolledInCohort` | Enrolled in this cohort |
| `rtt` | `marking.rosterTitleCohort` | Participants ({count}) |

### Reworded keys

The Hindi and Bhoti values were drafted again with the English. They are draft-unreviewed again.

| Namespace | Key | English now |
|---|---|---|
| `rtt` | `marking.error.minutes_not_attended` | Minutes count only for someone marked Present or Late. Clear the minutes of {names}, or change their mark. Nothing was saved. |
| `mentorship` | `list.meetings` | {count, plural, one {# meeting} other {# meetings}} |
| `repo` | `teacher.meetings` | {count, plural, one {# meeting} other {# meetings}} |
| `repo` | `mentor.meetings` | {count, plural, one {# meeting} other {# meetings}} |

## Strings added for the ASCEND workbook participant pages (WP 2.1, 23 December 2026)

The participant pages of the interactive workbook (/programmes/learn and /programmes/notes) add the new namespace `workbook` and 5 keys in the chrome files, in en, hi and bo. The English is final. Every Hindi and Bhoti value is a machine draft with the same ICU arguments as the English, **draft-unreviewed for Tashi** (AP-K): origin `claude-draft`, `hi_status` and `bo_status` `draft-unreviewed`. None of these keys is a row of the redesign register.

### Added keys

| Namespace | Key | English |
|---|---|---|
| `workbook` | `meta.home` | My learning |
| `workbook` | `meta.notes` | My notes |
| `workbook` | `home.title` | My learning |
| `workbook` | `home.intro` | Your activities, module by module. |
| `workbook` | `home.notes` | My notes |
| `workbook` | `home.back` | Back to My learning |
| `workbook` | `home.empty` | No activities yet |
| `workbook` | `home.emptyBody` | Activities appear here when your cohort is given them. |
| `workbook` | `home.count` | {done} of {required} required done |
| `workbook` | `home.exemptCount` | {count} exempt |
| `workbook` | `home.earlier` | Earlier programme: {cohort} |
| `workbook` | `home.added` | {count, plural, one {# activity was added on {date}} other {# activities were added on {date}}} |
| `workbook` | `activity.required` | Required |
| `workbook` | `activity.optional` | Optional |
| `workbook` | `activity.minutes` | About {minutes} minutes |
| `workbook` | `activity.due` | Due {date} |
| `workbook` | `activity.opens` | Opens {date} |
| `workbook` | `activity.parts` | {finished} of {total} parts done |
| `workbook` | `activity.reason` | Reason: {reason} |
| `workbook` | `activity.next` | Do this next |
| `workbook` | `state.not_open` | Not open yet |
| `workbook` | `state.not_started` | Not started |
| `workbook` | `state.in_progress` | In progress |
| `workbook` | `state.ready` | Ready to submit |
| `workbook` | `state.submitted` | Submitted |
| `workbook` | `state.waiting` | Waiting for review |
| `workbook` | `state.changes_requested` | Changes requested |
| `workbook` | `state.done` | Done |
| `workbook` | `state.exempt` | Exempt |
| `workbook` | `state.rejected` | Not accepted |
| `workbook` | `state.closed` | Closed |
| `workbook` | `page.notOpen` | This activity opens on {date}. |
| `workbook` | `page.startHelp` | You can stop and come back at any time. |
| `workbook` | `page.start` | Start |
| `workbook` | `page.revise` | Revise |
| `workbook` | `page.stopped` | This activity was stopped. You can read it, but you cannot change your answers. |
| `workbook` | `page.completed` | Your programme is complete. You can read this and change your notes, but not your answers. |
| `workbook` | `page.own` | You are no longer in this programme. You can read what you wrote here. The rest of the activity is closed. |
| `workbook` | `page.ownEmpty` | You did not write anything here. |
| `workbook` | `page.submitted` | Submission received, {date}. Your answers are final. |
| `workbook` | `page.waiting` | Submission received, {date}. It is waiting for review. |
| `workbook` | `page.rejected` | Your work was not accepted. You cannot send it again. |
| `workbook` | `page.changes` | Your reviewer asks for changes. Press Revise to change your answers and submit them again. |
| `workbook` | `page.exempt` | You are not required to do this activity. |
| `workbook` | `page.feedback` | Words from your reviewer |
| `workbook` | `page.english` | This activity is shown in English. |
| `workbook` | `move.offer` | A newer version of this activity is available. You can stay on yours, or move your answers to it. |
| `workbook` | `move.preview` | See what would move |
| `workbook` | `move.fits` | These answers move to the new version |
| `workbook` | `move.left` | These do not fit. They are kept under My notes. |
| `workbook` | `move.earlier` | An earlier question |
| `workbook` | `move.none` | Nothing |
| `workbook` | `move.apply` | Move my answers |
| `workbook` | `move.keep` | Keep my version |
| `workbook` | `errors.not_found` | This activity can no longer be opened. |
| `workbook` | `errors.not_open` | This activity is not open yet. |
| `workbook` | `errors.closed` | This activity is closed to changes. |
| `workbook` | `errors.enrolment_closed` | Your place in this programme has ended. |
| `workbook` | `errors.already_submitted` | You have already submitted this. |
| `workbook` | `errors.version_unknown` | The activity was changed. Look again and try once more. |
| `workbook` | `errors.revision_conflict` | Something changed in another place. Look again and try once more. |
| `workbook` | `errors.failed` | That did not work. Please try again. |
| `workbook` | `notes.title` | My notes |
| `workbook` | `notes.empty` | You have not written any notes yet |
| `workbook` | `notes.other` | Other activities |
| `workbook` | `notes.savedCopies` | Saved copies |
| `workbook` | `notes.savedCopyHelp` | Text that did not become your answer is kept here. |
| `workbook` | `notes.open` | Open the activity |
| `workbook` | `notes.reason.draft_conflict` | Changed in two places |
| `workbook` | `notes.reason.note_conflict` | Changed in two places |
| `workbook` | `notes.reason.second_submission` | Typed after you had submitted |
| `workbook` | `notes.reason.hidden_answer` | Answer to a question that was hidden |
| `workbook` | `notes.reason.version_move` | From another version of the activity |
| `workbook` | `client.partOf` | Part {current} of {total} |
| `workbook` | `client.back` | Back |
| `workbook` | `client.next` | Next |
| `workbook` | `client.leave` | Save and leave |
| `workbook` | `client.backLink` | Back to My learning |
| `workbook` | `client.checkTitle` | Check and submit |
| `workbook` | `client.saved` | Saved |
| `workbook` | `client.saving` | Saving |
| `workbook` | `client.waiting` | Not saved yet, we will try again |
| `workbook` | `client.conflict` | You changed this in two places |
| `workbook` | `client.fix` | Not saved: please correct the text marked below |
| `workbook` | `client.stopped` | Not saved |
| `workbook` | `client.signedOut` | Your sign-in ended. Keep this page open and sign in again; your text is saved after that. |
| `workbook` | `client.ifSignedOut` | Your text is not saved yet. Keep this page open; it is sent again by itself. If you were signed out: |
| `workbook` | `client.signIn` | Sign in again (opens a new tab) |
| `workbook` | `client.closed` | This activity is closed to changes. What is on this screen may not be saved. Copy it to keep it. |
| `workbook` | `client.alreadySubmitted` | You have already submitted this. If you wrote something newer, it is kept under My notes. |
| `workbook` | `client.versionChanged` | The activity was changed. Your text stays on this screen. |
| `workbook` | `client.reload` | Load the activity again |
| `workbook` | `client.gone` | This activity can no longer be opened. Copy your text to keep it. |
| `workbook` | `client.failed` | This could not be saved. Copy your text to keep it. |
| `workbook` | `client.unsent` | Text that is not saved |
| `workbook` | `client.copy` | Copy |
| `workbook` | `client.deviceTitle` | Typed on this device and not saved |
| `workbook` | `client.deviceRemove` | Remove from this device |
| `workbook` | `client.here` | Written here |
| `workbook` | `client.there` | Saved elsewhere |
| `workbook` | `client.keepHere` | Keep this one |
| `workbook` | `client.keepThere` | Keep the other |
| `workbook` | `client.keepBoth` | Keep both |
| `workbook` | `client.empty` | (empty) |
| `workbook` | `client.private` | Only you can see this. GML staff have no screen, report or download that shows it. |
| `workbook` | `client.shared` | GML can read this after you submit. Until then, no GML screen, report or download shows it. |
| `workbook` | `client.required` | Required |
| `workbook` | `client.counter` | {count} of {max} characters |
| `workbook` | `client.tooLong` | This is too long. Shorten it so that it can be saved. |
| `workbook` | `client.chooseOne` | Choose one. |
| `workbook` | `client.chooseMany` | Choose one or more. |
| `workbook` | `client.chooseUpTo` | Choose up to {max}. |
| `workbook` | `client.unavailable` | This item is no longer available. |
| `workbook` | `client.withdrawn` | This item is no longer available (withdrawn {date}). |
| `workbook` | `client.notAnswered` | Not answered yet |
| `workbook` | `client.answerIt` | Answer: {question} |
| `workbook` | `client.hidden` | These answers will not be sent, because their question is now hidden. They are kept under My notes. |
| `workbook` | `client.readers` | These people can read your submitted answers: GML programme administrators and GML super administrators. |
| `workbook` | `client.readersReview` | These people can read your submitted answers: GML programme administrators and GML super administrators, and the trainers who review for your cohort. |
| `workbook` | `client.readersShare` | The consent form you signed says GML may also share your work with the Department of School Education and the DIETs. Your private notes and unfinished answers are not included. |
| `workbook` | `client.consent` | Your consent form is needed before you can submit. |
| `workbook` | `client.consentLink` | Go to the consent form |
| `workbook` | `client.submit` | Submit |
| `workbook` | `client.submitting` | Submitting |
| `workbook` | `client.submitHelp` | After you submit, you cannot change your answers. |
| `workbook` | `client.problems` | Please check these first |
| `workbook` | `client.problemRequired` | {question}: not answered |
| `workbook` | `client.problemOther` | {question}: please check this answer |
| `workbook` | `client.problemEmpty` | Write or choose at least one answer. |
| `workbook` | `client.notSent` | Not sent. Please try again. |
| `workbook` | `client.changedElsewhere` | Your answers changed in another place. Check them and submit again. |
| `workbook` | `client.markDone` | Mark as done |
| `workbook` | `client.unfinished` | Finish these parts first |
| `workbook` | `client.delete` | Delete |
| `workbook` | `client.deleteFailed` | Not deleted. Check your connection and read the text again, then try once more. |
| (chrome) | `crumb.learn` | My learning |
| (chrome) | `crumb.notes` | My notes |
| (chrome) | `confirm.workbookDelete.title` | Delete this text? |
| (chrome) | `confirm.workbookDelete.body` | You cannot get it back. |
| (chrome) | `confirm.workbookDelete.ok` | Delete |
| `workbook` | `module.outcomes` | Learning outcomes |
| `workbook` | `module.activities` | Activities |
| `workbook` | `module.before` | Before the session |
| `workbook` | `module.in` | In the session |
| `workbook` | `module.after` | After the session |
| `workbook` | `page.doneOn` | You marked this as done on {date}. |
| `workbook` | `page.nextActivity` | Next activity |
| `workbook` | `notes.goneChoice` | a choice that no longer exists |

## Strings added for the ASCEND workbook administrator pages (WP 2.3, 23 December 2026)

The administrator pages of the interactive workbook (/admin/programmes/workbook), the submitted answers on the two review pages, the trainer reading page and the participant notices add the namespace `workbookAdmin` and keys in the chrome files, in en, hi and bo. The English is final. Every Hindi and Bhoti value is a machine draft with the same ICU arguments as the English, **draft-unreviewed for Tashi** (AP-K): origin `claude-draft`, `hi_status` and `bo_status` `draft-unreviewed`. None of these keys is a row of the redesign register.

### Added keys

| Namespace | Key | English |
|---|---|---|
| `workbookAdmin` | `meta.home` | Workbook |
| `workbookAdmin` | `meta.activity` | Workbook activity |
| `workbookAdmin` | `meta.media` | Workbook media |
| `workbookAdmin` | `meta.progress` | Workbook progress |
| `workbookAdmin` | `meta.trainer` | Workbook for trainers |
| `workbookAdmin` | `done.saved` | Saved |
| `workbookAdmin` | `done.unchanged` | Nothing to change |
| `workbookAdmin` | `done.published` | Published |
| `workbookAdmin` | `done.released` | Released to the cohort |
| `workbookAdmin` | `done.updated` | Release changed |
| `workbookAdmin` | `done.stopped` | Stopped |
| `workbookAdmin` | `done.reopened` | Opened again |
| `workbookAdmin` | `done.moved` | The cohort now has the newer version |
| `workbookAdmin` | `done.exempted` | Exempted |
| `workbookAdmin` | `done.unexempted` | Exemption removed |
| `workbookAdmin` | `done.archived` | Archived |
| `workbookAdmin` | `done.restored` | Restored |
| `workbookAdmin` | `error.forbidden` | You may not do this. |
| `workbookAdmin` | `error.invalid` | Please check what you entered. |
| `workbookAdmin` | `error.not_found` | This record was not found. |
| `workbookAdmin` | `error.conflict` | Somebody changed the draft. Look at it again. |
| `workbookAdmin` | `error.code_taken` | This code is already in use. |
| `workbookAdmin` | `error.released` | This has been released, so its code and wording stay. |
| `workbookAdmin` | `error.archived` | This is archived. Restore it first. |
| `workbookAdmin` | `error.too_large` | This is too large. |
| `workbookAdmin` | `error.problems` | Correct the listed problems first. |
| `workbookAdmin` | `error.no_draft` | There is no draft to publish. |
| `workbookAdmin` | `error.reason_required` | Write a reason. |
| `workbookAdmin` | `error.version_unknown` | This version is not published. |
| `workbookAdmin` | `error.bad_cohort` | Choose an ASCEND cohort. |
| `workbookAdmin` | `error.already_released` | This cohort already has this activity. Change the release below. |
| `workbookAdmin` | `error.has_questions` | This version asks questions, so it is finished by submitting. |
| `workbookAdmin` | `error.no_questions` | This version asks no questions, so there is nothing to submit. |
| `workbookAdmin` | `error.opened` | The opening date has passed and stays. |
| `workbookAdmin` | `error.fixed` | This cannot change once the cohort has the activity open. |
| `workbookAdmin` | `error.due_before_open` | The due date is before the opening. |
| `workbookAdmin` | `error.in_use` | A completion rule uses this task. |
| `workbookAdmin` | `error.own` | You cannot exempt your own work. |
| `workbookAdmin` | `error.already_done` | This person has already done the activity. |
| `workbookAdmin` | `error.enrolment_closed` | This person's enrolment has ended. |
| `workbookAdmin` | `error.withdrawn` | This media was withdrawn. That is final. |
| `workbookAdmin` | `error.not_approved` | Approve the rights first. |
| `workbookAdmin` | `error.media_not_approved` | These media have no approved rights: {names} |
| `workbookAdmin` | `error.wrong_kind` | This is for a different kind of media. |
| `workbookAdmin` | `error.bad_source` | This video or file cannot be used. |
| `workbookAdmin` | `error.already_recorded` | This already has a rights record. |
| `workbookAdmin` | `error.bad_captions` | These captions could not be read. Use the WebVTT format. |
| `workbookAdmin` | `error.bad_times` | Check the times. They must be in order and inside the video. |
| `workbookAdmin` | `error.html` | Use plain text, without HTML. |
| `workbookAdmin` | `error.failed` | That did not work. Please try again. |
| `workbookAdmin` | `home.title` | Workbook |
| `workbookAdmin` | `home.intro` | Modules, activities and the cohorts that have them. |
| `workbookAdmin` | `home.back` | Back to Programmes |
| `workbookAdmin` | `home.media` | Media |
| `workbookAdmin` | `home.progress` | Progress |
| `workbookAdmin` | `home.empty` | No modules yet |
| `workbookAdmin` | `home.emptyBody` | Content is brought in with the content loader. |
| `workbookAdmin` | `home.noActivities` | No activities in this module. |
| `workbookAdmin` | `home.draft` | Draft of version {n} |
| `workbookAdmin` | `home.published` | Published: version {n} |
| `workbookAdmin` | `home.noVersion` | No content yet |
| `workbookAdmin` | `home.archived` | Archived |
| `workbookAdmin` | `home.noCohorts` | Not released to any cohort |
| `workbookAdmin` | `home.cohort` | {cohort}: version {n} |
| `workbookAdmin` | `home.cohortStopped` | {cohort}: version {n}, stopped |
| `workbookAdmin` | `home.archive` | Archive module |
| `workbookAdmin` | `home.restore` | Restore module |
| `workbookAdmin` | `activity.back` | Back to Workbook |
| `workbookAdmin` | `activity.draft` | Draft of version {n}, not published |
| `workbookAdmin` | `activity.published` | Published version {n} |
| `workbookAdmin` | `activity.preview` | Preview, as a participant sees it |
| `workbookAdmin` | `activity.previewHelp` | Nothing you press here is saved. |
| `workbookAdmin` | `activity.desktop` | Computer width |
| `workbookAdmin` | `activity.phone` | Phone width |
| `workbookAdmin` | `activity.noPreview` | There is no content that can be shown yet. |
| `workbookAdmin` | `activity.questions` | Questions and choices |
| `workbookAdmin` | `activity.chooseOne` | Choose one |
| `workbookAdmin` | `activity.chooseMany` | Choose one or more |
| `workbookAdmin` | `activity.written` | Written answer |
| `workbookAdmin` | `activity.conditional` | Shown only after a matching answer |
| `workbookAdmin` | `activity.problems` | Problems to correct before publishing |
| `workbookAdmin` | `activity.noProblems` | No problems found. |
| `workbookAdmin` | `activity.atBlock` | Part {part}, item {block} |
| `workbookAdmin` | `activity.atPart` | Part {part} |
| `workbookAdmin` | `activity.publish` | Publish |
| `workbookAdmin` | `activity.publishNote` | Short note on this version |
| `workbookAdmin` | `activity.publishHelp` | Publishing changes nothing for any cohort. |
| `workbookAdmin` | `activity.history` | Versions |
| `workbookAdmin` | `activity.noHistory` | Nothing has been published yet. |
| `workbookAdmin` | `activity.versionLine` | Version {n}, published {date} |
| `workbookAdmin` | `activity.by` | By {name} |
| `workbookAdmin` | `activity.compare` | Compare wording with the version before |
| `workbookAdmin` | `activity.compareTitle` | Wording changes from version {from} to version {to} |
| `workbookAdmin` | `activity.noChanges` | The wording is the same. |
| `workbookAdmin` | `activity.where` | Place |
| `workbookAdmin` | `activity.before` | Before |
| `workbookAdmin` | `activity.after` | After |
| `workbookAdmin` | `activity.archive` | Archive activity |
| `workbookAdmin` | `activity.restore` | Restore activity |
| `workbookAdmin` | `activity.minutesNow` | About {minutes} minutes. This is shown as it is now, also on running releases. |
| `workbookAdmin` | `release.heading` | Releases to cohorts |
| `workbookAdmin` | `release.none` | No cohort has this activity. |
| `workbookAdmin` | `release.new` | Release to a cohort |
| `workbookAdmin` | `release.notYet` | Publish a version before releasing it. |
| `workbookAdmin` | `release.cohort` | Cohort |
| `workbookAdmin` | `release.version` | Version |
| `workbookAdmin` | `release.opens` | Opens |
| `workbookAdmin` | `release.opensHelp` | India time. Leave empty to open now. |
| `workbookAdmin` | `release.due` | Due date |
| `workbookAdmin` | `release.required` | Required or optional |
| `workbookAdmin` | `release.isRequired` | Required |
| `workbookAdmin` | `release.isOptional` | Optional |
| `workbookAdmin` | `release.finish` | How it finishes |
| `workbookAdmin` | `release.finishConfirm` | The participant marks it as done |
| `workbookAdmin` | `release.finishSubmit` | Submitted, without review |
| `workbookAdmin` | `release.finishApprove` | Submitted, with review by a person |
| `workbookAdmin` | `release.continue` | Continue |
| `workbookAdmin` | `release.confirmTitle` | Check before releasing |
| `workbookAdmin` | `release.people` | {count, plural, one {# person will receive it.} other {# people will receive it.}} |
| `workbookAdmin` | `release.peopleHave` | {count, plural, one {# person in the cohort} other {# people in the cohort}} |
| `workbookAdmin` | `release.reason` | Reason |
| `workbookAdmin` | `release.reasonHelp` | Participants will read this reason. |
| `workbookAdmin` | `release.reasonRunning` | This cohort has already started, so a reason is needed. |
| `workbookAdmin` | `release.reasonChange` | Needed when required or optional changes. Participants will read this reason. |
| `workbookAdmin` | `release.send` | Release |
| `workbookAdmin` | `release.cancel` | Cancel |
| `workbookAdmin` | `release.line` | Version {n}. {people, plural, one {# person} other {# people}}. |
| `workbookAdmin` | `release.opensOn` | Opens {date} |
| `workbookAdmin` | `release.openedOn` | Opened {date} |
| `workbookAdmin` | `release.dueOn` | Due {date} |
| `workbookAdmin` | `release.stoppedOn` | Stopped {date} |
| `workbookAdmin` | `release.change` | Change this release |
| `workbookAdmin` | `release.save` | Save changes |
| `workbookAdmin` | `release.stop` | Stop |
| `workbookAdmin` | `release.reopen` | Open again |
| `workbookAdmin` | `release.use` | Use version {n} for this cohort |
| `workbookAdmin` | `release.useIntro` | People who have not started will see the new version. |
| `workbookAdmin` | `release.useNotStarted` | Not started: {count} |
| `workbookAdmin` | `release.useStarted` | Started, they keep their version: {count} |
| `workbookAdmin` | `release.useSubmitted` | Submitted, they keep their version: {count} |
| `workbookAdmin` | `release.useNote` | People who are exempt count as not started. Completed people are in no count. |
| `workbookAdmin` | `media.title` | Media |
| `workbookAdmin` | `media.back` | Back to Workbook |
| `workbookAdmin` | `media.intro` | Each video, file, text or link has a rights record. |
| `workbookAdmin` | `media.empty` | No media yet |
| `workbookAdmin` | `media.name` | Title |
| `workbookAdmin` | `media.kind` | Kind |
| `workbookAdmin` | `media.rights` | Rights |
| `workbookAdmin` | `media.offlineColumn` | Offline on phones |
| `workbookAdmin` | `media.usedBy` | {count, plural, one {Used by # version} other {Used by # versions}} |
| `workbookAdmin` | `media.kindVideo` | Video |
| `workbookAdmin` | `media.kindFile` | File |
| `workbookAdmin` | `media.kindText` | Text |
| `workbookAdmin` | `media.kindLink` | Link |
| `workbookAdmin` | `media.pending` | Waiting for approval |
| `workbookAdmin` | `media.approved` | Approved |
| `workbookAdmin` | `media.withdrawnState` | Withdrawn |
| `workbookAdmin` | `media.yes` | Allowed |
| `workbookAdmin` | `media.no` | Not allowed |
| `workbookAdmin` | `media.open` | Open record: {title} |
| `workbookAdmin` | `media.add` | Add a rights record |
| `workbookAdmin` | `media.video` | Video (for the kind Video) |
| `workbookAdmin` | `media.file` | File (for the kind File) |
| `workbookAdmin` | `media.none` | None |
| `workbookAdmin` | `media.attribution` | Source and credit |
| `workbookAdmin` | `media.licence` | Licence or permission |
| `workbookAdmin` | `media.note` | Note on rights (staff only) |
| `workbookAdmin` | `media.addButton` | Add record |
| `workbookAdmin` | `media.approve` | Approve rights |
| `workbookAdmin` | `media.allowOffline` | Allow keeping it on phones |
| `workbookAdmin` | `media.stopOffline` | Do not allow keeping it on phones |
| `workbookAdmin` | `media.language` | Language |
| `workbookAdmin` | `media.captions` | Captions |
| `workbookAdmin` | `media.captionsNow` | {count, plural, one {# line saved} other {# lines saved}} |
| `workbookAdmin` | `media.captionsFile` | WebVTT file |
| `workbookAdmin` | `media.captionsText` | Or paste the WebVTT text |
| `workbookAdmin` | `media.removeCaptions` | Remove this language's captions |
| `workbookAdmin` | `media.saveCaptions` | Save captions |
| `workbookAdmin` | `media.chapters` | Chapters |
| `workbookAdmin` | `media.chaptersHelp` | One chapter on each line: time, then the title. For example 1:30 The title. Add Hindi and Bhoti titles after a \| sign. |
| `workbookAdmin` | `media.saveChapters` | Save chapters |
| `workbookAdmin` | `media.transcript` | Transcript |
| `workbookAdmin` | `media.saveTranscript` | Save transcript |
| `workbookAdmin` | `media.withdraw` | Stop using this |
| `workbookAdmin` | `media.withdrawHelp` | It is hidden at once everywhere in the workbook. This cannot be undone. An RTT lesson that uses the same video still shows it. |
| `workbookAdmin` | `media.withdrawnOn` | Withdrawn {date}. Reason: {reason} |
| `workbookAdmin` | `progress.title` | Workbook progress |
| `workbookAdmin` | `progress.back` | Back to Workbook |
| `workbookAdmin` | `progress.intro` | One state for each person and activity. These figures are not mixed with monitoring and learning figures. |
| `workbookAdmin` | `progress.cohort` | Cohort |
| `workbookAdmin` | `progress.module` | Module |
| `workbookAdmin` | `progress.district` | District |
| `workbookAdmin` | `progress.zone` | Zone |
| `workbookAdmin` | `progress.all` | All |
| `workbookAdmin` | `progress.show` | Show |
| `workbookAdmin` | `progress.reset` | Clear filters |
| `workbookAdmin` | `progress.enrolments` | Enrolments |
| `workbookAdmin` | `progress.people` | People |
| `workbookAdmin` | `progress.withdrawn` | Withdrawn enrolments (not in the table) |
| `workbookAdmin` | `progress.completedEnrolments` | Completed enrolments (in the table) |
| `workbookAdmin` | `progress.table` | By activity |
| `workbookAdmin` | `progress.empty` | Nothing released yet |
| `workbookAdmin` | `progress.activity` | Activity |
| `workbookAdmin` | `progress.assigned` | Assigned |
| `workbookAdmin` | `progress.availableNow` | Available now |
| `workbookAdmin` | `progress.submitted` | Submitted |
| `workbookAdmin` | `progress.approved` | Approved |
| `workbookAdmin` | `progress.completed` | Completed |
| `workbookAdmin` | `progress.overdue` | Overdue |
| `workbookAdmin` | `progress.of` | {n} of {of} |
| `workbookAdmin` | `progress.total` | All activities |
| `workbookAdmin` | `progress.modules` | Modules |
| `workbookAdmin` | `progress.moduleDone` | {code} {title}: {completed} of {of} enrolments have completed every required activity |
| `workbookAdmin` | `progress.list` | Each person |
| `workbookAdmin` | `progress.showing` | The first {shown} of {total} rows are listed. The CSV has all of them. |
| `workbookAdmin` | `progress.person` | Participant |
| `workbookAdmin` | `progress.place` | District and zone |
| `workbookAdmin` | `progress.status` | Enrolment |
| `workbookAdmin` | `progress.stateColumn` | State |
| `workbookAdmin` | `progress.work` | Submitted work |
| `workbookAdmin` | `progress.view` | Open |
| `workbookAdmin` | `progress.actions` | Exemption |
| `workbookAdmin` | `progress.exempt` | Exempt |
| `workbookAdmin` | `progress.exemptReason` | Reason (this person can read it) |
| `workbookAdmin` | `progress.removeExempt` | Remove exemption |
| `workbookAdmin` | `progress.export` | Download CSV |
| `workbookAdmin` | `progress.exportNote` | The file has names. Each download is recorded. |
| `workbookAdmin` | `state.exempt` | Exempt |
| `workbookAdmin` | `state.completed` | Completed |
| `workbookAdmin` | `state.pending_review` | Pending review |
| `workbookAdmin` | `state.changes_requested` | Changes requested |
| `workbookAdmin` | `state.rejected` | Rejected |
| `workbookAdmin` | `state.started` | Started |
| `workbookAdmin` | `state.scheduled` | Scheduled for later |
| `workbookAdmin` | `state.not_started` | Not started |
| `workbookAdmin` | `styles.title` | Self-described styles |
| `workbookAdmin` | `styles.note` | What people said about themselves. |
| `workbookAdmin` | `styles.rules` | The whole cohort only, as answered by the due date. Nothing is shown about fewer than 5 people, or when everyone chose the same. No names and no download. |
| `workbookAdmin` | `styles.pick` | Choose a cohort above to see this. |
| `workbookAdmin` | `styles.activity` | Activity |
| `workbookAdmin` | `styles.noneToPick` | This cohort has no activity with answers to submit. |
| `workbookAdmin` | `styles.no_release` | This cohort has no answers for that activity. |
| `workbookAdmin` | `styles.no_due_date` | No summary: the activity has no due date for this cohort. |
| `workbookAdmin` | `styles.not_yet` | Shown after the due date, {date}. |
| `workbookAdmin` | `styles.due_changed` | Hidden: the due date was changed after it had passed. |
| `workbookAdmin` | `styles.withdrawal` | Hidden: somebody's enrolment or consent changed after the due date. |
| `workbookAdmin` | `styles.nothing` | Nothing to show: fewer than 5 answers, or everyone chose the same. |
| `workbookAdmin` | `styles.version` | Version {n} |
| `workbookAdmin` | `styles.choice` | Choice |
| `workbookAdmin` | `styles.people` | People |
| `workbookAdmin` | `styles.few` | Fewer than 5 |
| `workbookAdmin` | `styles.held` | Not shown |
| `workbookAdmin` | `trainer.title` | Workbook for trainers |
| `workbookAdmin` | `trainer.intro` | The published activities your cohorts have been given. No participant work is shown. |
| `workbookAdmin` | `trainer.empty` | No activity has opened for your cohorts yet. |
| `workbookAdmin` | `trainer.back` | Back to the list |
| `workbookAdmin` | `answers.heading` | Answers |
| `workbookAdmin` | `answers.none` | Not answered |
| `workbookAdmin` | `answers.version` | These are the questions of the version that was answered. |
| `workbookAdmin` | `participantNotice.added` | Added to your workbook: {title} |
| `workbookAdmin` | `participantNotice.required` | Now required: {title} |
| `workbookAdmin` | `participantNotice.optional` | Now optional: {title} |
| `workbookAdmin` | `participantNotice.reason` | Reason: {reason} |
| `workbookAdmin` | `problem.bad_id` | An id is not valid |
| `workbookAdmin` | `problem.empty` | Something is empty |
| `workbookAdmin` | `problem.unknown_key` | There is a field that is not known |
| `workbookAdmin` | `problem.unknown_type` | There is a kind of item that is not known |
| `workbookAdmin` | `problem.bad_schema` | The format number is wrong |
| `workbookAdmin` | `problem.wrong_type` | A value has the wrong form |
| `workbookAdmin` | `problem.missing` | Something needed is missing |
| `workbookAdmin` | `problem.too_many` | There are too many parts or items |
| `workbookAdmin` | `problem.duplicate_id` | The same id is used twice |
| `workbookAdmin` | `problem.bad_show_if` | A condition points at something that is not there |
| `workbookAdmin` | `problem.bad_max` | The highest number of choices is wrong |
| `workbookAdmin` | `problem.out_of_range` | A number is out of range |
| `workbookAdmin` | `problem.missing_en` | English text is missing |
| `workbookAdmin` | `problem.empty_choice` | A question has no choices |
| `workbookAdmin` | `problem.media_absent` | The media record is not there |
| `workbookAdmin` | `problem.media_not_approved` | The media rights are not approved |
| `workbookAdmin` | `problem.media_wrong_kind` | The media is of the wrong kind |
| `workbookAdmin` | `problem.changed_question` | A question changed its kind or choices. Give it a new id. |
| `workbookAdmin` | `problem.other` | There is a problem here |
| (chrome) | `crumb.workbook` | Workbook |
| (chrome) | `crumb.media` | Media |
| (chrome) | `crumb.cohortWorkbook` | Workbook for trainers |
| (chrome) | `confirm.workbookPublish.title` | Publish this version? |
| (chrome) | `confirm.workbookPublish.body` | A published version can never be changed or removed. |
| (chrome) | `confirm.workbookPublish.ok` | Publish |
| (chrome) | `confirm.workbookStop.title` | Stop this activity for the cohort? |
| (chrome) | `confirm.workbookStop.body` | Nothing more is saved or submitted. What people have stays theirs to read. |
| (chrome) | `confirm.workbookStop.ok` | Stop |
| (chrome) | `confirm.workbookReopen.title` | Open this activity again? |
| (chrome) | `confirm.workbookReopen.body` | The cohort can save and submit again. |
| (chrome) | `confirm.workbookReopen.ok` | Open again |
| (chrome) | `confirm.workbookUse.title` | Give the cohort the newer version? |
| (chrome) | `confirm.workbookUse.body` | People who have not started will see it. |
| (chrome) | `confirm.workbookUse.ok` | Use it |
| (chrome) | `confirm.workbookArchive.title` | Archive this? |
| (chrome) | `confirm.workbookArchive.body` | No new changes or releases. Cohorts that have it go on. You can restore it. |
| (chrome) | `confirm.workbookArchive.ok` | Archive |
| (chrome) | `confirm.workbookRestore.title` | Restore this? |
| (chrome) | `confirm.workbookRestore.body` | It can be changed and released again. |
| (chrome) | `confirm.workbookRestore.ok` | Restore |
| (chrome) | `confirm.workbookWithdraw.title` | Stop using this media? |
| (chrome) | `confirm.workbookWithdraw.body` | It is hidden everywhere at once. This cannot be undone. |
| (chrome) | `confirm.workbookWithdraw.ok` | Stop using it |
| `admin` | `systemSettings.notifications.kinds.workbook.label` | Workbook |
| `admin` | `systemSettings.notifications.kinds.workbook.hint` | Participants are told when an activity is added to a course that is running, or when it becomes required or optional |
| `home` | `inbox.kind.workbook` | Workbook |
| `home` | `inbox.entity.workbook_release` | Workbook |

## Strings added for the ASCEND workbook video (WP 2.2, 23 December 2026)

The video block of the activity player. 7 keys added to `workbook.client` in en, hi and bo; `client.videoSoon` (WP 2.1) is removed. The English is final. Every Hindi and Bhoti value is a machine draft, **draft-unreviewed for Tashi** (AP-K).

### Added keys

| Namespace | Key | English |
|---|---|---|
| `workbook` | `client.transcript` | Transcript |
| `workbook` | `client.readInstead` | Read instead |
| `workbook` | `client.captions` | Captions |
| `workbook` | `client.captionsOff` | Off |
| `workbook` | `client.chapters` | Chapters |
| `workbook` | `client.demoMedia` | DEMO, not approved content |
| `workbook` | `client.previewMark` | Preview |

## Strings added for the ASCEND workbook menu, Home card and My record (WP 2.4, 23 December 2026)

11 keys added in en, hi and bo. The English is final. Every Hindi and Bhoti value is a machine draft, **draft-unreviewed for Tashi** (AP-K).

### Added keys

| Namespace | Key | English |
|---|---|---|
| (chrome) | `nav.myLearning` | My learning |
| (chrome) | `nav.workbook` | Workbook |
| `home` | `dashboard.todos.optional` | Optional: {text} |
| `home` | `record.workbook.title` | Workbook activities you finished |
| `home` | `record.workbook.version` | Version {version} |
| `home` | `record.workbook.done` | Done {date} |
| `programmes` | `workbookCard.continue` | Continue |
| `programmes` | `workbookCard.done` | All released activities done |
| `programmes` | `workbookCard.waiting` | Nothing to do just now |
| `programmes` | `workbookCard.open` | Open workbook |
| `programmes` | `workbookCard.empty` | Your workbook will appear here when it opens |

## Page tours for the ASCEND workbook (WP 2.5, 23 December 2026)

Nine tours added in `apps/web/src/lib/tour/defs/` (not the locale files, so there are no message keys). The English is final. Every Hindi and Bhoti heading and explanation is a machine draft, **draft-unreviewed for Tashi** (AP-K).

| Tour id | Page | Steps |
|---|---|---|
| `learn` | `/programmes/learn` | 5 |
| `learn-module` | `/programmes/learn/[module]` | 5 |
| `learn-activity` | `/programmes/learn/[module]/[activity]` | 7 |
| `learn-notes` | `/programmes/notes` | 5 |
| `cohort-workbook` | `/programmes/cohort-workbook` | 4 |
| `admin-workbook` | `/admin/programmes/workbook` | 5 |
| `admin-workbook-activity` | `/admin/programmes/workbook/[activityId]` | 5 |
| `admin-workbook-media` | `/admin/programmes/workbook/media` | 5 |
| `admin-workbook-progress` | `/admin/programmes/workbook/progress` | 6 |

## Strings changed after the privacy review (WP 2.6, 23 December 2026)

Wording made exactly true: 11 values above rewritten in en, hi and bo, 4 keys added. Every Hindi and Bhoti value is a machine draft, **draft-unreviewed for Tashi** (AP-K).

### Added keys

| Namespace | Key | English |
|---|---|---|
| `workbook` | `client.submitHelpReview` | After you submit, you can change your answers only if a reviewer asks for changes. |
| `workbook` | `client.videoRecorded` | GML keeps a record of when you play this video. |
| `workbookAdmin` | `progress.noConsent` | Consent withdrawn |
| `workbookAdmin` | `answers.withheld` | This person's consent no longer stands, so the answers are not shown. |

## Strings added for the username, the one-time code and a busy sign-in service (spec 175, P3, 25 December 2026)

61 keys added in en, hi and bo, and `login.error.missing_fields` rewritten: it now names the username too. The English is final. Every Hindi and Bhoti value is a machine draft, **draft-unreviewed for Tashi** (AP-K).

### Added keys

| Namespace | Key | English |
|---|---|---|
| (chrome) | `login.error.invalid_username` | Incorrect username or password. If you are sure both are right, call the programme team. |
| (chrome) | `login.error.busy` | Many people are signing in right now, so your password was not checked. Try again in a moment. |
| (chrome) | `login.forgot.codeTitle` | Do you take part in ASCEND? |
| (chrome) | `login.forgot.codeBody` | Call the programme team. They check who you are and give you a new one-time code. With it you choose a new password. |
| (chrome) | `login.forgot.codeUse` | I have a code |
| (chrome) | `login.busy.title` | Many people are using the LMS right now |
| (chrome) | `login.busy.body` | Please wait a moment. This page tries again by itself. |
| (chrome) | `login.busy.again` | Try again now |
| (chrome) | `login.identifier` | Username or e-mail |
| (chrome) | `login.start.link` | First time here? Use your code |
| (chrome) | `login.start.title` | Use your code |
| (chrome) | `login.start.intro` | The programme team gave you a username and a one-time code. Choose your own password here. Nobody else will know it. |
| (chrome) | `login.start.username` | Username |
| (chrome) | `login.start.usernameHint` | For example river-000. Capital letters and spaces do not matter. |
| (chrome) | `login.start.code` | One-time code |
| (chrome) | `login.start.submit` | Start |
| (chrome) | `login.start.error.missing_fields` | Enter your username, the code and a new password. |
| (chrome) | `login.start.error.refused` | This username and code do not work together. If you have already chosen a password, sign in with it. Otherwise ask the programme team for a new code. |
| (chrome) | `login.start.error.rate_limited` | Too many tries. Wait 15 minutes, then try again. Wrong tries do not end a code. |
| (chrome) | `login.start.error.unavailable` | Nothing was changed. The sign-in service cannot do it right now. Try again in a few minutes. |
| (chrome) | `login.start.error.weak_password` | Choose another password. This one is too easy to guess. Your code still works. |
| (chrome) | `login.start.error.changed` | Your login was changed at the same moment, so you are not signed in. Ask the programme team. |
| (chrome) | `login.start.saved` | Your new password is saved. Sign in with it now. |
| (chrome) | `login.start.uncertain` | We do not know whether your new password was saved. Try to sign in with it here. If that does not work, ask the programme team for a new code. |
| (chrome) | `login.renewed.title` | Your sign-in was renewed |
| (chrome) | `login.renewed.body` | Your sign-in was renewed on {date} by the programme team. |
| (chrome) | `login.renewed.notYou` | If you did not ask for this, call the programme team at once. |
| (chrome) | `login.renewed.continue` | Continue |
| (chrome) | `confirm.renewSignIn.title` | Renew this sign-in? |
| (chrome) | `confirm.renewSignIn.body` | The old password stops working at once and every device is signed out. Only the new code opens the login again. |
| (chrome) | `confirm.renewSignIn.ok` | Renew |
| `programmes` | `client.signInCode.title` | One-time code |
| `programmes` | `client.signInCode.username` | Username |
| `programmes` | `client.signInCode.usernameLater` | Comes with the first code |
| `programmes` | `client.signInCode.state.open` | A code is open until {date}. |
| `programmes` | `client.signInCode.state.in_use` | The code is being used right now. |
| `programmes` | `client.signInCode.state.expired` | The last code ran out on {date}. |
| `programmes` | `client.signInCode.state.used` | The last code was used on {date}. |
| `programmes` | `client.signInCode.state.uncertain` | A code was used on {date}. Nobody knows whether the new password was saved. |
| `programmes` | `client.signInCode.state.cancelled` | The last code was cancelled on {date}. |
| `programmes` | `client.signInCode.why.no_login` | No login is linked to this participant. |
| `programmes` | `client.signInCode.why.not_simple` | This login has another role too, so it gets no code. Super Admin sets its password on the Users page. |
| `programmes` | `client.signInCode.why.inactive` | This login or this participant is switched off. |
| `programmes` | `client.signInCode.why.unconfirmed` | The e-mail address of this login is not confirmed. |
| `programmes` | `client.signInCode.why.used` | This login has been used. Only Super Admin can renew it. |
| `programmes` | `client.signInCode.why.left` | This participant has left the programme. Only Super Admin can renew the login. |
| `programmes` | `client.signInCode.why.unknown` | The records of the sign-in service cannot be read right now. Load this page again in a few minutes. |
| `programmes` | `client.signInCode.why.forbidden` | Only Super Admin, or whoever gave the code, can do this. |
| `programmes` | `client.signInCode.why.in_use` | The code is being used right now. Try again in two minutes. |
| `programmes` | `client.signInCode.why.none` | There is no open code. |
| `programmes` | `client.signInCode.why.unavailable` | That did not work, because a service did not answer. Try again in a few minutes. |
| `programmes` | `client.signInCode.why.unfinished` | There is no new code, because the sign-in service did not answer clearly. The old password may still work. Press the button again. |
| `programmes` | `client.signInCode.help.first` | The participant uses the code on the sign-in page to choose a password. It works once, within 72 hours. You see it only once. A new code ends the old one. |
| `programmes` | `client.signInCode.help.renewal` | For a lost phone or a forgotten password. First make sure who is asking. The old password stops working at once and every device is signed out, even before the new code is used. |
| `programmes` | `client.signInCode.give.first` | Give a one-time code |
| `programmes` | `client.signInCode.give.renewal` | Renew this sign-in |
| `programmes` | `client.signInCode.cancel` | Cancel the code |
| `programmes` | `client.signInCode.cancelled` | The code was cancelled. |
| `programmes` | `client.signInCode.given` | Write this down now, for this person only. It is shown only once. |
| `programmes` | `client.signInCode.code` | Code |
| `programmes` | `client.signInCode.until` | Works until {date} |

## Strings changed after the owner's UAT of Cycle 1 (26 December 2026)

The English is final. Every Hindi and Bhoti value is a machine draft, **draft-unreviewed for Tashi** (AP-K). Where a key stands in an earlier table, this English replaces it.

| File | Key | Kind | English |
|---|---|---|---|
| (chrome) | `login.error.invalid_credentials` | changed | Incorrect email or password. If you are sure both are right, your account may have been deactivated: contact your programme administrator. If you have a one-time code, press “First time here? Use your code” below. |
| (chrome) | `login.error.invalid_username` | changed | Incorrect username or password. If you are sure both are right, call the programme team. If you have a one-time code, press “First time here? Use your code” below. |
| `admin` | `report.col.tasks` | changed | Tasks that count for the certificate |
| `admin` | `report.noTasks` | new | None set |
| `admin` | `report.taskNote` | new | Workbook tasks never count for the certificate, so they are not in this table. You find them under <link>Workbook, Progress</link>. |
| `help` | `client.tourMenu.who` | new | Who does what (PDF) |
| `help` | `client.tourMenu.trainer` | new | Guide for trainers (PDF) |
| `help` | `client.tourMenu.ascend` | new | Guide for ASCEND participants (PDF) |
| `help` | `entries.password_code.title` | new | Forgot your password or username? |
| `help` | `entries.password_code.short` | new | Call the programme team. You get a new one-time code, or a new password. |
| `help` | `entries.password_code.long` | new | Nobody at GML can see your password. Call the programme team. They check that it is really you and give you a new one-time code. On the sign-in page press “First time here? Use your code”. Type your username and the code, and choose a new password. A code works once, and for three days. If you never had a code, for example as a trainer, they give you a new password instead. Your answers and notes stay as they are. |
| `workbookAdmin` | `review.readTasks` | new | Read the tasks and films |
