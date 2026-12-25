// Who reviews an assignment attempt besides the administrators (spec 172, AP-E;
// plan decision 7.5).
//
// A trainer or an indigenous trainer reviews the attempts of her programme --
// or of her cohort, when the role names one -- once an administrator has ticked
// "Reviews submissions" on that role (programme_staff.reviews_submissions,
// default off). The scope is the attempt's ENROLMENT: a programme-wide task is
// reviewed per cohort by that cohort's trainers. Never a draft, and never her
// own attempt (her participant login, or she sent it).
//
// Read on every request from programme_staff, never from the token: revoking
// or ending the role, or unticking the flag, removes the right on the next
// request. A session duty grants nothing here. Only the role decides: never
// the designation, never the engagement (tests/governance/test_184).
//
// The queue, the request page, the decision, the badge, the evidence route and
// the notifications all derive from the one predicate below (reviewable).
// ASCEND (cycle 1) is narrower: a role without a named cohort opens nothing,
// and a participant who left the programme is seen by no trainer any more.
// No "server-only": db is a parameter so the behaviour suite runs this directly.

import { and, eq, exists, inArray, isNotNull, isNull, ne, notInArray, or, sql, type AnyColumn, type SQL } from "drizzle-orm";
import { ascendParticipants, ASCEND_PROGRAMME_ID, assignmentSubmissions, programmeEnrolments, programmeStaff, teachers, users } from "@gml/db/schema";
import type { DbOrTx } from "../approvals/types";
import { roleLiveToday } from "../training/access";

/** Live trainer / indigenous-trainer roles of `reviewer` (a user id, or a users column) that review submissions. */
export const reviewerRole = (reviewer: string | AnyColumn) =>
  and(
    or(ne(programmeStaff.programmeId, ASCEND_PROGRAMME_ID), isNotNull(programmeStaff.cohortId)),
    eq(programmeStaff.userId, reviewer),
    eq(programmeStaff.reviewsSubmissions, true),
    inArray(programmeStaff.staffRole, ["trainer", "indigenous_trainer"]),
    roleLiveToday,
  );

/** The attempts `reviewer` may review, as a select of assignment_submissions.id, narrowed by `extra`. */
function reviewable(db: DbOrTx, reviewer: string | AnyColumn, extra?: SQL) {
  return db
    .select({ id: assignmentSubmissions.id })
    .from(assignmentSubmissions)
    .innerJoin(programmeEnrolments, eq(programmeEnrolments.id, assignmentSubmissions.enrolmentId))
    .leftJoin(teachers, eq(teachers.id, programmeEnrolments.teacherId))
    .leftJoin(ascendParticipants, eq(ascendParticipants.id, programmeEnrolments.ascendParticipantId))
    .where(
      and(
        ne(assignmentSubmissions.status, "draft"),
        or(ne(programmeEnrolments.programmeId, ASCEND_PROGRAMME_ID), notInArray(programmeEnrolments.status, ["withdrawn", "not_completed"])),
        sql`coalesce(${ascendParticipants.userId}, ${teachers.userId}) IS DISTINCT FROM ${reviewer}`,
        sql`${assignmentSubmissions.submittedByUserId} IS DISTINCT FROM ${reviewer}`,
        // shortcut: a correlated EXISTS per attempt; fine at thousands of attempts. Index
        // programme_enrolments(programme_id, cohort_id) if the queue slows.
        exists(
          db
            .select({ one: sql`1` })
            .from(programmeStaff)
            .where(
              and(
                reviewerRole(reviewer),
                eq(programmeStaff.programmeId, programmeEnrolments.programmeId),
                or(isNull(programmeStaff.cohortId), eq(programmeStaff.cohortId, programmeEnrolments.cohortId)),
              ),
            ),
        ),
        extra,
      ),
    );
}

/**
 * Whether `userId` holds a live reviewing role anywhere. With `lock`, inside a
 * decision's transaction, every such role is taken FOR SHARE, so a concurrent
 * revoke (or end, or unticking) waits for the decision, or the decision reads
 * the revoke and is refused.
 */
export async function isReviewer(db: DbOrTx, userId: string, opts: { lock?: boolean } = {}): Promise<boolean> {
  const roles = db.select({ id: programmeStaff.id }).from(programmeStaff).where(reviewerRole(userId));
  return (await (opts.lock ? roles.for("share") : roles.limit(1))).length > 0;
}

/** Subquery of the assignment_submissions ids `userId` may review (see the header). */
export function reviewableSubmissionIds(db: DbOrTx, userId: string) {
  return reviewable(db, userId);
}

/** May `userId` review the attempt `submissionId`? */
export async function mayReviewSubmission(db: DbOrTx, userId: string, submissionId: string): Promise<boolean> {
  return (await reviewable(db, userId, eq(assignmentSubmissions.id, submissionId)).limit(1)).length > 0;
}

/** The active logins that may review `submissionId`, for its notifications. */
export async function reviewersOf(db: DbOrTx, submissionId: string): Promise<string[]> {
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.active, true), exists(reviewable(db, users.id, eq(assignmentSubmissions.id, submissionId)))));
  return rows.map((r) => r.id);
}
