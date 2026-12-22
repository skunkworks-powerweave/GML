// A participant's assignment attempts (spec 172, R6: AS-11; ADR-14).
//
// One row per attempt (assignment_submissions). She starts an attempt (a
// draft), writes her answer and/or a link and adds files (/api/documents,
// purpose=assignment), and submits it. A task that needs review goes to the
// approvals queue (item type assignment_submission: the handler moves the
// draft to submitted inside the approval's own transaction, so no attempt is
// ever submitted without its review request); one that does not is final at
// submitted. "Changes requested" closes the attempt; she starts the next.
// _post/021 holds the same rules for every writer.
//
// A task that belongs to a workbook activity (spec 174) is none of this: it is
// saved by lib/workbook/draft.ts and sent by lib/workbook/submit.ts, and every
// write here refuses it (_post/030 holds that too).
//
// Whose attempt: the login of the enrolment's participant -- her
// ascend_participants row, or the teachers row of an RTT or ASCEND teacher --
// either one active (BQ-20: a deactivated record has no tasks).
// db is a parameter so the behaviour suite runs this directly.

import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import {
  ascendParticipants,
  assignmentSubmissionFiles,
  assignmentSubmissions,
  assignments,
  programmeEnrolments,
  teachers,
} from "@gml/db/schema";
import { isWorkbookTask } from "@/admin/entities/assignments";
import { recordAuditTx } from "./audit";
import type { Actor, Db } from "./visibility";

/** The enrolment rows whose participant is `userId`'s login. */
export function ownEnrolmentWhere(userId: string) {
  return or(
    inArray(programmeEnrolments.ascendParticipantId, sql`(SELECT ${ascendParticipants.id} FROM ${ascendParticipants} WHERE ${ascendParticipants.userId} = ${userId} AND ${ascendParticipants.active})`),
    inArray(programmeEnrolments.teacherId, sql`(SELECT ${teachers.id} FROM ${teachers} WHERE ${teachers.userId} = ${userId} AND ${teachers.active})`),
  )!;
}

/** The attempt, if it is `userId`'s own. */
export async function ownAttempt(db: Db, userId: string, submissionId: string) {
  const [row] = await db
    .select({
      id: assignmentSubmissions.id,
      assignmentId: assignmentSubmissions.assignmentId,
      status: assignmentSubmissions.status,
      // Set only inside the transaction that sends workbook work, and kept once sent (_post/030).
      keyed: sql<boolean>`${assignmentSubmissions.submitKey} IS NOT NULL`,
      body: assignmentSubmissions.body,
      linkUrl: assignmentSubmissions.linkUrl,
      requiresReview: assignments.requiresReview,
      // A draft changes only while her enrolment is open (_post/021 holds the same).
      enrolmentOpen: sql<boolean>`${programmeEnrolments.status} IN ('active', 'paused')`,
      files: sql<number>`(SELECT count(*) FROM ${assignmentSubmissionFiles} f WHERE f.submission_id = ${assignmentSubmissions.id})::int`,
    })
    .from(assignmentSubmissions)
    .innerJoin(assignments, eq(assignments.id, assignmentSubmissions.assignmentId))
    .innerJoin(programmeEnrolments, eq(programmeEnrolments.id, assignmentSubmissions.enrolmentId))
    .where(and(eq(assignmentSubmissions.id, submissionId), ownEnrolmentWhere(userId)))
    .limit(1);
  return row ?? null;
}

export type AttemptError = "not_found" | "not_open" | "in_progress" | "not_draft" | "empty" | "invalid_link";

const code = (err: unknown) => (err as { code?: string; cause?: { code?: string } }).code ?? (err as { cause?: { code?: string } }).cause?.code;

/** Start her next attempt at `assignmentId`, as a draft. */
export async function startAttempt(db: Db, actor: Actor, assignmentId: string): Promise<{ ok: true; submissionId: string } | { ok: false; error: AttemptError }> {
  const [enrolment] = await db
    .select({ id: programmeEnrolments.id, programmeId: programmeEnrolments.programmeId })
    .from(programmeEnrolments)
    .innerJoin(assignments, eq(assignments.programmeId, programmeEnrolments.programmeId))
    .where(and(eq(assignments.id, assignmentId), ownEnrolmentWhere(actor.id), inArray(programmeEnrolments.status, ["active", "paused"])))
    .limit(1);
  if (!enrolment) return { ok: false, error: "not_found" };
  if (await isWorkbookTask(db, assignmentId)) return { ok: false, error: "not_open" };
  const [last] = await db
    .select({ attempt: assignmentSubmissions.attempt, status: assignmentSubmissions.status })
    .from(assignmentSubmissions)
    .where(and(eq(assignmentSubmissions.assignmentId, assignmentId), eq(assignmentSubmissions.enrolmentId, enrolment.id)))
    .orderBy(desc(assignmentSubmissions.attempt))
    .limit(1);
  if (last && (last.status === "draft" || last.status === "submitted")) return { ok: false, error: "in_progress" };
  try {
    const [row] = await db
      .insert(assignmentSubmissions)
      .values({ assignmentId, programmeId: enrolment.programmeId, enrolmentId: enrolment.id, attempt: (last?.attempt ?? 0) + 1 })
      .returning({ id: assignmentSubmissions.id });
    return { ok: true, submissionId: row!.id };
  } catch (err) {
    // 23505: an attempt is already open; 23514: _post/021 (not her cohort, a closed task, the last one was final).
    if (code(err) === "23505") return { ok: false, error: "in_progress" };
    if (code(err) === "23514") return { ok: false, error: "not_open" };
    throw err;
  }
}

/** A web link she may give: http(s) only, so nothing else ever becomes a clickable href. */
export function cleanLink(raw: string | null | undefined): string | null | "invalid" {
  const v = (raw ?? "").trim();
  if (!v) return null;
  try {
    const u = new URL(v);
    return (u.protocol === "https:" || u.protocol === "http:") && v.length <= 500 ? u.toString() : "invalid";
  } catch {
    return "invalid";
  }
}

/** Save her draft's answer and link. */
export async function saveDraft(db: Db, actor: Actor, submissionId: string, input: { body: string | null; linkUrl: string | null }) {
  const attempt = await ownAttempt(db, actor.id, submissionId);
  if (!attempt) return { ok: false as const, error: "not_found" as const };
  if (attempt.status !== "draft" || !attempt.enrolmentOpen || (await isWorkbookTask(db, attempt.assignmentId))) {
    return { ok: false as const, error: "not_draft" as const };
  }
  const link = cleanLink(input.linkUrl);
  if (link === "invalid") return { ok: false as const, error: "invalid_link" as const };
  await db
    .update(assignmentSubmissions)
    .set({ body: input.body?.trim().slice(0, 20_000) || null, linkUrl: link, updatedAt: new Date() })
    .where(and(eq(assignmentSubmissions.id, submissionId), eq(assignmentSubmissions.status, "draft")));
  return { ok: true as const };
}

/**
 * Submit an attempt at a task that needs no review (a reflection): final at
 * submitted, audited in the same transaction. A task that needs review is
 * submitted through the approvals queue instead (submitForApproval).
 */
export async function submitWithoutReview(db: Db, actor: Actor, submissionId: string) {
  const attempt = await ownAttempt(db, actor.id, submissionId);
  if (!attempt) return { ok: false as const, error: "not_found" as const };
  if (attempt.status !== "draft" || attempt.requiresReview || !attempt.enrolmentOpen || (await isWorkbookTask(db, attempt.assignmentId))) {
    return { ok: false as const, error: "not_draft" as const };
  }
  if (!attempt.body?.trim() && !attempt.linkUrl && attempt.files === 0) return { ok: false as const, error: "empty" as const };
  return db.transaction(async (tx) => {
    const [moved] = await tx
      .update(assignmentSubmissions)
      .set({ status: "submitted", submittedAt: new Date(), submittedByUserId: actor.id, updatedAt: new Date() })
      .where(and(eq(assignmentSubmissions.id, submissionId), eq(assignmentSubmissions.status, "draft")))
      .returning({ id: assignmentSubmissions.id });
    if (!moved) return { ok: false as const, error: "not_draft" as const };
    await recordAuditTx(tx, { action: "assignment.submitted", entityType: "assignment_submission", entityId: submissionId, userId: actor.id, metadata: { review: false } });
    return { ok: true as const };
  });
}
