// Send the answers of an open attempt (spec 174, F16 R7). Scored and recorded
// as the website's action does it: lib/quizzes/submit.ts. Never queued on the
// phone; safe to send again. packages/shared/src/api-contracts/app/quizzes.ts.

import { NextResponse } from "next/server";
import { db } from "@gml/db";
import { quizSubmitRequest, type QuizSubmitResponse } from "@gml/shared/api-contracts/app/quizzes";
import { apiRateLimit, appError, requireApiSession } from "@/lib/api-guards";
import { readJsonBody } from "@/lib/api-json";
import { recordAudit } from "@/lib/audit";
import { recordedFor, submitAttempt } from "@/lib/quizzes/submit";
import { answered } from "../../../shown";
import { auditExpired, quizBySlug, refused } from "../../shared";

export const dynamic = "force-dynamic";

const reply = (body: QuizSubmitResponse) => NextResponse.json(body, { headers: { "Cache-Control": "private, no-store" } });

export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const gate = await requireApiSession(request);
  if (gate.response) return gate.response;
  const { id: userId, role } = gate.session.user;
  const limited = await apiRateLimit("app-quiz-submit", userId, 30, 60_000);
  if (limited) return limited;
  const { slug } = await params;

  return answered("quiz submit", async () => {
    const quiz = await quizBySlug(slug);
    // Before anything she sent is read, as the refusal of her login always was.
    const no = await refused({ id: userId, role }, quiz);
    if (no) return no;
    const read = await readJsonBody(request);
    if (read.response) return read.response;
    const asked = quizSubmitRequest.safeParse(read.body);
    if (!asked.success) return appError("invalid_request", 400);
    const { attemptId, answers } = asked.data;
    if (!quiz) return appError("not_found", 404);
    const result = await submitAttempt(db, { id: userId, role }, quiz, attemptId, answers);
    if (result.kind !== "submitted") {
      // Sent again after a lost reply, or twice at once: what was recorded for
      // this attempt is the answer, also if the quiz has been switched off since.
      const recorded = await recordedFor(db, userId, quiz.id, attemptId);
      if (recorded) return reply(recorded);
      if (result.kind === "time_expired") await auditExpired(quiz, slug, userId);
      if (result.kind === "gone") return appError("not_found", 404);
      // Made a practice quiz meanwhile: nothing is stored, and a new start says where it is done.
      return appError(result.kind === "practice" ? "attempt_closed" : result.kind, 409);
    }
    const { kind: _, ...scored } = result;
    // The row the quiz page writes, with the same keys (spec 146).
    await recordAudit({
      action: "quiz.submit",
      entityType: "quiz_submission",
      entityId: scored.submissionId,
      userId,
      metadata: { quizSlug: slug, score: scored.score, passed: scored.passed, questionCount: scored.questionCount, answeredCount: scored.answeredCount },
    });
    return reply(scored);
  });
}
