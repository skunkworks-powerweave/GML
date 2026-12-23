// Checking one answer of a practice quiz (spec 174, D9): the server says at
// once whether it is right, with the explanation, and stores nothing: no
// attempt, no result, no audit row. It only closes an attempt of hers that is
// still open from when the quiz was marked: a key shown here could be sent
// into that one. Until she practises, that attempt is still scored (submit.ts).

import "server-only";
import { and, eq, isNull, sql } from "drizzle-orm";
import { quizAttempts, type Quiz } from "@gml/db/schema";
import { isUuid } from "@/lib/ids";
import type { Actor, Db } from "@/lib/visibility";
import { isRight, rightIndexes } from "./answers";
import { quizShownTo } from "./scope";
import { newestVersion, rowQuestions, versionById } from "./versions";

export type Checked = { correct: boolean; rightIndexes: number[]; explanation: string | null };

/**
 * `versionId`: the version the page was asked from; null: none known. `picks`
 * is whatever was posted. null: nothing to say (not practice, not hers, the
 * question has gone, or no answer given).
 */
export async function checkAnswer(db: Db, actor: Actor, quiz: Quiz | undefined, versionId: string | null, questionId: string, picks: unknown): Promise<Checked | null> {
  if (!quiz || !quiz.active || !quiz.practice || !(await quizShownTo(db, actor, quiz))) return null;
  const version = versionId == null ? await newestVersion(db, quiz.id) : isUuid(versionId) ? await versionById(db, versionId) : undefined;
  if (versionId != null && !version) return null;
  // The key of a marked version is never given here, nor one of another quiz.
  if (version && (version.quizId !== quiz.id || !version.practice)) return null;
  const q = (version ? version.questions : await rowQuestions(db, quiz.id)).find((x) => x.id === questionId);
  if (!q || !Array.isArray(picks) || picks.length === 0) return null;
  if (!picks.every((i): i is number => Number.isInteger(i) && i >= 0 && i < q.options.length)) return null;
  const chosen = [...new Set(picks)].sort((a, b) => a - b);
  if (!q.correctIndexes && chosen.length !== 1) return null;
  await db
    .update(quizAttempts)
    .set({ closedAt: sql`now()` })
    .where(and(eq(quizAttempts.quizId, quiz.id), eq(quizAttempts.userId, actor.id), isNull(quizAttempts.closedAt)));
  return { correct: isRight(q, q.correctIndexes ? chosen : chosen[0]), rightIndexes: rightIndexes(q), explanation: q.explanation };
}
