// What one RTT subject shows: read here for the website's subject page
// (/rtt/subject/[id]) and the phone app's route, so that both follow one rule.
//
// The lessons, assessments and SCORM modules are the caller's to read
// (rtt_lessons / lib/learning/progress.ts, lib/rtt/assessments.ts,
// lib/scorm/store.ts): tests/governance pins those reads to the page's source.
//
// Takes the database as a parameter so the behaviour suite can run it.

import { and, desc, eq, getTableColumns, ne, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { districts, phases, rttModules, rttReadings, rttSessions, rttSubjects, terms, videoSubmissions, zones } from "@gml/db/schema";
import { ATTENDED } from "@/lib/rtt/attendance";
import { attendanceOf, doneItems, resumeModule } from "@/lib/rtt/progress";
import { rttScope } from "@/lib/rtt/scope";
import { teachBackDecisions } from "@/lib/rtt/teach-back";
import type { Actor } from "@/lib/visibility";

type Db = NodePgDatabase<Record<string, unknown>>;

/** The subject and what belongs to it, or null when `viewer` is not shown it (a subject that does not exist, to her). */
export async function subjectView(db: Db, viewer: Actor, id: string) {
  // Only a subject the viewer is shown (lib/rtt/scope.ts): a retired subject
  // stayed reachable here for everyone, because the page never read `active`.
  const scope = await rttScope(db, viewer);
  const [subject] = await db
    .select()
    .from(rttSubjects)
    .where(and(eq(rttSubjects.id, id), scope.subjectWhere))
    .limit(1);
  if (!subject) return null;
  const [term] = await db.select().from(terms).where(eq(terms.id, subject.termId)).limit(1);
  const [phase] = term ? await db.select().from(phases).where(eq(phases.id, term.phaseId)).limit(1) : [null];
  // Where it is taught, when that is not the whole programme (F42).
  const [taughtIn] = subject.zoneId
    ? await db
        .select({ name: sql<string>`${zones.name} || ', ' || ${districts.name}` })
        .from(zones)
        .innerJoin(districts, eq(districts.id, zones.districtId))
        .where(eq(zones.id, subject.zoneId))
        .limit(1)
    : subject.districtId
      ? await db.select({ name: districts.name }).from(districts).where(eq(districts.id, subject.districtId)).limit(1)
      : [null];

  const modules = await db.select().from(rttModules).where(eq(rttModules.rttSubjectId, id)).orderBy(rttModules.sequence);
  // isUpcoming is computed by Postgres, not the app process. Doing it in SQL
  // uses the same clock the scheduled_at timestamps were written against (no
  // app/DB skew), gives every row one consistent "now", and keeps an impure
  // clock read out of the render path entirely.
  const sessions = await db
    .select({
      ...getTableColumns(rttSessions),
      isUpcoming: sql<boolean>`(${rttSessions.scheduledAt} IS NULL OR ${rttSessions.scheduledAt} > now())`,
    })
    .from(rttSessions)
    // A cancelled session is kept, not deleted (spec 172): it is off the teacher's list, as on the calendar.
    .where(and(eq(rttSessions.rttSubjectId, id), ne(rttSessions.status, "cancelled")))
    .orderBy(rttSessions.sequence);
  const readings = await db.select().from(rttReadings).where(eq(rttReadings.rttSubjectId, id)).orderBy(rttReadings.sequence);

  // HER TEACH-BACKS OF THIS SUBJECT (FR-02). The review side -- the
  // /rtt/teach-back queue, the mentor's "Pending video reviews" card and the
  // badge -- was built, and nothing a teacher could reach sent one: no page
  // linked a teach-back upload, and its id had no meaning. A teach-back is now
  // for a subject (uploads/context.ts), offered to the teacher learning it.
  // Staff review teach-backs; they are not asked for one.
  const teachBacks = scope.isStaff
    ? []
    : await db
        .select({
          id: videoSubmissions.id,
          status: videoSubmissions.status,
          createdAt: videoSubmissions.createdAt,
          reviewedAt: videoSubmissions.reviewedAt,
        })
        .from(videoSubmissions)
        .where(
          and(
            eq(videoSubmissions.contextType, "teach_back"),
            eq(videoSubmissions.contextId, id),
            eq(videoSubmissions.submittedByUserId, viewer.id),
          ),
        )
        .orderBy(desc(videoSubmissions.createdAt))
        .limit(10);
  // What her reviewer decided about each, and the feedback they wrote
  // (lib/rtt/teach-back.ts): "reviewed" alone told her nothing.
  const decisions = await teachBackDecisions(
    db,
    teachBacks.map((v) => v.id),
  );

  return { scope, subject, term, phase, taughtIn, modules, sessions, readings, teachBacks, decisions };
}

/**
 * The learner's own record on that subject: ticks, attendance and where
 * "Resume" goes. `lessons`: the subject's, in teaching order within a module.
 */
export async function subjectOwn<L extends { id: string; rttModuleId: string }>(
  db: Db,
  userId: string,
  { modules, sessions, readings }: NonNullable<Awaited<ReturnType<typeof subjectView>>>,
  lessons: L[],
) {
  const lessonsByModule = new Map<string, L[]>();
  for (const l of lessons) {
    const list = lessonsByModule.get(l.rttModuleId) ?? [];
    list.push(l);
    lessonsByModule.set(l.rttModuleId, list);
  }

  // THE LEARNER'S OWN PROGRESS (F36): the lessons and readings she has marked
  // done (rtt_progress) and the attendance taken of her at this subject's
  // sessions. None of it was recorded or shown before.
  const [done, attendance] = await Promise.all([
    doneItems(
      db,
      userId,
      lessons.map((l) => l.id),
      readings.map((r) => r.id),
    ),
    attendanceOf(
      db,
      userId,
      sessions.map((s) => s.id),
    ),
  ]);
  // Attended: on time or late, as /rtt/progress counts it.
  const presentCount = [...attendance.values()].filter((s) => ATTENDED.includes(s)).length;

  // "Resume" (spec 119's in-page anchor) goes to the first module with a
  // lesson she has not done. It always went to module 1, whatever she had
  // done.
  const resume = resumeModule(modules, lessonsByModule, done.lessons);

  return { lessonsByModule, done, attendance, presentCount, resume };
}
