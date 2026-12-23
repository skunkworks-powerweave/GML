// Approved versions of a quiz (migration 0055, spec 174, D9). A version is a
// copy of the questions with their keys and marks, approved by an
// administrator; an attempt is asked and scored by the version it was started
// on. What the database does not check is checked here: who approves, that a
// programme is a tracked one, the hash, and that quizzes.practice says what the
// newest version says.

import "server-only";
import { asc, desc, eq } from "drizzle-orm";
import { programmes, quizQuestions, quizVersions, quizzes, type QuizVersion, type QuizVersionQuestion } from "@gml/db/schema";
import { recordAuditTx } from "@/lib/audit";
import { isUuid } from "@/lib/ids";
import { isAdmin, type Actor, type Db } from "@/lib/visibility";
import { sha256, UNSTORABLE } from "@/lib/workbook/curriculum";

/** The pool or a transaction of it. */
type Reads = Pick<Db, "select">;

/** The quiz's own rows, in order, as a version copies them. */
export async function rowQuestions(db: Reads, quizId: string): Promise<QuizVersionQuestion[]> {
  const rows = await db.select().from(quizQuestions).where(eq(quizQuestions.quizId, quizId)).orderBy(asc(quizQuestions.sequence));
  return rows.map((q) => ({
    id: q.id,
    prompt: q.prompt,
    options: Array.isArray(q.options) ? q.options : [],
    correctIndex: q.correctIndex,
    correctIndexes: q.correctIndexes,
    marks: q.marks,
    explanation: q.explanation ?? null,
  }));
}

export async function newestVersion(db: Reads, quizId: string): Promise<QuizVersion | undefined> {
  const [version] = await db.select().from(quizVersions).where(eq(quizVersions.quizId, quizId)).orderBy(desc(quizVersions.versionNo)).limit(1);
  return version;
}

export async function versionById(db: Reads, id: string): Promise<QuizVersion | undefined> {
  const [version] = await db.select().from(quizVersions).where(eq(quizVersions.id, id)).limit(1);
  return version;
}

export type Approval =
  | { kind: "approved"; versionId: string; versionNo: number }
  | { kind: "forbidden" | "not_found" | "no_questions" | "not_tracking" | "practice_rtt" | "practice_limited" | "bad_note" | "too_large" | "changed" };

/** What an approver was shown, to tell whether it is still what there is. */
export const shownAs = (passThreshold: number, questions: QuizVersionQuestion[]) => sha256({ passThreshold, questions });

/**
 * Approve the questions as they are now as the next version. `practice`, when
 * given, is what the version (and from now on the quiz) is; otherwise the
 * quiz's own setting stands. `seen`, when given, is `shownAs` of the page the
 * approver read: edited since, nothing is approved.
 */
export async function approveQuiz(db: Db, actor: Actor, quizId: string, note?: string | null, practice?: boolean, seen?: string): Promise<Approval> {
  if (!isAdmin(actor)) return { kind: "forbidden" };
  const said = note?.trim() || null;
  if (said && (said.length > 500 || UNSTORABLE.test(said))) return { kind: "bad_note" };
  if (!isUuid(quizId)) return { kind: "not_found" };
  try {
    return await db.transaction(async (tx): Promise<Approval> => {
      // The row lock numbers approvals one at a time, and keeps a save that changes `practice` out until this has committed.
      const [quiz] = await tx.select().from(quizzes).where(eq(quizzes.id, quizId)).for("no key update"); // i18n-ignore: a Postgres lock strength, never shown
      if (!quiz) return { kind: "not_found" };
      if (quiz.programmeId) {
        const [programme] = await tx.select({ workflow: programmes.workflow }).from(programmes).where(eq(programmes.id, quiz.programmeId));
        if (programme?.workflow !== "tracking") return { kind: "not_tracking" };
      }
      const asPractice = practice ?? quiz.practice;
      // shortcut: no practice on RTT subjects, whose progress pages would count one as never passed (lib/rtt); lift it there first.
      if (asPractice && quiz.rttSubjectId) return { kind: "practice_rtt" };
      if (asPractice && (quiz.maxAttempts != null || quiz.timeLimitSeconds != null)) return { kind: "practice_limited" };
      const questions = await rowQuestions(tx, quizId);
      if (questions.length === 0) return { kind: "no_questions" };
      if (seen !== undefined && seen !== shownAs(quiz.passThreshold, questions)) return { kind: "changed" };
      const versionNo = ((await newestVersion(tx, quizId))?.versionNo ?? 0) + 1;
      if (asPractice !== quiz.practice) await tx.update(quizzes).set({ practice: asPractice, updatedAt: new Date() }).where(eq(quizzes.id, quizId));
      const contentSha256 = sha256(questions);
      const [version] = await tx
        .insert(quizVersions)
        .values({ quizId, versionNo, questions, passThreshold: quiz.passThreshold, practice: asPractice, contentSha256, note: said, approvedByUserId: actor.id })
        .returning({ id: quizVersions.id });
      await recordAuditTx(tx, {
        action: "quiz.version.approve",
        entityType: "quizzes",
        entityId: quizId,
        userId: actor.id,
        metadata: { versionId: version!.id, versionNo, questionCount: questions.length, passThreshold: quiz.passThreshold, practice: asPractice, contentSha256 },
      });
      return { kind: "approved", versionId: version!.id, versionNo };
    });
  } catch (err) {
    // At most 1 MB of questions in a version (quiz_versions_questions_check).
    if ((err as { cause?: { constraint?: string } }).cause?.constraint === "quiz_versions_questions_check") return { kind: "too_large" };
    throw err;
  }
}
