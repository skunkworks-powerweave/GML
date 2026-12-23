// Send the answers of an open attempt (spec 174, F16 R7). Scored and recorded
// as the website's action does it: lib/quizzes/submit.ts. Never queued on the
// phone; safe to send again. packages/shared/src/api-contracts/app/quizzes.ts.

import { NextResponse } from "next/server";
import { db } from "@gml/db";
import { LEGACY_ROLES } from "@gml/shared/auth/roles";
import { quizSubmitRequest, type QuizSubmitResponse } from "@gml/shared/api-contracts/app/quizzes";
import { apiRateLimit, appError, requireApiRole } from "@/lib/api-guards";
import { readJsonBody } from "@/lib/api-json";
import { recordAudit } from "@/lib/audit";
import { recordedFor, submitAttempt } from "@/lib/quizzes/submit";
import { answered } from "../../../shown";
import { auditExpired, quizBySlug } from "../../shared";

export const dynamic = "force-dynamic";

const reply = (body: QuizSubmitResponse) => NextResponse.json(body, { headers: { "Cache-Control": "private, no-store" } });

export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const gate = await requireApiRole(LEGACY_ROLES, request);
  if (gate.response) return gate.response;
  const { id: userId, role } = gate.session.user;
  const limited = await apiRateLimit("app-quiz-submit", userId, 30, 60_000);
  if (limited) return limited;
  const read = await readJsonBody(request);
  if (read.response) return read.response;
  const asked = quizSubmitRequest.safeParse(read.body);
  if (!asked.success) return appError("invalid_request", 400);
  const { attemptId, answers } = asked.data;
  const { slug } = await params;

  return answered("quiz submit", async () => {
    const quiz = await quizBySlug(slug);
    if (!quiz) return appError("not_found", 404);
    const result = await submitAttempt(db, { id: userId, role }, quiz, attemptId, answers);
    if (result.kind !== "submitted") {
      // Sent again after a lost reply, or twice at once: what was recorded for
      // this attempt is the answer, also if the quiz has been switched off since.
      const recorded = await recordedFor(db, userId, quiz.id, attemptId);
      if (recorded) return reply(recorded);
      if (result.kind === "time_expired") await auditExpired(quiz, slug, userId);
      return result.kind === "gone" ? appError("not_found", 404) : appError(result.kind, 409);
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
