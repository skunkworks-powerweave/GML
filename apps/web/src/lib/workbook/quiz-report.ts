// The two reads of the ASCEND quiz page (Cycle 1, plan 13.3).
//
// 1. The results of the quizzes inside the LMS, for one cohort, from what the
//    LMS already holds. No result is "not taken", never zero.
// 2. A PREVIEW of a Google Forms result file: compared with the cohort's
//    usernames in memory, stored nowhere, connected to nothing. "Matched" is not
//    "confirmed": a typed username proves nothing and nobody gets credit.

import "server-only";
import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { ASCEND_PROGRAMME_ID, ascendParticipants, programmeEnrolments, quizAttempts, quizSubmissions, quizzes } from "@gml/db/schema";
import { usernameFrom } from "@/lib/ascend/username";
import type { CsvRow } from "@/lib/teaching/csv";
import type { Db } from "@/lib/visibility";

export type QuizPerson = { enrolmentId: string; userId: string | null; name: string; username: string | null };

/** The people of an ASCEND cohort, the withdrawn left out. */
export async function quizRoster(db: Db, cohortId: string): Promise<QuizPerson[]> {
  return db
    .select({ enrolmentId: programmeEnrolments.id, userId: ascendParticipants.userId, name: ascendParticipants.fullName, username: ascendParticipants.accessId })
    .from(programmeEnrolments)
    .innerJoin(ascendParticipants, eq(ascendParticipants.id, programmeEnrolments.ascendParticipantId))
    .where(and(eq(programmeEnrolments.cohortId, cohortId), eq(programmeEnrolments.programmeId, ASCEND_PROGRAMME_ID), ne(programmeEnrolments.status, "withdrawn")))
    .orderBy(asc(ascendParticipants.fullName), asc(programmeEnrolments.id));
}

export type LmsState = "notTaken" | "waiting" | "passed" | "notPassed" | "practice";
/** `score`: the best of the results, null without one. "waiting": started, nothing sent. */
export type LmsResult = { state: LmsState; score: number | null; attempts: number };

export async function quizResults(db: Db, cohortId: string) {
  const roster = await quizRoster(db, cohortId);
  const users = roster.flatMap((p) => (p.userId ? [p.userId] : []));
  const ascend = eq(quizzes.programmeId, ASCEND_PROGRAMME_ID);
  const [list, sent, open] = await Promise.all([
    db.select({ id: quizzes.id, title: quizzes.title, practice: quizzes.practice, active: quizzes.active }).from(quizzes).where(ascend).orderBy(asc(quizzes.title)),
    users.length
      ? db
          .select({
            quizId: quizSubmissions.quizId,
            userId: quizSubmissions.userId,
            attempts: sql<number>`count(*)::int`,
            score: sql<number>`max(${quizSubmissions.score})::int`,
            passed: sql<boolean>`bool_or(${quizSubmissions.passed})`,
          })
          .from(quizSubmissions)
          .innerJoin(quizzes, eq(quizzes.id, quizSubmissions.quizId))
          .where(and(ascend, inArray(quizSubmissions.userId, users)))
          .groupBy(quizSubmissions.quizId, quizSubmissions.userId)
      : [],
    users.length
      ? db
          .select({ quizId: quizAttempts.quizId, userId: quizAttempts.userId })
          .from(quizAttempts)
          .innerJoin(quizzes, eq(quizzes.id, quizAttempts.quizId))
          .where(and(ascend, inArray(quizAttempts.userId, users), isNull(quizAttempts.closedAt), isNull(quizAttempts.submissionId)))
      : [],
  ]);
  const results = new Map(sent.map((r) => [`${r.quizId}:${r.userId}`, r]));
  const started = new Set(open.map((r) => `${r.quizId}:${r.userId}`));
  // A quiz that is switched off stays on the page only while somebody here has a result in it.
  const shown = list.filter((q) => q.active || sent.some((r) => r.quizId === q.id));
  const people = roster.map((p) => ({
    ...p,
    results: Object.fromEntries(
      shown.map((q): [string, LmsResult] => {
        const r = results.get(`${q.id}:${p.userId}`);
        if (r) return [q.id, { state: q.practice ? "practice" : r.passed ? "passed" : "notPassed", score: r.score, attempts: r.attempts }];
        return [q.id, { state: started.has(`${q.id}:${p.userId}`) ? "waiting" : "notTaken", score: null, attempts: 0 }];
      }),
    ),
  }));
  return { quizzes: shown, people };
}

// ── the Google Forms file ───────────────────────────────────────────────────

/** The columns read from the file (lib/teaching/csv.ts parseCsv); the form's own question wins over Google's column of that name. */
export const QUIZ_COLUMNS: Record<string, string> = { timestamp: "time", score: "score", totalscore: "score", lmsusername: "lms", username: "username" };

export const QUIZ_KINDS = ["matched", "unmatched", "duplicate", "attempts", "disputed", "zero", "no_score"] as const;
export type QuizKind = (typeof QUIZ_KINDS)[number];
export type QuizLine = { line: number; typed: string; username: string | null; name: string | null; time: string; points: number | null; kind: QuizKind };
export type FileCheck = {
  lines: QuizLine[];
  /** People of the roster with no row at all: a result still to come, not a zero. */
  pending: { name: string; username: string | null }[];
  counts: Record<QuizKind | "pending", number>;
};

/** "8 / 10", "8.00 / 10" or "8"; anything else is no score, never zero. */
function pointsOf(cell: string): number | null {
  const m = /^(\d{1,4}(?:\.\d+)?)(?:\s*\/\s*\d{1,4}(?:\.\d+)?)?$/.exec(cell.replace(/,/g, "."));
  return m ? Number(m[1]) : null;
}

const by = <T>(list: readonly T[], key: (item: T) => string): T[][] => {
  const map = new Map<string, T[]>();
  for (const item of list) {
    const k = key(item);
    const group = map.get(k);
    if (group) group.push(item);
    else map.set(k, [item]);
  }
  return [...map.values()];
};

/**
 * Each row once, by what it is. Same person, time and points: the later row is a
 * duplicate. Same person and time, other points: disputed. Another time: a
 * further attempt. Which attempt counts is not decided here.
 */
export function checkQuizRows(rows: readonly CsvRow[], roster: ReadonlyArray<{ name: string; username: string | null }>): FileCheck {
  const known = new Map(roster.flatMap((p) => (p.username ? [[p.username, p] as const] : [])));
  const lines = rows.map(({ line, cells }): QuizLine => {
    const typed = (cells.lms ?? cells.username ?? "").slice(0, 60);
    const who = known.get(usernameFrom(typed) ?? "");
    const points = pointsOf(cells.score ?? "");
    const kind: QuizKind = !who ? "unmatched" : points === null ? "no_score" : "matched";
    return { line, typed, username: who?.username ?? null, name: who?.name ?? null, time: (cells.time ?? "").slice(0, 40), points, kind };
  });
  for (const mine of by(lines.filter((l) => l.kind === "matched"), (l) => l.username!)) {
    const sittings = by(mine, (l) => l.time);
    for (const same of sittings) {
      if (new Set(same.map((l) => l.points)).size > 1) for (const l of same) l.kind = "disputed";
      else for (const l of same.slice(1)) l.kind = "duplicate";
    }
    for (const l of mine) if (l.kind === "matched") l.kind = sittings.length > 1 ? "attempts" : l.points === 0 ? "zero" : "matched";
  }
  const seen = new Set(lines.map((l) => l.username));
  const pending = roster.filter((p) => !p.username || !seen.has(p.username)).map((p) => ({ name: p.name, username: p.username }));
  const counts = Object.fromEntries([...QUIZ_KINDS.map((k) => [k, lines.filter((l) => l.kind === k).length]), ["pending", pending.length]]) as FileCheck["counts"];
  return { lines, pending, counts };
}

/** Invented people whose file shows each case. Their numbers are below 100, so no real participant can have one. */
export const SAMPLE_ROSTER = ["river-001", "cedar-002", "stone-003", "lake-004", "maple-005", "pearl-006"].map((username, i) => ({
  name: `Sample person ${"ABCDEF"[i]}`, // i18n-ignore: invented sample data
  username,
}));

// i18n-ignore: the file's column names and invented rows
export const SAMPLE_CSV = `Timestamp,Score,LMS username
2026/01/05 10:00:01,8 / 10,river-001
2026/01/05 10:02:11,0 / 10,cedar-002
2026/01/05 10:05:00,6 / 10,stone-003
2026/01/06 09:00:00,7 / 10,stone-003
2026/01/05 10:07:30,5 / 10,lake-004
2026/01/05 10:07:30,5 / 10,lake-004
2026/01/05 10:09:00,4 / 10,maple-005
2026/01/05 10:09:00,9 / 10,maple-005
2026/01/05 10:11:00,7 / 10,nobody-000
`;
