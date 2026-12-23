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
import type { Activity, Answers } from "@gml/shared/workbook";
import { currentConsent } from "../mel/survey";
import type { Db } from "../visibility";
import { definitionsOf } from "../workbook/access";

export type SubmissionForReview = NonNullable<Awaited<ReturnType<typeof submissionForReview>>>;

/** The questions of a definition only: an answer is read beside its question, and the content keeps its own access. */
export const questionsOnly = (a: Activity): Activity => ({
  ...a,
  parts: a.parts.map((p) => ({ ...p, blocks: p.blocks.filter((b) => b.type === "choice" || b.type === "longText") })),
});

/**
 * The attempt `id` with its files and its earlier attempts, oldest first; null when there is none, and for a workbook
 * attempt not yet sent (spec 174: unsent answers are their author's alone). A sent one has `answers` and `version`,
 * or `withheld` when her consent no longer stands: what she sent is kept, and shown to nobody but her.
 */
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
      versionId: assignmentSubmissions.activityVersionId,
      answers: assignmentSubmissions.answers,
      title: assignments.title,
      instructions: assignments.instructions,
      participantId: programmeEnrolments.ascendParticipantId,
      who: sql<string | null>`coalesce(${ascendParticipants.fullName}, ${teachers.fullName})`,
    })
    .from(assignmentSubmissions)
    .innerJoin(assignments, eq(assignments.id, assignmentSubmissions.assignmentId))
    .innerJoin(programmeEnrolments, eq(programmeEnrolments.id, assignmentSubmissions.enrolmentId))
    .leftJoin(ascendParticipants, eq(ascendParticipants.id, programmeEnrolments.ascendParticipantId))
    .leftJoin(teachers, eq(teachers.id, programmeEnrolments.teacherId))
    .where(eq(assignmentSubmissions.id, id))
    .limit(1);
  if (!s || (s.versionId && s.status === "draft")) return null;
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
  const { versionId, answers, participantId, ...attempt } = s;
  const withheld = Boolean(versionId) && !(participantId && (await currentConsent(db, participantId, false)));
  if (withheld) return { ...attempt, withheld, version: null, answers: null, evidence: [], earlier };
  const version = versionId ? questionsOnly((await definitionsOf(db, [versionId])).get(versionId)!) : null;
  return { ...attempt, withheld, version, answers: version ? (answers as Answers) : null, evidence, earlier };
}
