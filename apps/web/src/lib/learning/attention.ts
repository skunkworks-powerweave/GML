// A mentor's "needs attention" list: her OWN active mentees, each with how far
// they are through the lessons they are shown and when they last did anything
// to learn (a lesson or reading ticked, a quiz submitted, a SCORM package
// committed), flagged when there is nothing in the last `idleDays` days or
// nothing ever.
//
// No new access: the mentor can already read every teacher's learning results
// on /rtt/progress; this narrows that to the teachers she is actively paired
// with (mentor_pairings, status active) and says who to talk to first. It reads
// only what she may read there (lessons, readings, quizzes, SCORM) -- not
// assignments, observation or mentoring forms. The page is under /mentorship,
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

async function lastActivity(db: Db, userId: string): Promise<Date | null> {
  const { rows } = await db.execute(sql`
    SELECT max(at) AS at FROM (
      SELECT completed_at AS at FROM rtt_progress WHERE user_id = ${userId}
      UNION ALL SELECT submitted_at FROM quiz_submissions WHERE user_id = ${userId}
      UNION ALL SELECT updated_at FROM scorm_attempts WHERE user_id = ${userId}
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
      const [subjects, last] = await Promise.all([progressBySubject(db, p.userId, scope.subjectWhere), lastActivity(db, p.userId)]);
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
