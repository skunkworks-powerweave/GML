// What a learner's Home adds to "Continue learning" and her to-dos: her sessions
// in the next fortnight and the feedback she has most recently been given. Both
// are her OWN records: RTT sessions come through rttScope (the subjects she is
// shown, not another zone's), cohort sessions through her own participant row,
// feedback through her own enrolments (ownEnrolmentWhere). Read-only.
//
// Test: tests/behaviour/learning-home.test.ts.

import { and, asc, desc, eq, gte, lte, ne, isNotNull, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { assignments, assignmentSubmissions, programmeEnrolments, rttSessions, rttSubjects } from "@gml/db/schema";
import { ownEnrolmentWhere } from "@/lib/assignments";
import { myParticipant, participantSessions } from "@/lib/programmes/participant";
import { rttScope } from "@/lib/rtt/scope";
import type { Actor } from "@/lib/visibility";

type Db = NodePgDatabase<Record<string, unknown>>;

export type HomeSession = { id: string; title: string; at: Date; where: string; href: string };
export type HomeFeedback = { id: string; title: string; status: "approved" | "changes_requested" | "rejected"; feedback: string | null; decidedAt: Date; href: string };

const DAY = 24 * 60 * 60 * 1000;

/** Her sessions that are scheduled, not cancelled, and start within `days` of `now`, soonest first. */
export async function upcomingSessions(db: Db, viewer: Actor, now: Date, days = 14, limit = 5): Promise<HomeSession[]> {
  const until = new Date(now.getTime() + days * DAY);
  const out: HomeSession[] = [];

  // RTT: the subjects she is shown. Staff have no sessions "of their own" here.
  const scope = await rttScope(db, viewer);
  if (!scope.isStaff) {
    const rows = await db
      .select({ id: rttSessions.id, title: rttSessions.title, at: rttSessions.scheduledAt, subjectId: rttSubjects.id, subject: rttSubjects.name })
      .from(rttSessions)
      .innerJoin(rttSubjects, eq(rttSubjects.id, rttSessions.rttSubjectId))
      .where(and(scope.subjectWhere, eq(rttSubjects.active, true), ne(rttSessions.status, "cancelled"), isNotNull(rttSessions.scheduledAt), gte(rttSessions.scheduledAt, now), lte(rttSessions.scheduledAt, until)))
      .orderBy(asc(rttSessions.scheduledAt), asc(rttSessions.id))
      .limit(limit);
    for (const r of rows) out.push({ id: r.id, title: r.title, at: r.at!, where: r.subject, href: `/rtt/subject/${r.subjectId}` });
  }

  // ASCEND: the sessions of her cohort(s).
  const me = await myParticipant(db, viewer.id);
  if (me) {
    for (const s of await participantSessions(db, me.id)) {
      if (s.status === "cancelled" || !s.scheduledAt || s.scheduledAt < now || s.scheduledAt > until) continue;
      if (out.some((o) => o.id === s.id)) continue;
      out.push({ id: s.id, title: s.title, at: s.scheduledAt, where: s.cohort, href: "/programmes" });
    }
  }
  return out.sort((a, b) => a.at.getTime() - b.at.getTime() || a.id.localeCompare(b.id)).slice(0, limit);
}

/** Her own most recent decided assignment submissions, newest first. */
export async function recentFeedback(db: Db, userId: string, limit = 3): Promise<HomeFeedback[]> {
  const rows = await db
    .select({
      id: assignmentSubmissions.id,
      title: assignments.title,
      status: assignmentSubmissions.status,
      feedback: assignmentSubmissions.feedback,
      decidedAt: assignmentSubmissions.decidedAt,
    })
    .from(assignmentSubmissions)
    .innerJoin(programmeEnrolments, eq(programmeEnrolments.id, assignmentSubmissions.enrolmentId))
    .innerJoin(assignments, eq(assignments.id, assignmentSubmissions.assignmentId))
    .where(and(ownEnrolmentWhere(userId), isNotNull(assignmentSubmissions.decidedAt), sql`${assignmentSubmissions.status} IN ('approved', 'changes_requested', 'rejected')`))
    .orderBy(desc(assignmentSubmissions.decidedAt), desc(assignmentSubmissions.id))
    .limit(limit);
  return rows.map((r) => ({ id: r.id, title: r.title, status: r.status as HomeFeedback["status"], feedback: r.feedback, decidedAt: r.decidedAt!, href: `/programmes/assignments/${r.id}` }));
}
