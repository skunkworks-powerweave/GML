# 173 — Guided tours, UAT feedback, user guides, remote UAT

## Why
Teachers, participants, mentors, observers and administrators must be able to learn and test GML
on their own, from another place, without a developer beside them.

## What
- A welcome card at first sign-in (start now or later), per role.
- A short tour for every signed-in screen, from Help (the `?` button); plain help on the public screens.
- Continue, replay a page tour, restart the introduction. en, hi and bo (hi and bo are drafts).
- UAT only: "Report a problem" in Help, a super-admin CSV of the reports, PDF guides to download.
- UAT only: a gateway so invited testers can reach the local app through ngrok.

## Rules
- A tour only reads the page. It never submits, marks, approves, consents, downloads or deletes, and
  it gives no role anything it could not already open.
- Feedback keeps the screen's route, role, time, version, device kind, test number and the typed
  comment. No address, form content, consent text, answers or screenshots.
- UAT features are off unless their environment variables are set. No database change.

## Not in this spec
Production deployment, a feedback table, native review of hi and bo.
