// Approval handler for assignment_submission items: one attempt at an
// assignment (spec 172, AS-12; ADR-14). See ../types.ts for the contract.
//
//   submit    the attempt's own participant, while it is a draft with an
//             answer, a link or a file, of a task that needs review. The
//             draft becomes submitted INSIDE the approval's transaction
//             (onSubmit), so an attempt is never submitted without its review
//             request, and a second tab's submit finds no draft.
//   decide    programme admins and super admins (who else reviews -- the
//             cohort's trainers -- waits on BQ-17, AS-13)
//   decision  approved, changes requested (she starts the next attempt) or
//             rejected; the attempt is closed with the reviewer and the
//             comment as its feedback, and never changes again (_post/021)
//   audit     approval.submitted / approval.decided inside the transaction
//             (a compliance record)

import { and, eq, inArray, sql } from "drizzle-orm";
import { approvals, ascendParticipants, assignmentSubmissions, assignments, programmeEnrolments, teachers } from "@gml/db/schema";
import { ownAttempt } from "@/lib/assignments";
import type { ApprovalHandler, ItemSummary } from "../types";

export const assignmentSubmissionHandler: ApprovalHandler = {
  type: "assignment_submission",
  deciderRoles: ["programme_admin", "super_admin"],
  auditInTransaction: true,

  async canSubmit(db, actor, itemId) {
    const attempt = await ownAttempt(db as never, actor.id, itemId);
    return (
      !!attempt &&
      attempt.status === "draft" &&
      attempt.enrolmentOpen &&
      attempt.requiresReview &&
      (!!attempt.body?.trim() || !!attempt.linkUrl || attempt.files > 0)
    );
  },

  async onSubmit(tx, itemId) {
    const [moved] = await tx
      .update(assignmentSubmissions)
      .set({
        status: "submitted",
        submittedAt: new Date(),
        submittedByUserId: sql`(SELECT ${approvals.submittedByUserId} FROM ${approvals}
                                 WHERE ${approvals.itemType} = 'assignment_submission' AND ${approvals.itemId} = ${itemId} AND ${approvals.status} = 'pending')`,
        updatedAt: new Date(),
      })
      .where(and(eq(assignmentSubmissions.id, itemId), eq(assignmentSubmissions.status, "draft")))
      .returning({ id: assignmentSubmissions.id });
    // Submitted from another tab meanwhile: roll the request back.
    if (!moved) throw Object.assign(new Error("assignment attempt is no longer a draft"), { code: "23505" });
  },

  async onDecision(tx, itemId, decision, { actor, comment }) {
    await tx
      .update(assignmentSubmissions)
      .set({ status: decision, decidedAt: new Date(), decidedByUserId: actor.id, feedback: comment, updatedAt: new Date() })
      .where(and(eq(assignmentSubmissions.id, itemId), eq(assignmentSubmissions.status, "submitted")));
  },

  async describe(db, itemIds) {
    const out = new Map<string, ItemSummary>();
    if (itemIds.length === 0) return out;
    const rows = await db
      .select({
        id: assignmentSubmissions.id,
        attempt: assignmentSubmissions.attempt,
        title: assignments.title,
        who: sql<string | null>`coalesce(${ascendParticipants.fullName}, ${teachers.fullName})`,
      })
      .from(assignmentSubmissions)
      .innerJoin(assignments, eq(assignments.id, assignmentSubmissions.assignmentId))
      .innerJoin(programmeEnrolments, eq(programmeEnrolments.id, assignmentSubmissions.enrolmentId))
      .leftJoin(ascendParticipants, eq(ascendParticipants.id, programmeEnrolments.ascendParticipantId))
      .leftJoin(teachers, eq(teachers.id, programmeEnrolments.teacherId))
      .where(inArray(assignmentSubmissions.id, itemIds));
    for (const r of rows) {
      out.set(r.id, {
        title: `${r.title} · #${r.attempt}`,
        subtitle: r.who ?? undefined,
        href: `/admin/programmes/submissions/${r.id}`,
      });
    }
    return out;
  },
};

