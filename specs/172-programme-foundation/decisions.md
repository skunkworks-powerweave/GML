# Decisions 172

## Confirmed by the owner

| ID | Decision | Date |
|---|---|---|
| BD-1 | Trainers, assistant and indigenous trainers, training observers, volunteers and ASCEND participants all sign in | 17 Oct 2026 |
| BD-2 | Posting history in years only; the current posting is open-ended | 17 Oct 2026 |
| BD-3 | ASCEND v1 is tracking only | 17 Oct 2026 |
| BD-4 | Indigenous-trainer certification is recorded and required before assignment | 17 Oct 2026 |
| — | Execute the master plan (`plan.md`): Phase 0, then R1–R7, with ADR-01 to ADR-28 as written | 17 Oct 2026 |

## MVP-blocking business questions: PROPOSED defaults, not yet approved

These are proposals. Code is built so that each default lives in one place and can change. **None is an approved policy until the owner signs it off here.**

| BQ | Question | Proposed default | Owner answer |
|---|---|---|---|
| BQ-02/03 | Is every teacher an RTT participant? Do intake cohorts exist? | Every active `teachers` row is enrolled in the default cohort `RTT-ALL`; inactive teachers become `withdrawn`. No intake cohorts until GML defines them | — |
| BQ-05 | Posting years | Calendar years. A shared transfer year (2023–2023, then 2023–) is allowed. A grid or CSV school edit counts as a transfer with years assumed and badged. Earliest year is 1970 | — |
| BQ-09 | After a transfer, keep RTT content started elsewhere? | No: content follows the current place, as today. All history stays visible on the profile | — |
| BQ-13 | Volunteer capabilities | Exactly the duty assigned (trainer, assistant, observer or support). No volunteer-only capability | — |
| BQ-14 | Trainer scope | The cohort, or the whole programme when no cohort is set. Trainers see the cohort roster through the restricted projection. One duty per person per session | — |
| BQ-16 | Who marks attendance; edit window | Trainers, including indigenous trainers. Assistants are read-only. Seven days after the session; admins any time | — |
| BQ-17 | Who reviews submissions | Admins in the MVP. Trainer review stays off until approved. "Changes requested" allows resubmission with no limit | — |
| BQ-18 | Certification rules | Awarded by programme or super admins. No expiry unless `valid_until` is set. Evidence optional. Revocation removes future session duties only. "Government teacher from Ladakh" is a warning, not a block | — |
| BQ-20 | Inactive teacher or mentor record, but live duties | Deny only that record's surfaces. Lock the whole login only when no live grant remains | — |
| BQ-22 | No email | Anyone who signs in needs an email (BD-1). People without one can have a profile and enrolment, but cannot be allocated as staff until they have a login | — |
| BQ-23 | ASCEND profile semantics | "NA to all" means institution is optional for everyone. Designation is a controlled list (ZEO, ZRP, Principal, Headmaster, DIET staff, Other + text). State/UT is a national list, with RTT views filtered to partner geography. ZEO and ZRP may attach to a zone with no school | — |
| BQ-24 | Consent | Flag only, not blocking. Per programme. PDF, JPEG or PNG up to 9 MiB. Viewers are the participant and admins. Erasure follows the runbook. Retention period: **needs legal review (DPDP Act 2023)** | — |
| BQ-25 | Completion criteria | An admin records completion, with indicators shown. No automatic rule | — |

The other BQs (`plan.md` §H.2) do not block the MVP; the defaults in `plan.md` apply until answered.
