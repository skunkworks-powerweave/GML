// The question report of one approved version, and the named results of a
// programme quiz (spec 174, D9). Administrators only: the pages and the CSV
// routes hold the gate, nothing here does.
//
// THE REPORT TELLS NOTHING ABOUT FEWER THAN 5 PEOPLE. Not how many were right,
// and not by the other figure: 1 to 4 wrong hides the percentage too. A wrong
// option is named only when 5 or more chose it, and never with its count. There
// is no filter by cohort, place or date and no sum over versions, so no two
// views can be subtracted.

import "server-only";
import { and, asc, desc, eq, ne, notInArray, sql } from "drizzle-orm";
import { ascendParticipants, cohorts, programmeEnrolments, quizSubmissions, quizVersions, teachers, users, type QuizVersion } from "@gml/db/schema";
import { MIN_GROUP } from "@/lib/workbook/metrics";
import type { Db } from "@/lib/visibility";
import { isRight, pickedOf, rightIndexes, type Keyed, type Picked } from "./answers";

export type Right = { kind: "percent"; percent: number } | { kind: "few_right" | "few_wrong" };
export type Wrong = { kind: "none" | "few" } | { kind: "option"; index: number };

const small = (n: number) => n > 0 && n < MIN_GROUP;

/** One question's figures from what each counted person picked. */
export function reportCells(q: Keyed & { options: string[] }, picks: Picked[]): { right: Right; wrong: Wrong } {
  const right = picks.filter((p) => isRight(q, p)).length;
  const key = rightIndexes(q);
  const chose = q.options.map((_, i) => (key.includes(i) ? 0 : picks.filter((p) => (Array.isArray(p) ? p.includes(i) : p === i)).length));
  const most = Math.max(0, ...chose);
  return {
    right: small(right) ? { kind: "few_right" } : small(picks.length - right) ? { kind: "few_wrong" } : { kind: "percent", percent: Math.round((100 * right) / picks.length) },
    wrong: most === 0 ? { kind: "none" } : small(most) ? { kind: "few" } : { kind: "option", index: chose.indexOf(most) },
  };
}

const ADMINS = ["programme_admin", "super_admin"] as const;

export type ReportRow = { number: number; prompt: string; options: string[]; right: Right; wrong: Wrong };
export type QuestionReport = {
  versions: { versionNo: number }[];
  /** None: never approved. */
  version: QuizVersion | null;
  people: number | "few";
  rows: ReportRow[];
};

/**
 * The report of version `versionNo` (else the newest). Counted: the people of
 * the quiz's programme, withdrawn ones too, or else teachers; each once, by the
 * first result they have on this version. Administrators are left out.
 */
export async function questionReport(db: Db, quizId: string, versionNo?: number): Promise<QuestionReport> {
  const all = await db.select().from(quizVersions).where(eq(quizVersions.quizId, quizId)).orderBy(desc(quizVersions.versionNo));
  const version = (versionNo === undefined ? all[0] : all.find((v) => v.versionNo === versionNo)) ?? null;
  const versions = all.map((v) => ({ versionNo: v.versionNo }));
  if (!version) return { versions, version, people: 0, rows: [] };
  const counted = sql`CASE WHEN (SELECT programme_id FROM quizzes WHERE id = ${quizId}) IS NULL
    THEN EXISTS (SELECT 1 FROM ${teachers} WHERE ${teachers.userId} = ${quizSubmissions.userId})
    ELSE EXISTS (SELECT 1 FROM ${programmeEnrolments} JOIN ${ascendParticipants} ON ${ascendParticipants.id} = ${programmeEnrolments.ascendParticipantId}
                  WHERE ${ascendParticipants.userId} = ${quizSubmissions.userId}
                    AND ${programmeEnrolments.programmeId} = (SELECT programme_id FROM quizzes WHERE id = ${quizId})) END`;
  const first = await db
    .selectDistinctOn([quizSubmissions.userId], { answers: quizSubmissions.answers })
    .from(quizSubmissions)
    .innerJoin(users, eq(users.id, quizSubmissions.userId))
    .where(and(eq(quizSubmissions.versionId, version.id), notInArray(users.role, [...ADMINS]), counted))
    .orderBy(quizSubmissions.userId, asc(quizSubmissions.submittedAt), asc(quizSubmissions.id));
  if (small(first.length)) return { versions, version, people: "few", rows: [] };
  if (first.length === 0) return { versions, version, people: 0, rows: [] };
  const answered = first.map((s) => new Map(s.answers.map((a) => [a.questionId, pickedOf(a)])));
  return {
    versions,
    version,
    people: first.length,
    rows: version.questions.map((q, i) => ({ number: i + 1, prompt: q.prompt, options: q.options, ...reportCells(q, answered.map((a) => a.get(q.id) ?? null)) })),
  };
}

export type CohortResultRow = { name: string; cohort: string; attempts: number; bestScore: number; passed: boolean; lastAt: Date };

/**
 * One row for each participant of the programme with a result, as rtt/progress
 * has for teachers. Withdrawn people are not named; administrators are not
 * participants. `cohortId`: that cohort only.
 */
export async function cohortResult(db: Db, quiz: { id: string; programmeId: string }, cohortId: string | null): Promise<CohortResultRow[]> {
  const rows = await db
    .select({
      name: ascendParticipants.fullName,
      cohort: sql<string>`string_agg(DISTINCT ${cohorts.label}, ', ')`,
      // The joins repeat a result for each of her cohorts.
      attempts: sql<number>`count(DISTINCT ${quizSubmissions.id})::int`,
      bestScore: sql<number>`max(${quizSubmissions.score})::int`,
      passed: sql<boolean>`bool_or(${quizSubmissions.passed})`,
      lastAt: sql<string>`max(${quizSubmissions.submittedAt})`,
    })
    .from(quizSubmissions)
    .innerJoin(users, eq(users.id, quizSubmissions.userId))
    .innerJoin(ascendParticipants, eq(ascendParticipants.userId, quizSubmissions.userId))
    .innerJoin(programmeEnrolments, and(eq(programmeEnrolments.ascendParticipantId, ascendParticipants.id), eq(programmeEnrolments.programmeId, quiz.programmeId), ne(programmeEnrolments.status, "withdrawn")))
    .innerJoin(cohorts, eq(cohorts.id, programmeEnrolments.cohortId))
    .where(and(eq(quizSubmissions.quizId, quiz.id), notInArray(users.role, [...ADMINS]), cohortId ? eq(programmeEnrolments.cohortId, cohortId) : undefined))
    .groupBy(ascendParticipants.id)
    .orderBy(sql`2`, asc(ascendParticipants.fullName));
  return rows.map((r) => ({ ...r, lastAt: new Date(r.lastAt) }));
}
