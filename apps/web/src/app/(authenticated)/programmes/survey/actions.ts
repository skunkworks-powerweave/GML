"use server";

// Save or submit the baseline / endline questionnaire (MEL M3). The participant's
// OWN login only: requireRole runs first and lib/mel/survey.ts finds her profile
// and enrolment from the session; no participant, enrolment or response id is
// accepted. Availability (window + consent) is checked there, under lock, so
// these actions are no looser than the page. Answers come as a plain
// { Q1: 1..5 } map and are checked again there; the result is a fixed code.

import { revalidatePath } from "next/cache";
import { db } from "@gml/db";
import { requireRole } from "@/lib/guards";
import { saveDraft, submitSurvey, type SurveyError } from "@/lib/mel/survey";

export type SurveyActionResult =
  | { ok: true; answered?: number }
  | { ok: false; error: SurveyError; missing?: string[] };

export async function saveDraftAction(kind: string, answers: unknown): Promise<SurveyActionResult> {
  const session = await requireRole(["member", "teacher"]);
  const result = await saveDraft(db, { id: session.user.id, role: session.user.role }, kind, answers);
  return result.ok ? { ok: true, answered: result.answered } : { ok: false, error: result.error };
}

export async function submitSurveyAction(kind: string, answers: unknown): Promise<SurveyActionResult> {
  const session = await requireRole(["member", "teacher"]);
  const result = await submitSurvey(db, { id: session.user.id, role: session.user.role }, kind, answers);
  if (result.ok) {
    revalidatePath("/programmes");
    return { ok: true };
  }
  return { ok: false, error: result.error, missing: result.missing };
}
