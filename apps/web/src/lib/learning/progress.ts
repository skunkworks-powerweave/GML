// What a learner has done in RTT and what she should open next, derived only
// from records that already exist. Nothing here writes, and every subject it
// reads is one `rttScope` admits (lib/rtt/scope.ts), so a retired subject, a
// subject of another zone she never started, or a withdrawn SCORM module is
// never offered.
//
// WHAT IS COUNTED. A module's bar is its LESSONS marked done by the learner:
// quizzes, SCORM modules and readings belong to the subject, not to a module
// (D3), so they are never folded into a module's number. Quiz results, SCORM
// results, recorded attendance, reviewed work and programme completion stay
// separate records with their own labels (plan s.9); no blended percentage.
//
// Takes the database as a parameter so the behaviour suite can run it.
// Test: tests/behaviour/learning-progress.test.ts.

import { and, asc, eq, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { phases, rttLessons, rttModules, rttReadings, rttSubjects, terms } from "@gml/db/schema";
import type { Actor } from "@/lib/visibility";
import { listSubjectAssessments } from "@/lib/rtt/assessments";
import { doneItems, type SubjectProgressRow } from "@/lib/rtt/progress";
import { rttScope } from "@/lib/rtt/scope";
import { subjectPackages } from "@/lib/scorm/store";

type Db = NodePgDatabase<Record<string, unknown>>;

export type SubjectLesson = {
  id: string;
  title: string;
  bodyMd: string | null;
  /** The lesson's video (video_submissions.id), if an administrator attached one; see lib/rtt/lesson-video.ts. */
  videoId: string | null;
  sequence: number;
  moduleId: string;
  moduleSequence: number;
  moduleTitle: string;
};

/**
 * Every lesson of one subject in teaching order: module sequence, then lesson
 * sequence. `sequence` is not unique in the schema, so the ids break ties and
 * the order is the same on every page that walks it (outline, Previous/Next,
 * Continue).
 */
export async function subjectLessons(db: Db, subjectId: string): Promise<SubjectLesson[]> {
  return db
    .select({
      id: rttLessons.id,
      title: rttLessons.title,
      bodyMd: rttLessons.bodyMd,
      videoId: rttLessons.videoId,
      sequence: rttLessons.sequence,
      moduleId: rttModules.id,
      moduleSequence: rttModules.sequence,
      moduleTitle: rttModules.title,
    })
    .from(rttLessons)
    .innerJoin(rttModules, eq(rttModules.id, rttLessons.rttModuleId))
    .where(eq(rttModules.rttSubjectId, subjectId))
    .orderBy(asc(rttModules.sequence), asc(rttModules.id), asc(rttLessons.sequence), asc(rttLessons.id));
}

/** Per module: lessons marked done of lessons in it. A module with no lessons has total 0 (no bar). */
export function moduleCounts(
  lessons: Array<{ id: string; moduleId: string }>,
  done: Set<string>,
): Map<string, { done: number; total: number }> {
  const out = new Map<string, { done: number; total: number }>();
  for (const l of lessons) {
    const c = out.get(l.moduleId) ?? { done: 0, total: 0 };
    c.total += 1;
    if (done.has(l.id)) c.done += 1;
    out.set(l.moduleId, c);
  }
  return out;
}

/** Where a lesson sits in its subject: the ones either side, and its place of the whole. */
export function lessonNeighbours<L extends { id: string }>(
  lessons: L[],
  lessonId: string,
): { index: number; total: number; prev: L | null; next: L | null } | null {
  const index = lessons.findIndex((l) => l.id === lessonId);
  if (index < 0) return null;
  return { index, total: lessons.length, prev: lessons[index - 1] ?? null, next: lessons[index + 1] ?? null };
}

/** A sum of subject rows' lesson counts, for a term or a phase. Subjects with no lessons add nothing. */
export function rollUp(rows: SubjectProgressRow[]): { lessonsDone: number; lessonsTotal: number; subjects: number } {
  return rows.reduce(
    (a, r) => ({ lessonsDone: a.lessonsDone + r.lessonsDone, lessonsTotal: a.lessonsTotal + r.lessonsTotal, subjects: a.subjects + 1 }),
    { lessonsDone: 0, lessonsTotal: 0, subjects: 0 },
  );
}

export type NextActivity = {
  kind: "lesson" | "reading" | "quiz" | "scorm";
  subjectId: string;
  subjectName: string;
  title: string;
  href: string;
};

/**
 * The next thing `viewer` can do; "done" when she is shown subjects and nothing
 * is left in them; null when she is shown none, or none of them holds anything yet (or is not a learner: staff
 * have no progress to continue).
 *
 * Subjects are tried the one she touched last first (her latest tick, quiz
 * submission or SCORM commit), then the rest in curriculum order (phase, term,
 * name). In a subject: the first lesson not marked done, then a reading not
 * marked read, then an active quiz not passed with attempts left, then a SCORM
 * module she may launch and has not completed. Only subjects `rttScope` shows
 * her, and only active ones.
 */
export async function nextActivity(db: Db, viewer: Actor): Promise<NextActivity | "done" | null> {
  const scope = await rttScope(db, viewer);
  if (scope.isStaff) return null;
  const subjects = await db
    .select({ id: rttSubjects.id, name: rttSubjects.name })
    .from(rttSubjects)
    .innerJoin(terms, eq(terms.id, rttSubjects.termId))
    .innerJoin(phases, eq(phases.id, terms.phaseId))
    .where(and(scope.subjectWhere, eq(rttSubjects.active, true)))
    .orderBy(asc(phases.sequence), asc(terms.sequence), asc(rttSubjects.name), asc(rttSubjects.id));
  if (subjects.length === 0) return null;

  const touched = await db.execute(sql`
    SELECT subject_id, max(at) AS at FROM (
      SELECT m.rtt_subject_id AS subject_id, p.completed_at AS at
        FROM rtt_progress p JOIN rtt_lessons l ON l.id = p.rtt_lesson_id JOIN rtt_modules m ON m.id = l.rtt_module_id
       WHERE p.user_id = ${viewer.id}
      UNION ALL
      SELECT r.rtt_subject_id, p.completed_at
        FROM rtt_progress p JOIN rtt_readings r ON r.id = p.rtt_reading_id WHERE p.user_id = ${viewer.id}
      UNION ALL
      SELECT q.rtt_subject_id, s.submitted_at
        FROM quiz_submissions s JOIN quizzes q ON q.id = s.quiz_id
       WHERE s.user_id = ${viewer.id} AND q.rtt_subject_id IS NOT NULL
      UNION ALL
      SELECT pk.rtt_subject_id, a.updated_at
        FROM scorm_attempts a JOIN scorm_packages pk ON pk.id = a.package_id WHERE a.user_id = ${viewer.id}
    ) t GROUP BY subject_id`);
  const last = new Map((touched.rows as Array<{ subject_id: string; at: Date | string }>).map((r) => [r.subject_id, new Date(r.at).getTime()]));
  const lastTouched = [...last.entries()].filter(([id]) => subjects.some((s) => s.id === id)).sort((a, b) => b[1] - a[1])[0]?.[0];
  const ordered = [...subjects].sort((a, b) => Number(b.id === lastTouched) - Number(a.id === lastTouched));

  let any = false;
  for (const s of ordered) {
    const found = await nextInSubject(db, viewer, s);
    if (found && found !== "done") return found;
    any ||= found === "done";
  }
  return any ? "done" : null;
}

/** "done": it holds something and none of it is left to do. null: it holds nothing yet. */
async function nextInSubject(db: Db, viewer: Actor, s: { id: string; name: string }): Promise<NextActivity | "done" | null> {
  const base = { subjectId: s.id, subjectName: s.name };
  const lessons = await subjectLessons(db, s.id);
  const readings = await db
    .select({ id: rttReadings.id, title: rttReadings.title })
    .from(rttReadings)
    .where(eq(rttReadings.rttSubjectId, s.id))
    .orderBy(asc(rttReadings.sequence), asc(rttReadings.id));
  const done = await doneItems(db, viewer.id, lessons.map((l) => l.id), readings.map((r) => r.id));

  const lesson = lessons.find((l) => !done.lessons.has(l.id));
  if (lesson) return { ...base, kind: "lesson", title: lesson.title, href: `/rtt/subject/${s.id}/lesson/${lesson.id}` };
  const reading = readings.find((r) => !done.readings.has(r.id));
  if (reading) return { ...base, kind: "reading", title: reading.title, href: `/rtt/subject/${s.id}#readings` };
  const quizzes = await listSubjectAssessments(db, s.id, viewer.id);
  const quiz = quizzes.find((q) => !q.passed && !q.spent);
  if (quiz) return { ...base, kind: "quiz", title: quiz.title, href: `/quizzes/${quiz.slug}` };
  const packages = (await subjectPackages(db, viewer, s.id)).filter((p) => p.active);
  const pkg = packages.find(
    (p) => p.lessonStatus !== "passed" && p.lessonStatus !== "completed",
  );
  if (pkg) return { ...base, kind: "scorm", title: pkg.title, href: `/scorm/${pkg.id}` };
  return lessons.length || readings.length || quizzes.length || packages.length ? "done" : null;
}
