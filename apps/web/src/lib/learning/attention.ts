// A mentor's "needs attention" list: her OWN active mentees, each with how far
// they are through the lessons they are shown and when they last did anything
// to learn (a lesson or reading ticked, a quiz submitted, a SCORM package
// committed), flagged when there is nothing in the last `idleDays` days or
// nothing ever.
//
// Her own mentees only (mentor_pairings, status active), the same people her
// /rtt/progress page lists. What is new to a mentor is the lesson and reading
// ticks (rtt_progress): /rtt/progress showed her quiz, SCORM and attendance
// results, never ticks. They are the mentee's own learning record, shown only
// as a count and a last-active date; nothing from assignments, observation or
// mentoring forms is read. The page is under /mentorship,
// so its layout asks for the mentorship section password; this function takes
// only a mentor's login and returns null for every other role.
//
// Test: tests/behaviour/mentor-attention.test.ts.

import { and, eq, sql } from "drizzle-orm";
import { mentorPairings, mentors, teachers } from "@gml/db/schema";
import { rollUp } from "@/lib/learning/progress";
import { progressBySubject } from "@/lib/rtt/progress";
import { rttScope } from "@/lib/rtt/scope";
import type { Actor, Db } from "@/lib/visibility";

export const IDLE_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;

export type MenteeFlag = "never_started" | "idle";
export type MenteeRow = {
  pairingId: string;
  teacherId: string;
  name: string;
  /** No login yet: nothing she does online can be seen, so no flag is raised. */
  hasLogin: boolean;
  lessonsDone: number;
  lessonsTotal: number;
  lastActivity: Date | null;
  flags: MenteeFlag[];
};

/** The latest tick, quiz submission or SCORM commit in `subjectIds` (the subjects the mentee is shown); null when none. */
async function lastActivity(db: Db, userId: string, subjectIds: string[]): Promise<Date | null> {
  if (subjectIds.length === 0) return null;
  const { rows } = await db.execute(sql`
    SELECT max(at) AS at FROM (
      SELECT p.completed_at AS at FROM rtt_progress p
        JOIN rtt_lessons l ON l.id = p.rtt_lesson_id JOIN rtt_modules m ON m.id = l.rtt_module_id
       WHERE p.user_id = ${userId} AND m.rtt_subject_id IN ${subjectIds}
      UNION ALL SELECT p.completed_at FROM rtt_progress p
        JOIN rtt_readings r ON r.id = p.rtt_reading_id
       WHERE p.user_id = ${userId} AND r.rtt_subject_id IN ${subjectIds}
      UNION ALL SELECT s.submitted_at FROM quiz_submissions s
        JOIN quizzes q ON q.id = s.quiz_id
       WHERE s.user_id = ${userId} AND q.rtt_subject_id IN ${subjectIds}
      UNION ALL SELECT a.updated_at FROM scorm_attempts a
        JOIN scorm_packages pk ON pk.id = a.package_id
       WHERE a.user_id = ${userId} AND pk.rtt_subject_id IN ${subjectIds}
    ) t`);
  const at = (rows[0] as { at: Date | string | null } | undefined)?.at;
  return at ? new Date(at) : null;
}

/** Her active mentees, those needing attention first (never started, then longest idle), then by name. Null for anyone who is not a mentor. */
export async function menteeAttention(db: Db, actor: Actor, now = new Date(), idleDays = IDLE_DAYS): Promise<MenteeRow[] | null> {
  if (actor.role !== "mentor") return null;
  const [mentor] = await db.select({ id: mentors.id }).from(mentors).where(and(eq(mentors.userId, actor.id), eq(mentors.active, true))).limit(1);
  if (!mentor) return [];

  const pairs = await db
    .select({ pairingId: mentorPairings.id, teacherId: teachers.id, userId: teachers.userId, name: teachers.fullName })
    .from(mentorPairings)
    .innerJoin(teachers, eq(teachers.id, mentorPairings.teacherId))
    .where(and(eq(mentorPairings.mentorId, mentor.id), eq(mentorPairings.status, "active"), eq(teachers.active, true)));

  const rows = await Promise.all(
    pairs.map(async (p): Promise<MenteeRow> => {
      if (!p.userId) return { pairingId: p.pairingId, teacherId: p.teacherId, name: p.name, hasLogin: false, lessonsDone: 0, lessonsTotal: 0, lastActivity: null, flags: [] };
      const scope = await rttScope(db, { id: p.userId, role: "teacher" });
      const subjects = await progressBySubject(db, p.userId, scope.subjectWhere);
      const last = await lastActivity(db, p.userId, subjects.map((x) => x.subjectId));
      const sum = rollUp(subjects);
      const flags: MenteeFlag[] = [];
      if (!last) flags.push("never_started");
      else if (now.getTime() - last.getTime() > idleDays * DAY) flags.push("idle");
      return { pairingId: p.pairingId, teacherId: p.teacherId, name: p.name, hasLogin: true, lessonsDone: sum.lessonsDone, lessonsTotal: sum.lessonsTotal, lastActivity: last, flags };
    }),
  );

  const rank = (r: MenteeRow) => (r.flags.includes("never_started") ? 0 : r.flags.includes("idle") ? 1 : 2);
  return rows.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (a.lastActivity?.getTime() ?? 0) - (b.lastActivity?.getTime() ?? 0) ||
      a.name.localeCompare(b.name) ||
      a.teacherId.localeCompare(b.teacherId),
  );
}
