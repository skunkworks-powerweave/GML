// One assignment attempt as its reviewer reads it (spec 172, AS-12 and AP-E):
// the task, who, the answer, the link, the files, and the earlier attempts at
// the same task with their feedback. Read for the admin page
// (/admin/programmes/submissions/[id]) and for a reviewing trainer's request
// page (/approvals/[id]), so it holds nothing an administrator alone may see:
// the participant's name is its only personal field -- no school, phone or
// e-mail. Who may read it is the caller's check.
//
// db is a parameter so the behaviour suite runs this directly.

import { and, asc, eq, sql } from "drizzle-orm";
import { ascendParticipants, assignmentSubmissionFiles, assignmentSubmissions, assignments, files, programmeEnrolments, teachers } from "@gml/db/schema";
import type { Db } from "../visibility";

export type SubmissionForReview = NonNullable<Awaited<ReturnType<typeof submissionForReview>>>;

/** The attempt `id` with its files and its earlier attempts, oldest first; null when there is none. */
export async function submissionForReview(db: Db, id: string) {
  const [s] = await db
    .select({
      id: assignmentSubmissions.id,
      assignmentId: assignmentSubmissions.assignmentId,
      enrolmentId: assignmentSubmissions.enrolmentId,
      attempt: assignmentSubmissions.attempt,
      status: assignmentSubmissions.status,
      body: assignmentSubmissions.body,
      linkUrl: assignmentSubmissions.linkUrl,
      submittedAt: assignmentSubmissions.submittedAt,
      title: assignments.title,
      instructions: assignments.instructions,
      who: sql<string | null>`coalesce(${ascendParticipants.fullName}, ${teachers.fullName})`,
    })
    .from(assignmentSubmissions)
    .innerJoin(assignments, eq(assignments.id, assignmentSubmissions.assignmentId))
    .innerJoin(programmeEnrolments, eq(programmeEnrolments.id, assignmentSubmissions.enrolmentId))
    .leftJoin(ascendParticipants, eq(ascendParticipants.id, programmeEnrolments.ascendParticipantId))
    .leftJoin(teachers, eq(teachers.id, programmeEnrolments.teacherId))
    .where(eq(assignmentSubmissions.id, id))
    .limit(1);
  if (!s) return null;
  const [evidence, earlier] = await Promise.all([
    db
      .select({ id: files.id, name: files.originalFilename, type: files.mimeType })
      .from(assignmentSubmissionFiles)
      .innerJoin(files, eq(files.id, assignmentSubmissionFiles.fileId))
      .where(eq(assignmentSubmissionFiles.submissionId, id))
      .orderBy(asc(assignmentSubmissionFiles.createdAt)),
    db
      .select({ id: assignmentSubmissions.id, attempt: assignmentSubmissions.attempt, status: assignmentSubmissions.status, feedback: assignmentSubmissions.feedback })
      .from(assignmentSubmissions)
      .where(and(eq(assignmentSubmissions.assignmentId, s.assignmentId), eq(assignmentSubmissions.enrolmentId, s.enrolmentId), sql`${assignmentSubmissions.attempt} < ${s.attempt}`))
      .orderBy(asc(assignmentSubmissions.attempt)),
  ]);
  return { ...s, evidence, earlier };
}
