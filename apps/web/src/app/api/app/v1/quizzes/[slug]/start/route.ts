// Start a quiz, or go on with the open attempt (spec 174, F16 R7). What is
// checked and recorded is what the website's page does: lib/quizzes/start.ts.
// The refusals are in packages/shared/src/api-contracts/app/quizzes.ts.

import { NextResponse } from "next/server";
import { db } from "@gml/db";
import type { QuizStartResponse } from "@gml/shared/api-contracts/app/quizzes";
import { apiRateLimit, appError, requireApiSession } from "@/lib/api-guards";
import { startAttempt } from "@/lib/quizzes/start";
import { answered } from "../../../shown";
import { auditExpired, quizBySlug, refused, takesSeveral } from "../../shared";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const gate = await requireApiSession(request);
  if (gate.response) return gate.response;
  const { id: userId, role } = gate.session.user;
  const limited = await apiRateLimit("app-quiz-start", userId, 30, 60_000);
  if (limited) return limited;
  const { slug } = await params;

  return answered("quiz start", async () => {
    const quiz = await quizBySlug(slug);
    const actor = { id: userId, role };
    const no = await refused(actor, quiz);
    if (no) return no;
    const started = await startAttempt(db, actor, quiz, { oneAnswerOnly: !takesSeveral(request) });
    if (!quiz || started.kind === "gone") return appError("not_found", 404);
    if (started.kind === "time_expired" && started.closedNow) await auditExpired(quiz, slug, userId);
    // Practice has no screen on the phone: it is done on the website.
    if (started.kind !== "ready") return appError(started.kind === "practice" ? "on_website" : started.kind, 409);
    // Closed between the opening and the reading (sent from another screen): she asks again.
    if (!started.attempt) return appError("attempt_closed", 409);
    const body: QuizStartResponse = { attemptId: started.attempt.id, title: quiz.title, remainingSeconds: started.remainingSeconds, questions: started.questions };
    return NextResponse.json(body, { headers: { "Cache-Control": "private, no-store" } });
  });
}
