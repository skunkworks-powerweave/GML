// The curriculum as an administrator reads it: phase -> term -> subject ->
// module -> lesson, with, for every lesson and reading, how many teachers have
// marked it done (the reason a delete is refused: rtt-progress-guard.ts), and a
// module completion report built from the same rows learners see.
//
// Reads only. The tree links each row to the existing grid form that changes it
// (/admin/data/<entity>?edit=<id>); nothing here writes. Admin pages gate with
// requireRole; the CSV route with requireApiRole.
//
// Test: tests/behaviour/curriculum-admin.test.ts.

import { asc, eq, getTableColumns, sql } from "drizzle-orm";
import { phases, programmes, rttLessons, rttModules, rttReadings, rttSubjects, terms } from "@gml/db/schema";
import type { Db } from "@/lib/visibility";

export type LessonNode = { id: string; sequence: number; title: string; done: number };
export type ModuleNode = { id: string; sequence: number; title: string; lessons: LessonNode[] };
export type ReadingNode = { id: string; sequence: number; title: string; done: number };
export type SubjectNode = { id: string; name: string; active: boolean; modules: ModuleNode[]; readings: ReadingNode[]; sessions: number };
export type TermNode = { id: string; name: string; subjects: SubjectNode[] };
export type PhaseNode = { id: string; label: string; terms: TermNode[] };

/** How many distinct logins have marked each lesson / reading done. */
async function doneCounts(db: Db) {
  const { rows } = await db.execute(sql`
    SELECT coalesce(rtt_lesson_id, rtt_reading_id) AS id, count(DISTINCT user_id)::int AS n
      FROM rtt_progress GROUP BY 1`);
  return new Map((rows as Array<{ id: string; n: number }>).map((r) => [r.id, r.n]));
}

export async function curriculumTree(db: Db): Promise<PhaseNode[]> {
  const [phaseRows, termRows, subjectRows, moduleRows, lessonRows, readingRows, sessionRows, done] = await Promise.all([
    // Not the modules of a tracking programme (ASCEND): those hold no terms and have a page of their own.
    db.select(getTableColumns(phases)).from(phases).innerJoin(programmes, eq(programmes.id, phases.programmeId)).where(eq(programmes.workflow, "rtt")).orderBy(asc(phases.sequence)),
    db.select().from(terms).orderBy(asc(terms.sequence)),
    db.select().from(rttSubjects).orderBy(asc(rttSubjects.name)),
    db.select().from(rttModules).orderBy(asc(rttModules.sequence), asc(rttModules.id)),
    db.select({ id: rttLessons.id, moduleId: rttLessons.rttModuleId, sequence: rttLessons.sequence, title: rttLessons.title }).from(rttLessons).orderBy(asc(rttLessons.sequence), asc(rttLessons.id)),
    db.select().from(rttReadings).orderBy(asc(rttReadings.sequence), asc(rttReadings.id)),
    db.execute(sql`SELECT rtt_subject_id AS id, count(*)::int AS n FROM rtt_sessions WHERE rtt_subject_id IS NOT NULL GROUP BY 1`),
    doneCounts(db),
  ]);
  const sessions = new Map((sessionRows.rows as Array<{ id: string; n: number }>).map((r) => [r.id, r.n]));

  const lessonsOf = new Map<string, LessonNode[]>();
  for (const l of lessonRows) {
    const list = lessonsOf.get(l.moduleId) ?? [];
    list.push({ id: l.id, sequence: l.sequence, title: l.title, done: done.get(l.id) ?? 0 });
    lessonsOf.set(l.moduleId, list);
  }
  const modulesOf = new Map<string, ModuleNode[]>();
  for (const m of moduleRows) {
    const list = modulesOf.get(m.rttSubjectId) ?? [];
    list.push({ id: m.id, sequence: m.sequence, title: m.title, lessons: lessonsOf.get(m.id) ?? [] });
    modulesOf.set(m.rttSubjectId, list);
  }
  const readingsOf = new Map<string, ReadingNode[]>();
  for (const r of readingRows) {
    const list = readingsOf.get(r.rttSubjectId) ?? [];
    list.push({ id: r.id, sequence: r.sequence, title: r.title, done: done.get(r.id) ?? 0 });
    readingsOf.set(r.rttSubjectId, list);
  }
  const subjectsOf = new Map<string, SubjectNode[]>();
  for (const s of subjectRows) {
    const list = subjectsOf.get(s.termId) ?? [];
    list.push({ id: s.id, name: s.name, active: s.active, modules: modulesOf.get(s.id) ?? [], readings: readingsOf.get(s.id) ?? [], sessions: sessions.get(s.id) ?? 0 });
    subjectsOf.set(s.termId, list);
  }
  const termsOf = new Map<string, TermNode[]>();
  for (const t of termRows) {
    const list = termsOf.get(t.phaseId) ?? [];
    list.push({ id: t.id, name: t.name, subjects: subjectsOf.get(t.id) ?? [] });
    termsOf.set(t.phaseId, list);
  }
  return phaseRows.map((p) => ({ id: p.id, label: p.label, terms: termsOf.get(p.id) ?? [] }));
}

export type ModuleReportRow = {
  phase: string;
  term: string;
  subject: string;
  subjectActive: boolean;
  moduleSequence: number;
  module: string;
  lessons: number;
  started: number;
  completed: number;
};

/**
 * One row per module: how many lessons it has, how many active teachers have
 * marked at least one done (started), and how many have marked every one
 * (completed). A module with no lessons completes for nobody. No names: counts
 * of logins, so the report and its CSV carry no personal data. The count of a
 * learner's own module bar (lib/learning/progress.ts moduleCounts) is the same
 * rule: done lessons of the module over its lessons.
 */
export async function moduleReport(db: Db): Promise<ModuleReportRow[]> {
  const { rows } = await db.execute(sql`
    WITH per_user AS (
      SELECT l.rtt_module_id AS module_id, p.user_id, count(DISTINCT l.id) AS n
        FROM rtt_progress p
        JOIN rtt_lessons l ON l.id = p.rtt_lesson_id
        JOIN teachers t ON t.user_id = p.user_id AND t.active
       GROUP BY l.rtt_module_id, p.user_id
    ), size AS (
      SELECT rtt_module_id AS module_id, count(*) AS n FROM rtt_lessons GROUP BY 1
    )
    SELECT ph.label AS phase, te.name AS term, s.name AS subject, s.active AS subject_active,
           m.sequence AS module_sequence, m.title AS module,
           coalesce(z.n, 0)::int AS lessons,
           count(u.user_id)::int AS started,
           (count(u.user_id) FILTER (WHERE z.n > 0 AND u.n >= z.n))::int AS completed
      FROM rtt_modules m
      JOIN rtt_subjects s ON s.id = m.rtt_subject_id
      JOIN terms te ON te.id = s.term_id
      JOIN phases ph ON ph.id = te.phase_id
      LEFT JOIN size z ON z.module_id = m.id
      LEFT JOIN per_user u ON u.module_id = m.id
     GROUP BY ph.sequence, ph.label, te.sequence, te.name, s.name, s.active, m.sequence, m.id, m.title, z.n
     ORDER BY ph.sequence, te.sequence, s.name, m.sequence, m.id`);
  return (rows as Array<Record<string, unknown>>).map((r) => ({
    phase: String(r.phase),
    term: String(r.term),
    subject: String(r.subject),
    subjectActive: r.subject_active === true,
    moduleSequence: Number(r.module_sequence),
    module: String(r.module),
    lessons: Number(r.lessons),
    started: Number(r.started),
    completed: Number(r.completed),
  }));
}
