// The result of one attempt of hers, as the website's result page shows it
// (spec 174, F16 R7, D9): the right options and the explanations only once
// another try could not gain from them (lib/quizzes/result.ts). Her own results
// stay readable when the quiz is switched off or no longer shown.

import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@gml/db";
import { quizSubmissions } from "@gml/db/schema";
import type { QuizResultResponse } from "@gml/shared/api-contracts/app/quizzes";
import { apiRateLimit, appError, requireApiSession } from "@/lib/api-guards";
import { quizGrader } from "@/lib/grading/quiz";
import { isUuid } from "@/lib/ids";
import { isRight, pickedOf, rightIndexes } from "@/lib/quizzes/answers";
import { askedQuestions, passMark, retakeState } from "@/lib/quizzes/result";
import { quizAccess } from "@/lib/quizzes/scope";
import { answered } from "../../../../shown";
import { quizBySlug, refused, takesSeveral } from "../../../shared";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ slug: string; submissionId: string }> }) {
  const gate = await requireApiSession(request);
  if (gate.response) return gate.response;
  const { id: userId, role } = gate.session.user;
  const limited = await apiRateLimit("app-quiz-result", userId, 60, 60_000);
  if (limited) return limited;
  const { slug, submissionId } = await params;
  if (!isUuid(submissionId)) return appError("not_found", 404);

  return answered("quiz result", async () => {
    const actor = { id: userId, role };
    const quiz = await quizBySlug(slug);
    const no = await refused(actor, quiz);
    if (no) return no;
    if (!quiz) return appError("not_found", 404);
    const access = await quizAccess(db, actor, quiz);
    // A programme quiz is not there for somebody who has left, results and all.
    if (quiz.programmeId && !access) return appError("not_found", 404);
    const [submission] = await db
      .select()
      .from(quizSubmissions)
      .where(and(eq(quizSubmissions.id, submissionId), eq(quizSubmissions.quizId, quiz.id), eq(quizSubmissions.userId, userId)))
      .limit(1);
    if (!submission) return appError("not_found", 404);

    const questions = await askedQuestions(db, quiz.id, submission.questionSnapshot);
    if (!takesSeveral(request) && questions.some((q) => q.correctIndexes)) return appError("on_website", 409);
    const { attemptsLeft, canRetake, revealKey } = await retakeState(db, quiz, userId);
    const band = (await quizGrader(db, quiz)).bandOf(submission.score);
    const picks = new Map(submission.answers.map((a) => [a.questionId, pickedOf(a)]));
    const body: QuizResultResponse = {
      title: quiz.title,
      score: submission.score,
      passed: submission.passed,
      passThreshold: await passMark(db, quiz.passThreshold, submission.versionId),
      grade: band?.label ?? null,
      attemptsLeft,
      canRetake: canRetake && quiz.active && access === "take",
      keyShown: revealKey,
      questions: questions.map((q) => {
        const picked = picks.get(q.id);
        const several = q.correctIndexes ? { multiple: true as const, selectedIndexes: Array.isArray(picked) ? picked : [] } : {};
        return {
          id: q.id,
          prompt: q.prompt,
          options: q.options,
          selectedIndex: typeof picked === "number" ? picked : null,
          ...several,
          correct: isRight(q, picked),
          ...(revealKey ? { correctIndex: q.correctIndex, ...(q.correctIndexes ? { correctIndexes: rightIndexes(q) } : {}), explanation: q.explanation } : {}),
        };
      }),
    };
    return NextResponse.json(body, { headers: { "Cache-Control": "private, no-store" } });
  });
}
