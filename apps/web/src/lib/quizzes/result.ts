// What the result of an attempt may tell the person who made it, for the
// website's result page and the phone app's route. One rule, so that neither
// shows the key while the other hides it.

import "server-only";
import { and, asc, eq, sql } from "drizzle-orm";
import { quizQuestions, quizSubmissions, type Quiz, type QuizQuestionSnapshot } from "@gml/db/schema";
import type { Db } from "@/lib/visibility";
import { versionById } from "./versions";

/** The pass mark a result was judged by: that of its version, else the quiz's own `passThreshold`. */
export async function passMark(db: Db, passThreshold: number, versionId: string | null): Promise<number> {
  return (versionId ? (await versionById(db, versionId))?.passThreshold : undefined) ?? passThreshold;
}

// WHAT THE LEARNER WAS ASKED, NOT WHAT THE QUIZ SAYS NOW.
//
// The result page read the live quiz_questions rows, which the editor rewrites
// in place by position -- so inserting, reordering or rewording a question on a
// live quiz re-attached every past answer to a different question and re-graded
// it against the current key, beside a stored score that did not move. The
// submission carries the questions it was graded against (migration 0030); the
// live rows are the fallback for a row without them.
export async function askedQuestions(db: Db, quizId: string, snapshot: QuizQuestionSnapshot[] | null): Promise<QuizQuestionSnapshot[]> {
  return (
    snapshot ??
    (
      await db
        .select()
        .from(quizQuestions)
        .where(eq(quizQuestions.quizId, quizId))
        .orderBy(asc(quizQuestions.sequence))
    ).map((q) => ({
      id: q.id,
      prompt: q.prompt,
      options: Array.isArray(q.options) ? q.options : [],
      correctIndex: q.correctIndex,
      explanation: q.explanation,
    }))
  );
}

// ── THE ANSWER KEY IS SHOWN ONLY WHEN IT CAN NO LONGER BE USED ────────────
//
// The result page printed "Correct: <option>" and the explanation for every
// question after every attempt, next to a Retake button. A learner who failed
// -- or submitted blanks on purpose -- read the key and retook for 100%, so the
// pass mark measured nothing and max_attempts (added so that resubmitting until
// you pass would not turn an assessment into a formality) was defeated after
// one try.
//
// So the key and the explanations wait until retaking cannot gain anything:
// the learner has passed this quiz (on any attempt), or has used every attempt
// a capped quiz allows. Until then they still see which of their answers were
// wrong. Counted the same way the runner counts: submissions.
export async function retakeState(db: Db, quiz: Pick<Quiz, "id" | "maxAttempts">, userId: string) {
  const [mine] = await db
    .select({
      used: sql<number>`count(*)::int`,
      everPassed: sql<boolean>`coalesce(bool_or(${quizSubmissions.passed}), false)`,
    })
    .from(quizSubmissions)
    .where(and(eq(quizSubmissions.quizId, quiz.id), eq(quizSubmissions.userId, userId)));
  const attemptsLeft =
    quiz.maxAttempts == null ? null : Math.max(0, quiz.maxAttempts - (mine?.used ?? 0));
  const canRetake = attemptsLeft === null || attemptsLeft > 0;
  return { attemptsLeft, canRetake, revealKey: Boolean(mine?.everPassed) || !canRetake };
}
