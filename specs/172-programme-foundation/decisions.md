# Decisions 172

## Confirmed by the owner

| ID | Decision | Date |
|---|---|---|
| BD-1 | Trainers, assistant and indigenous trainers, training observers, volunteers and ASCEND participants all sign in | 17 Oct 2026 |
| BD-2 | Posting history in years only; the current posting is open-ended | 17 Oct 2026 |
| BD-3 | ASCEND v1 is tracking only | 17 Oct 2026 |
| BD-4 | Indigenous-trainer certification is recorded and required before assignment | 17 Oct 2026 |
| — | Execute the master plan (`plan.md`): Phase 0, then R1–R7, with ADR-01 to ADR-28 as written | 17 Oct 2026 |

## Approved by the owner, 23 October 2026

The GML team's answers (team feature update, 21 Oct) and the owner's product decisions, given in the final master execution prompt of 23 Oct. These are the target behaviour. Each row names the earlier question it settles.

| ID | Decision | Settles | Notes |
|---|---|---|---|
| AP-A | Every active RTT teacher is enrolled in RTT automatically (no re-registration; logins unchanged; history kept). New eligible teachers are enrolled automatically. Inactive teachers keep their records and are not counted; one who really took part in RTT gets an inactive or withdrawn enrolment; nobody gets an invented enrolment; nobody is reactivated automatically. The backfill is repeatable without duplicates | BQ-02/03 | Run on production only with explicit approval |
| AP-B | After a transfer, learning a teacher already started at the previous posting stays open so it can be finished; new location-specific content follows the current school; the exception is narrow and auditable; attempts and scores are never lost or duplicated. Posting years stay calendar years, shared transfer years allowed | BQ-09 (changed), BQ-05 | |
| AP-C | One login holds several responsibilities. An inactive teacher or mentor record denies only that record's pages while another live responsibility remains; the login is locked only when none remains | BQ-20 (proposed default approved) | Integrate `task/bq-20-proposed` |
| AP-D | Training attendance is recorded and corrected by GML administrators only (super and programme admins). Trainers may view attendance for their assigned sessions; assistants read only; volunteers only what their duty allows; nobody else creates or edits marks. Audited. No trainer edit window | BQ-16 (changed) | Programme admins are not scoped to programmes today (BQ-29 open) |
| AP-E | Assignments are reviewed by administrators and by trainers assigned to the participant's programme or cohort; no self-review; revoking the assignment removes the right; attempts stay immutable; unlimited resubmission | BQ-17 (changed) | |
| AP-F | Access follows actual assignments: trainers see only their programmes, cohorts, sessions and participants; assistants only their session information; volunteers only their duty. Indigenous trainers need recorded certification; revocation or expiry stops future duties and keeps history; "government teacher from Ladakh" is a warning, not a block. RTT trainers may open the learning material of the sessions they are assigned to teach | BQ-13, BQ-14, BQ-18, BQ-40 | |
| AP-G | Consent forms are private and locked once received or verified; no self-approval; withdrawal and erasure audited. Target retention: the original is deleted 90 days after participation ends (completion or withdrawal); only essential administrative information is kept | BQ-24 | **Legal gate:** automatic or bulk deletion stays disabled until GML's formal retention policy and a privacy/legal review approve it. Exporting to a spreadsheet does not remove privacy obligations |
| AP-H | ASCEND designation is free text (Headmaster, ZEO, ZRP, Principal, DIET Coordinator, ...); existing values are kept; institution or school stays optional | BQ-23 (designation changed; "NA to all" approved) | State/UT scope and RTT picker filtering not decided |
| AP-I | Administrators onboard many participant logins at once (for example a CSV): validation, duplicate detection, matching and linking, enrolment, a report, audit, safe re-upload, secure activation. No plaintext passwords in exports, logs or reports. People without e-mail keep profiles without a login | BQ-39, BQ-22 | |
| AP-J | Completion is recognised automatically when a participant meets the programme's configured requirements. ASCEND starting rule: all mandatory phases completed, at least 80% attendance at required sessions, all mandatory assignments submitted and approved, nothing required outstanding. RTT supports completion of a defined cycle or pathway, and teachers stay eligible for later cycles. Requirements are explicit and configurable; nothing is completed automatically where requirements are not defined; the admin action stays as an override with a reason and audit; nobody completes their own enrolment; completion is not certification | BQ-25 (changed) | |
| AP-K | English is the primary language; learning materials and consent wording are in English; working Hindi and Bhoti support stays, but is not claimed as reviewed until GML's reviewer (Tashi) checks it | — | |
| AP-L | The Programmes panel stays on the administrator's Home; Home, cohort pages and downloads give the same figures | — | |
| AP-M | Unsubmitted lesson-plan drafts are private to their author, as the screen promises; authorised staff see them after submission | BQ-31 | |

## Earlier proposals (superseded or settled by the table above)

Kept for the record. The owner answer column points to the approval that settles each one.

| BQ | Question | Proposed default | Owner answer |
|---|---|---|---|
| BQ-02/03 | Is every teacher an RTT participant? Do intake cohorts exist? | Every active `teachers` row is enrolled in the default cohort `RTT-ALL`; inactive teachers become `withdrawn`. No intake cohorts until GML defines them | Approved with changes: AP-A |
| BQ-05 | Posting years | Calendar years. A shared transfer year (2023–2023, then 2023–) is allowed. A grid or CSV school edit counts as a transfer with years assumed and badged. Earliest year is 1970 | Approved: AP-B |
| BQ-09 | After a transfer, keep RTT content started elsewhere? | No: content follows the current place, as today. All history stays visible on the profile | Changed: AP-B (started learning stays open) |
| BQ-13 | Volunteer capabilities | Exactly the duty assigned (trainer, assistant, observer or support). No volunteer-only capability | Approved: AP-F |
| BQ-14 | Trainer scope | The cohort, or the whole programme when no cohort is set. Trainers see the cohort roster through the restricted projection. One duty per person per session | Approved: AP-F |
| BQ-16 | Who marks attendance; edit window | Trainers, including indigenous trainers. Assistants are read-only. Seven days after the session; admins any time | Changed: AP-D (administrators only) |
| BQ-17 | Who reviews submissions | Admins in the MVP. Trainer review stays off until approved. "Changes requested" allows resubmission with no limit | Changed: AP-E (administrators and assigned trainers) |
| BQ-18 | Certification rules | Awarded by programme or super admins. No expiry unless `valid_until` is set. Evidence optional. Revocation removes future session duties only. "Government teacher from Ladakh" is a warning, not a block | Approved: AP-F |
| BQ-20 | Inactive teacher or mentor record, but live duties | Deny only that record's surfaces. Lock the whole login only when no live grant remains | Approved: AP-C |
| BQ-22 | No email | Anyone who signs in needs an email (BD-1). People without one can have a profile and enrolment, but cannot be allocated as staff until they have a login | Approved: AP-I |
| BQ-23 | ASCEND profile semantics | "NA to all" means institution is optional for everyone. Designation is a controlled list (ZEO, ZRP, Principal, Headmaster, DIET staff, Other + text). State/UT is a national list, with RTT views filtered to partner geography. ZEO and ZRP may attach to a zone with no school | Designation changed to free text; institution optional approved: AP-H |
| BQ-24 | Consent | Flag only, not blocking. Per programme. PDF, JPEG or PNG up to 9 MiB. Viewers are the participant and admins. Erasure follows the runbook. Retention period: **needs legal review (DPDP Act 2023)** | Retention set as target policy, behind a legal gate: AP-G |
| BQ-25 | Completion criteria | An admin records completion, with indicators shown. No automatic rule | Changed: AP-J (automatic, configurable) |

**BQ-20 and the WhatsApp webhook.** Built as approved (AP-C): one rule, `effectiveRole` (`apps/web/src/lib/training/access.ts`), decides what a login is now, for `auth()`, sign-in and the WhatsApp sender lookup (`resolveSender`). A teacher or mentor whose own record is inactive acts as `member` while a programme role not over or an active ASCEND participant profile (any enrolment status) remains, and is locked when none does; a `member` is locked only once every responsibility she held has ended (a new login, or one whose only role starts later, stays open). A responsibility ends when the role is revoked, passes `valid_to` or loses its certification (an indigenous trainer), or when the profile is deactivated; a deleted `programme_staff` row or ASCEND profile counts as never held, so deleting a member's only role leaves her login open. On WhatsApp a kept login is a sender with role `member` (credited, the clip attached to nothing) and a locked login is no sender (uncredited; the clip is kept as a generic video, admin-and-sender only, as for an unknown number).

The other BQs (`plan.md` §H.2) do not block the MVP; the defaults in `plan.md` apply until answered.
