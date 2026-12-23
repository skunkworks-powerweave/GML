// My Record: one person's own professional-development record, drawn together from records that
// already exist and that she is already allowed to read:
//
//   learning     her lesson and reading ticks, quizzes and SCORM per RTT subject (lib/rtt/progress.ts,
//                inside her rttScope), attendance of the sessions she was marked at
//   assessments  her own quiz attempts
//   programmes   her ASCEND enrolments, with her attendance and phases (lib/programmes/progress.ts), and the
//                assignments she has handed in
//   workbook     the ASCEND workbook activities she has finished (lib/workbook/state.ts)
//   mentorship   her mentor and her meetings   (ONLY with the Mentorship section open)
//   observation  her classroom-observation cycles and their lifecycle   (ONLY with the Observation section open)
//
// Nothing here takes a person from a request: everything is keyed to the signed-in login. The two
// gated sections are returned as "locked" without a section grant, so a locked section leaks not
// even a count. No score, rank or blended percentage is produced: a count is shown as a count.
// MEL (consent, questionnaires) is not part of this page: its tasks stay on /programmes.

import { and, asc, desc, eq, sql } from "drizzle-orm";
import { ascendParticipants, assignmentSubmissions, assignments, mentorMeetings, mentorPairings, mentors, programmeEnrolments, quizSubmissions, quizzes } from "@gml/db/schema";
import { ownEnrolmentWhere } from "@/lib/assignments";
import { ownCycles, type OwnCycle } from "@/lib/observation/timeline";
import { rollUp } from "@/lib/learning/progress";
import { participantProgress, type EnrolmentProgress } from "@/lib/programmes/progress";
import { progressBySubject, type SubjectProgressRow } from "@/lib/rtt/progress";
import { rttScope } from "@/lib/rtt/scope";
import { finishedActivities, type FinishedActivity } from "@/lib/workbook/state";
import { activeGrant, teacherIdFor, type Actor, type Db } from "@/lib/visibility";

export type RecordQuiz = { quizId: string; title: string; attempts: number; passed: boolean; lastAt: Date };
export type RecordAssignment = { id: string; title: string; status: string; at: Date };
export type RecordMentoring = { pairingId: string; mentor: string; since: Date; held: number; lastHeld: Date | null };

export type MyRecord = {
  hasTeacher: boolean;
  learning: { subjects: SubjectProgressRow[]; roll: ReturnType<typeof rollUp> } | null;
  quizzes: RecordQuiz[];
  /** Her results at programme quizzes (ASCEND assessments): not among the quizzes above. */
  assessments: RecordQuiz[];
  programmes: EnrolmentProgress[];
  workbook: FinishedActivity[];
  assignments: RecordAssignment[];
  /** "locked": the section password is not open; null: she has no teacher record. */
  mentorship: "locked" | RecordMentoring[] | null;
  observation: "locked" | OwnCycle[] | null;
};

async function ownQuizzes(db: Db, userId: string): Promise<{ quizzes: RecordQuiz[]; assessments: RecordQuiz[] }> {
  const rows = await db
    .select({
      quizId: quizzes.id,
      title: quizzes.title,
      programmeId: quizzes.programmeId,
      attempts: sql<number>`count(*)::int`,
      passed: sql<boolean>`bool_or(${quizSubmissions.passed})`,
      lastAt: sql<Date>`max(${quizSubmissions.submittedAt})`,
    })
    .from(quizSubmissions)
    .innerJoin(quizzes, eq(quizzes.id, quizSubmissions.quizId))
    .where(eq(quizSubmissions.userId, userId))
    .groupBy(quizzes.id)
    .orderBy(desc(sql`max(${quizSubmissions.submittedAt})`), asc(quizzes.title));
  const listed = (programme: boolean) =>
    rows.filter((r) => Boolean(r.programmeId) === programme).map(({ programmeId: _, ...r }) => ({ ...r, lastAt: new Date(r.lastAt) }));
  return { quizzes: listed(false), assessments: listed(true) };
}

async function ownAssignments(db: Db, userId: string): Promise<RecordAssignment[]> {
  const rows = await db
    .select({ id: assignmentSubmissions.id, title: assignments.title, status: assignmentSubmissions.status, at: sql<Date>`coalesce(${assignmentSubmissions.decidedAt}, ${assignmentSubmissions.submittedAt}, ${assignmentSubmissions.createdAt})` })
    .from(assignmentSubmissions)
    .innerJoin(programmeEnrolments, eq(programmeEnrolments.id, assignmentSubmissions.enrolmentId))
    .innerJoin(assignments, eq(assignments.id, assignmentSubmissions.assignmentId))
    .where(ownEnrolmentWhere(userId))
    .orderBy(desc(sql`coalesce(${assignmentSubmissions.decidedAt}, ${assignmentSubmissions.submittedAt}, ${assignmentSubmissions.createdAt})`), asc(assignmentSubmissions.id))
    .limit(30);
  return rows.map((r) => ({ ...r, at: new Date(r.at) }));
}

async function ownMentoring(db: Db, teacherId: string): Promise<RecordMentoring[]> {
  const rows = await db
    .select({
      pairingId: mentorPairings.id,
      mentor: mentors.name,
      since: mentorPairings.startedAt,
      held: sql<number>`(SELECT count(*)::int FROM ${mentorMeetings} WHERE ${mentorMeetings.pairingId} = ${mentorPairings.id} AND ${mentorMeetings.status} = 'held')`,
      lastHeld: sql<Date | null>`(SELECT max(${mentorMeetings.scheduledAt}) FROM ${mentorMeetings} WHERE ${mentorMeetings.pairingId} = ${mentorPairings.id} AND ${mentorMeetings.status} = 'held')`,
    })
    .from(mentorPairings)
    .innerJoin(mentors, eq(mentors.id, mentorPairings.mentorId))
    .where(and(eq(mentorPairings.teacherId, teacherId), eq(mentorPairings.status, "active")))
    .orderBy(asc(mentorPairings.startedAt));
  return rows.map((r) => ({ ...r, since: new Date(r.since), lastHeld: r.lastHeld ? new Date(r.lastHeld) : null }));
}

/** The signed-in person's own record. Never takes another person's id. */
export async function myRecord(db: Db, actor: Actor, now = new Date()): Promise<MyRecord> {
  const teacherId = await teacherIdFor(db, actor);

  let learning: MyRecord["learning"] = null;
  if (teacherId) {
    // As a teacher, whatever other duty she holds: her own place and the subjects she has started, never the staff view of the whole programme.
    const scope = await rttScope(db, { id: actor.id, role: "teacher" });
    const subjects = await progressBySubject(db, actor.id, scope.subjectWhere);
    learning = { subjects, roll: rollUp(subjects) };
  }

  const [participant] = await db.select({ id: ascendParticipants.id }).from(ascendParticipants).where(and(eq(ascendParticipants.userId, actor.id), eq(ascendParticipants.active, true))).limit(1);
  const [qz, programmes, asg, workbook] = await Promise.all([
    ownQuizzes(db, actor.id),
    participant ? participantProgress(db, participant.id, now) : Promise.resolve([] as EnrolmentProgress[]),
    ownAssignments(db, actor.id),
    finishedActivities(db, actor.id),
  ]);

  let mentorship: MyRecord["mentorship"] = null;
  let observation: MyRecord["observation"] = null;
  if (teacherId) {
    mentorship = (await activeGrant(db, actor.id, "mentorship")) ? await ownMentoring(db, teacherId) : "locked";
    observation = (await activeGrant(db, actor.id, "observation")) ? await ownCycles(db, teacherId) : "locked";
  }
  return { hasTeacher: !!teacherId, learning, ...qz, programmes, workbook, assignments: asg, mentorship, observation };
}
