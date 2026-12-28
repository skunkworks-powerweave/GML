// Whether a quiz is one the viewer is shown (W3-21).
//
// lib/rtt/scope.ts is the ONE predicate for which RTT subjects a viewer is
// shown: a retired subject is hidden from everyone but an administrator, and
// a subject taught to one district or zone from teachers elsewhere. /rtt, the
// subject page and the open-assessment list all apply it, so none of them
// offers such a subject's quiz -- but the quiz routes looked the quiz up by
// slug and checked only quizzes.active. A direct link (a WhatsApp share, an
// old bookmark) still opened the runner and recorded attempts and passes on a
// subject the programme had withdrawn, or one taught somewhere else.
//
// A quiz on a curriculum subject (no rtt_subject_id) is outside RTT's scoping
// and stays as it was.
//
// A PROGRAMME QUIZ (spec 174, D9; it counts for nothing, OD-16) is for
// administrators and for people enrolled in that programme: active or paused
// take it, completed read their results. For everybody else it is not there.
// That the programme is a tracked one is checked here, not in the database.

import { and, eq, inArray } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { programmeEnrolments, programmes, rttSubjects } from "@gml/db/schema";
import { rttScope } from "@/lib/rtt/scope";
import { isAdmin, type Actor } from "@/lib/visibility";
import { isOpenStatus, myEnrolmentIds } from "@/lib/workbook/access";

type Db = NodePgDatabase<Record<string, unknown>>;

export type QuizAccess = "take" | "results" | null;
type Scoped = { rttSubjectId: string | null; programmeId?: string | null };

async function programmeAccess(db: Db, actor: Actor, programmeId: string): Promise<QuizAccess> {
  const [programme] = await db.select({ workflow: programmes.workflow }).from(programmes).where(eq(programmes.id, programmeId)).limit(1);
  if (programme?.workflow !== "tracking") return null;
  if (isAdmin(actor)) return "take";
  const mine = await db
    .select({ status: programmeEnrolments.status })
    .from(programmeEnrolments)
    .where(and(eq(programmeEnrolments.programmeId, programmeId), inArray(programmeEnrolments.id, myEnrolmentIds(actor.id))));
  if (mine.some((e) => isOpenStatus(e.status))) return "take";
  return mine.some((e) => e.status === "completed") ? "results" : null;
}

export async function quizAccess(db: Db, actor: Actor, quiz: Scoped): Promise<QuizAccess> {
  if (quiz.programmeId) return programmeAccess(db, actor, quiz.programmeId);
  if (!quiz.rttSubjectId) return "take";
  const scope = await rttScope(db, actor);
  const [subject] = await db
    .select({ id: rttSubjects.id })
    .from(rttSubjects)
    .where(and(eq(rttSubjects.id, quiz.rttSubjectId), scope.subjectWhere))
    .limit(1);
  return subject ? "take" : null;
}

/** Whether she may take it now, an inactive quiz aside. */
export async function quizShownTo(db: Db, actor: Actor, quiz: Scoped): Promise<boolean> {
  return (await quizAccess(db, actor, quiz)) === "take";
}
