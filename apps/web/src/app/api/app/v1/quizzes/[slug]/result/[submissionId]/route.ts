// The result of one attempt of hers, as the website's result page shows it
// (spec 174, F16 R7, D9): the right options and the explanations only once
// another try could not gain from them (lib/quizzes/result.ts). Her own results
// stay readable when the quiz is switched off or no longer shown.

import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@gml/db";
import { quizSubmissions } from "@gml/db/schema";
import { LEGACY_ROLES } from "@gml/shared/auth/roles";
import type { QuizResultResponse } from "@gml/shared/api-contracts/app/quizzes";
import { apiRateLimit, appError, requireApiRole } from "@/lib/api-guards";
import { quizGrader } from "@/lib/grading/quiz";
import { isUuid } from "@/lib/ids";
import { askedQuestions, retakeState } from "@/lib/quizzes/result";
import { quizShownTo } from "@/lib/quizzes/scope";
import { answered } from "../../../../shown";
import { quizBySlug } from "../../../shared";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ slug: string; submissionId: string }> }) {
  const gate = await requireApiRole(LEGACY_ROLES, request);
  if (gate.response) return gate.response;
  const { id: userId, role } = gate.session.user;
  const limited = await apiRateLimit("app-quiz-result", userId, 60, 60_000);
  if (limited) return limited;
  const { slug, submissionId } = await params;
  if (!isUuid(submissionId)) return appError("not_found", 404);

  return answered("quiz result", async () => {
    const quiz = await quizBySlug(slug);
    if (!quiz) return appError("not_found", 404);
    const [submission] = await db
      .select()
      .from(quizSubmissions)
      .where(and(eq(quizSubmissions.id, submissionId), eq(quizSubmissions.quizId, quiz.id), eq(quizSubmissions.userId, userId)))
      .limit(1);
    if (!submission) return appError("not_found", 404);

    const questions = await askedQuestions(db, quiz.id, submission.questionSnapshot);
    const { attemptsLeft, canRetake, revealKey } = await retakeState(db, quiz, userId);
    const shown = await quizShownTo(db, { id: userId, role }, quiz);
    const band = (await quizGrader(db, quiz)).bandOf(submission.score);
    const picks = new Map(submission.answers.map((a) => [a.questionId, a.selectedIndex]));
    const body: QuizResultResponse = {
      title: quiz.title,
      score: submission.score,
      passed: submission.passed,
      passThreshold: quiz.passThreshold,
      grade: band?.label ?? null,
      attemptsLeft,
      canRetake: canRetake && quiz.active && shown,
      keyShown: revealKey,
      questions: questions.map((q) => {
        const picked = picks.get(q.id);
        const selectedIndex = typeof picked === "number" ? picked : null;
        return {
          id: q.id,
          prompt: q.prompt,
          options: q.options,
          selectedIndex,
          correct: selectedIndex === q.correctIndex,
          ...(revealKey ? { correctIndex: q.correctIndex, explanation: q.explanation } : {}),
        };
      }),
    };
    return NextResponse.json(body, { headers: { "Cache-Control": "private, no-store" } });
  });
}
