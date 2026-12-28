// The baseline and endline questionnaire (MEL M3), online only: what the page
// /programmes/survey/{kind} shows (surveyView) and what its two actions do
// (saveDraft, submitSurvey). Whether it may be answered is decided there.

import { NextResponse } from "next/server";
import { db } from "@gml/db";
import { surveyRequest, type SurveyResponse } from "@gml/shared/api-contracts/app/ascend";
import { QUESTIONNAIRE_CONTENT } from "@gml/shared/mel/questionnaire-content";
import { isSurveyKind } from "@gml/shared/mel/questionnaire";
import { apiRateLimit, appError, requireApiRole, requireApiSession } from "@/lib/api-guards";
import { readJsonBody } from "@/lib/api-json";
import { saveDraft, submitSurvey, surveyView, type SurveyError } from "@/lib/mel/survey";
import { answered } from "../../shown";

export const dynamic = "force-dynamic";

/** Every other refusal is a 409: it is not the time for it. */
const STATUS: Partial<Record<SurveyError, number>> = { forbidden: 403, invalid: 400, not_found: 404, failed: 503 };
const headers = { "Cache-Control": "private, no-store" };
type Params = { params: Promise<{ kind: string }> };

export async function GET(request: Request, { params }: Params) {
  const gate = await requireApiSession(request);
  if (gate.response) return gate.response;
  const userId = gate.session.user.id;
  const limited = await apiRateLimit("app-survey", userId, 60, 60_000);
  if (limited) return limited;
  const { kind } = await params;
  if (!isSurveyKind(kind)) return appError("not_found", 404);

  return answered("survey", async () => {
    const view = await surveyView(db, userId, kind);
    if (view.state === "no_profile") return appError("not_found", 404);
    const blocked = view.state === "blocked" ? view : null;
    const window = view.state === "submitted" ? null : view.window;
    const body: SurveyResponse = {
      state: view.state,
      reason: blocked?.reason ?? null,
      consent: blocked?.consent ?? null,
      requires: blocked?.requires ?? null,
      opensAt: window?.opensAt?.toISOString() ?? null,
      closesAt: window?.closesAt?.toISOString() ?? null,
      answers: view.response?.answers ?? {},
      submittedAt: view.response?.submittedAt?.toISOString() ?? null,
      instrument: blocked ? null : QUESTIONNAIRE_CONTENT,
    };
    return NextResponse.json(body, { headers });
  });
}

export async function POST(request: Request, { params }: Params) {
  const gate = await requireApiRole(["member", "teacher"], request);
  if (gate.response) return gate.response;
  const { id, role } = gate.session.user;
  const limited = await apiRateLimit("app-survey", id, 60, 60_000);
  if (limited) return limited;
  const { kind } = await params;
  if (!isSurveyKind(kind)) return appError("not_found", 404);
  const read = await readJsonBody(request, { maxBytes: 16 * 1024 });
  if (read.response) return read.response;
  const asked = surveyRequest.safeParse(read.body);
  if (!asked.success) return appError("invalid_request", 400);
  const { action, answers } = asked.data;

  return answered("survey", async () => {
    const r = action === "save" ? await saveDraft(db, { id, role }, kind, answers) : await submitSurvey(db, { id, role }, kind, answers);
    if (!r.ok) return appError(r.error, STATUS[r.error] ?? 409);
    return NextResponse.json({ answered: "answered" in r ? r.answered : null }, { headers });
  });
}
