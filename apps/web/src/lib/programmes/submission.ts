// One assignment attempt as its reviewer reads it (spec 172, AS-12 and AP-E):
// the task, who, the answer, the link, the files, and the earlier attempts at
// the same task with their feedback. Read for the admin page
// (/admin/programmes/submissions/[id]) and for a reviewing trainer's request
// page (/approvals/[id]), so it holds nothing an administrator alone may see:
// the participant's name is its only personal field -- no school, phone or
// e-mail. Who may read it is the caller's check.
//
// A block private in the version answered OR in the one her cohort has today is
// private: its answer is left out here, so it reaches no page, payload or app.
//
// db is a parameter so the behaviour suite runs this directly.

import { and, asc, eq, sql } from "drizzle-orm";
import { ascendParticipants, assignmentSubmissionFiles, assignmentSubmissions, assignments, files, programmeEnrolments, teachers, workbookReleases } from "@gml/db/schema";
import { fieldsOf, isQuestion, visibleBlocks, type Activity, type Answers, type Block } from "@gml/shared/workbook";
import { recordAuditDedup } from "../audit";
import { currentConsent } from "../mel/survey";
import type { Db } from "../visibility";
import { definitionsOf } from "../workbook/access";

export type SubmissionForReview = NonNullable<Awaited<ReturnType<typeof submissionForReview>>>;

/** The questions of a definition only: an answer is read beside its question, and the content keeps its own access. */
export const questionsOnly = (a: Activity): Activity => ({
  ...a,
  parts: a.parts.map((p) => ({ ...p, blocks: p.blocks.filter(isQuestion) })),
});

const blocksOf = (a: Activity) => a.parts.flatMap((p) => p.blocks);
/** A block that takes something from her that a reviewer may read: a question, or the upload box. */
const takes = (b: Block) => isQuestion(b) || b.type === "upload";

/**
 * What anybody but its author may read of work answered on `answered` while her cohort has `released`: the questions
 * and the answers to those she was shown, nothing else of the content. A note box in either version makes its block
 * private. `readable` false (all of it is private): there is nothing to review, only to acknowledge.
 */
export function forReader(answered: Activity, released: Activity, answers: Answers) {
  const secret = new Set([...blocksOf(answered), ...blocksOf(released)].filter((b) => b.type === "note").map((b) => b.id));
  const open = (b: Block) => takes(b) && !secret.has(b.id);
  const shown = new Set(blocksOf(released).some(open) ? visibleBlocks(answered, answers).filter(open).map((b) => b.id) : []);
  const only = (keep: (b: Block) => boolean): Activity => ({ ...answered, parts: answered.parts.map((p) => ({ ...p, blocks: p.blocks.filter(keep) })) });
  const keys = new Set(fieldsOf(only((b) => shown.has(b.id) && isQuestion(b))).map((f) => f.key));
  return {
    // A question she was not shown stays, for the page to leave out by the same rule -- unless what decided it is
    // private and is not sent: then it is settled here, and the condition goes with it.
    version: only((b) => shown.size > 0 && isQuestion(b) && open(b) && (shown.has(b.id) || !secret.has(b.showIf?.block ?? ""))),
    answers: Object.fromEntries(Object.entries(answers).filter(([k]) => keys.has(k))) as Answers,
    privateParts: secret.size > 0,
    readable: shown.size > 0,
  };
}

/** True when `id` is a sent workbook attempt whose author's consent no longer stands: nobody but her reads it, or words about it. */
export async function answersWithheld(db: Db, id: string): Promise<boolean> {
  const [s] = await db
    .select({ versionId: assignmentSubmissions.activityVersionId, participantId: programmeEnrolments.ascendParticipantId })
    .from(assignmentSubmissions)
    .innerJoin(programmeEnrolments, eq(programmeEnrolments.id, assignmentSubmissions.enrolmentId))
    .where(eq(assignmentSubmissions.id, id));
  return Boolean(s?.versionId) && !(s!.participantId && (await currentConsent(db, s!.participantId, false)));
}

/**
 * The attempt `id` with its files and its earlier attempts, oldest first; null when there is none, and for a workbook
 * attempt not yet sent (spec 174: unsent answers are their author's alone). A sent one has `answers` and `version`
 * (`forReader`), or `withheld` when her consent no longer stands: what she sent is kept, and shown to nobody but her.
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
  const plain = { ...attempt, activityId: null as string | null, version: null as Activity | null, answers: null as Answers | null, privateParts: false, readable: true };
  if (!versionId) return { ...plain, withheld: false, evidence, earlier };
  const [release] = await db
    .select({ activityId: workbookReleases.activityId, versionId: workbookReleases.versionId })
    .from(workbookReleases)
    .where(eq(workbookReleases.assignmentId, s.assignmentId));
  const activityId = release!.activityId;
  const withheld = !(participantId && (await currentConsent(db, participantId, false)));
  // Without the words of earlier reviews: they can quote an answer.
  if (withheld) return { ...plain, activityId, withheld, evidence: [], earlier: earlier.map((e) => ({ ...e, feedback: null })) };
  const definitions = await definitionsOf(db, [versionId, release!.versionId]);
  const read = forReader(definitions.get(versionId)!, definitions.get(release!.versionId)!, answers as Answers);
  return { ...plain, ...read, activityId, withheld, evidence: read.readable ? evidence : [], earlier };
}

/**
 * Who read whose attempt, never a word of it. Called by every screen that shows one, the phone's too.
 * `userId`: the phone's reader, who has no session cookie to be looked up by.
 */
export async function recordAnswersRead(s: SubmissionForReview, userId?: string) {
  if (s.withheld || !(s.body || s.linkUrl || s.evidence.length || (s.answers && s.readable))) return;
  await recordAuditDedup({
    action: "assignment.answers_read",
    userId,
    entityType: "assignment_submission",
    entityId: s.id,
    metadata: { enrolmentId: s.enrolmentId },
    dedupKey: `answers:${s.id}`,
    // shortcut: a second opening within a minute is not a second row (a page drawn twice is one opening).
    ttlSeconds: 60,
  });
}
