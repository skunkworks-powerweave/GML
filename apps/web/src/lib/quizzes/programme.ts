// The programme quizzes of one person, for /programmes/assessments and the card
// on My programmes: what she may take, and what she has results for.

import "server-only";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { programmeEnrolments, programmes, quizSubmissions, quizzes } from "@gml/db/schema";
import { isOpenStatus, myEnrolmentIds } from "@/lib/workbook/access";
import type { Db } from "@/lib/visibility";

export type Assessment = { slug: string; title: string; programmeName: string; practice: boolean; canTake: boolean; attempts: number; passed: boolean; timeLimitSeconds: number | null; maxAttempts: number | null };

export async function myAssessments(db: Db, userId: string): Promise<Assessment[]> {
  const mine = await db
    .select({ programmeId: programmeEnrolments.programmeId, status: programmeEnrolments.status })
    .from(programmeEnrolments)
    .where(inArray(programmeEnrolments.id, myEnrolmentIds(userId)));
  const open = new Set(mine.filter((e) => isOpenStatus(e.status)).map((e) => e.programmeId));
  const readable = [...new Set(mine.filter((e) => isOpenStatus(e.status) || e.status === "completed").map((e) => e.programmeId))];
  if (readable.length === 0) return [];
  const rows = await db
    .select({
      slug: quizzes.slug,
      title: quizzes.title,
      programmeId: programmes.id,
      programmeName: programmes.name,
      practice: quizzes.practice,
      active: quizzes.active,
      timeLimitSeconds: quizzes.timeLimitSeconds,
      maxAttempts: quizzes.maxAttempts,
      attempts: sql<number>`count(${quizSubmissions.id})::int`,
      passed: sql<boolean>`coalesce(bool_or(${quizSubmissions.passed}), false)`,
    })
    .from(quizzes)
    .innerJoin(programmes, and(eq(programmes.id, quizzes.programmeId), eq(programmes.workflow, "tracking")))
    .leftJoin(quizSubmissions, and(eq(quizSubmissions.quizId, quizzes.id), eq(quizSubmissions.userId, userId)))
    .where(inArray(quizzes.programmeId, readable))
    .groupBy(quizzes.id, programmes.id)
    .orderBy(asc(programmes.name), asc(quizzes.title));
  return rows
    .map(({ active, programmeId, ...r }) => ({ ...r, canTake: active && open.has(programmeId) && (r.maxAttempts === null || r.attempts < r.maxAttempts) }))
    .filter((r) => r.canTake || r.attempts > 0);
}
