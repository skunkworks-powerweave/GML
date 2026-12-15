// The ASCEND leadership-confidence questionnaire, defined once and
// administered twice (baseline, endline). Both administrations read this one
// module; there is no second copy of a question anywhere (D-03).
//
// A self-reported confidence scale, not an examination: there is no pass mark,
// no threshold and no "correct" answer. Averages are only ever taken over the
// answers that exist; a missing answer is not a zero.

import { QUESTIONNAIRE_CONTENT } from "./questionnaire-content";

export const QUESTIONNAIRE_KIND = "questionnaire" as const;
/** Bump (never edit) when any wording, question or scale value changes. */
export const QUESTIONNAIRE_VERSION = "ascend-confidence-v1";

export const SURVEY_KINDS = ["baseline", "endline"] as const;
export type SurveyKind = (typeof SURVEY_KINDS)[number];
export const isSurveyKind = (v: unknown): v is SurveyKind => typeof v === "string" && (SURVEY_KINDS as readonly string[]).includes(v);

/** What is stored in mel_instruments and hashed: the version and the approved text. */
export const QUESTIONNAIRE_INSTRUMENT = { version: QUESTIONNAIRE_VERSION, ...QUESTIONNAIRE_CONTENT } as const;

export type QuestionnaireQuestion = { id: string; number: number; title: string; prompt: readonly string[] };
export type QuestionnaireSection = { id: string; title: string; description: string | null; questions: readonly QuestionnaireQuestion[] };

export const SECTIONS: readonly QuestionnaireSection[] = QUESTIONNAIRE_CONTENT.sections as unknown as readonly QuestionnaireSection[];
export const QUESTIONS: readonly (QuestionnaireQuestion & { sectionId: string })[] = SECTIONS.flatMap((s) =>
  s.questions.map((q) => ({ ...q, sectionId: s.id })),
);
export const QUESTION_IDS: readonly string[] = QUESTIONS.map((q) => q.id);
export const QUESTION_COUNT = QUESTION_IDS.length;
export const SCALE: readonly { value: number; label: string }[] = QUESTIONNAIRE_CONTENT.scale;
export const SCALE_VALUES: readonly number[] = SCALE.map((s) => s.value);
export const SECTION_OF: Readonly<Record<string, string>> = Object.fromEntries(QUESTIONS.map((q) => [q.id, q.sectionId]));

export type AnswerMap = Record<string, number>;
export type AnswerCheck = { ok: true; answers: AnswerMap } | { ok: false; error: "not_object" | "unknown_question" | "bad_value" | "incomplete"; detail?: string };

/**
 * Check a map of question id -> 1..5. `complete` demands all 15. Nothing is
 * defaulted or coerced: a string "3", 3.5, 0 or an unknown key is refused.
 */
export function checkAnswers(input: unknown, complete: boolean): AnswerCheck {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return { ok: false, error: "not_object" };
  const out: AnswerMap = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (!QUESTION_IDS.includes(k)) return { ok: false, error: "unknown_question", detail: k };
    if (typeof v !== "number" || !Number.isInteger(v) || !SCALE_VALUES.includes(v)) return { ok: false, error: "bad_value", detail: k };
    out[k] = v;
  }
  if (complete) {
    const missing = QUESTION_IDS.filter((q) => out[q] === undefined);
    if (missing.length) return { ok: false, error: "incomplete", detail: missing.join(",") };
  }
  return { ok: true, answers: out };
}
