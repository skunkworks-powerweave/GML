# 174 — ASCEND interactive workbook

## Why
ASCEND participants use a printed workbook. They need it on screen: read or watch, think, write, save,
come back later, submit, and see what is done. Administrators need correct progress without collecting paper.

## Decision BD-3b (23 December 2026, replaces BD-3 for learning content)
ASCEND may host approved workbook learning content, structured responses, private notes and progress inside
GML. Reflections and leadership answers are never scored, ranked or turned into profiles. Marked knowledge
checks are a separate, later decision. ASCEND never uses RTT subjects, and its attendance, consent and
monitoring rules are unchanged.

## What
- Modules and activities with published versions that never change.
- Release of one version to one cohort, with its own order, dates and way of finishing.
- Structured answers in the existing assignment attempt; review through the existing approvals queue.
- Private notes that only their author can read. Private saved copies of text that lost a conflict.
- Saving with a revision number, so two devices or two tabs never overwrite each other silently.
- Media with a rights record, captions, transcript and an offline permission.
- Progress for participants and administrators from one calculation.

## Rules
- One way to submit workbook work (`lib/workbook/submit.ts`). Every older route refuses it, and so does the database.
- Consent is checked inside the submission, by the existing rule (`lib/mel/consent-rule.ts`).
- A person who has started stays on their version. Publishing changes nothing for any cohort.
- Nothing is silently lost: hidden, conflicting or left-over answers go to the author's saved copies.
- No answer becomes a note, and no note becomes an answer.
- Notes, saved copies and unsubmitted drafts appear in no staff page, report, export or log.
- Certificate requirements do not change by themselves.
- Paused participants may read, save and submit. Withdrawn participants read only their own earlier work.
- The repository is public: no workbook, poster or article text and no real names in it.

## Access approved for local development (23 December 2026)
| | Who | What |
|---|---|---|
| A | Participants of the released cohort | Read released content |
| B | Programme and super administrators | Manage, publish, release, exempt |
| C | Trainers assigned to the cohort | Read published activities. Own switch, off by default |
| D | Existing reviewers | See submitted structured answers |
| E | Everyone who can sign in today | Sign in from the phone app, app routes only. Own switch, off by default |

## Not in this spec
Production release, scoring of reflections, leadership profiles, new cycles, real GML content.
