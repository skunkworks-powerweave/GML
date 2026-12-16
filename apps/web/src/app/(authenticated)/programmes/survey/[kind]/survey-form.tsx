"use client";

// The questionnaire, one section at a time, then a review (MEL M3). The
// approved wording (English) and the 1-5 scale come from packages/shared; the
// words around them from mel.client.survey. Nothing is pre-selected. "Next" and
// "Save draft" save her answers as a draft; "Submit" sends all fifteen and is
// final. The server decides everything again (lib/mel/survey.ts): this only
// offers what it will accept, and shows its answer.

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { QUESTION_COUNT, SECTIONS, SCALE, type AnswerMap } from "@gml/shared/mel/questionnaire";
import { saveDraftAction, submitSurveyAction, type SurveyActionResult } from "../actions";

type Props = { kind: "baseline" | "endline"; initial: AnswerMap };

export function SurveyForm({ kind, initial }: Props) {
  const t = useTranslations("mel.client.survey");
  const router = useRouter();
  const [answers, setAnswers] = useState<AnswerMap>(initial);
  const [step, setStep] = useState(0); // 0..SECTIONS.length-1: a section; SECTIONS.length: review
  const [status, setStatus] = useState<{ kind: "idle" | "saving" | "saved" | "error"; text?: string }>({ kind: "idle" });
  const [pending, start] = useTransition();
  const top = useRef<HTMLDivElement>(null);
  const review = step === SECTIONS.length;
  const answered = Object.keys(answers).length;
  const left = QUESTION_COUNT - answered;

  const say = (r: SurveyActionResult) => {
    if (r.ok) return true;
    setStatus({ kind: "error", text: t(`errors.${r.error}`) });
    return false;
  };
  const go = (n: number) => {
    setStep(n);
    setStatus({ kind: "idle" });
    top.current?.scrollIntoView({ block: "start" });
  };
  const save = (then?: () => void) =>
    start(async () => {
      setStatus({ kind: "saving" });
      const r = await saveDraftAction(kind, answers);
      if (say(r)) {
        setStatus({ kind: "saved" });
        then?.();
      }
    });
  const submit = () =>
    start(async () => {
      setStatus({ kind: "saving" });
      const r = await submitSurveyAction(kind, answers);
      if (say(r)) router.refresh();
    });

  const section = SECTIONS[step];
  return (
    <div ref={top} data-survey-form data-kind={kind} style={{ display: "grid", gap: 14 }}>
      <div data-tour="survey-progress" style={{ display: "grid", gap: 4 }}>
        <div style={{ fontSize: 12, color: "var(--ink-3)", display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
          <span data-progress>{t("progress", { current: Math.min(step + 1, SECTIONS.length), total: SECTIONS.length })}</span>
          <span data-answered>{t("answered", { count: answered, total: QUESTION_COUNT })}</span>
        </div>
        <div role="progressbar" aria-label={t("answered", { count: answered, total: QUESTION_COUNT })} aria-valuemin={0} aria-valuemax={QUESTION_COUNT} aria-valuenow={answered} style={{ height: 6, background: "var(--line)", borderRadius: 3 }}>
          <div style={{ height: 6, width: `${(answered * 100) / QUESTION_COUNT}%`, background: "var(--lichen)", borderRadius: 3 }} />
        </div>
      </div>

      {!review && section ? (
        <section data-tour="survey-questions" className="card" data-section={section.id} style={{ padding: 14, display: "grid", gap: 16 }}>
          <div>
            <h2 style={{ fontWeight: 600, fontSize: 15 }}>
              {section.id}. {section.title}
            </h2>
            <p style={{ margin: "4px 0 0", fontSize: 12, color: "var(--ink-3)" }}>{t("scaleHint")}</p>
          </div>
          {section.questions.map((q) => (
            <fieldset key={q.id} data-question={q.id} style={{ border: 0, padding: 0, margin: 0, display: "grid", gap: 8 }}>
              <legend style={{ padding: 0, fontSize: 13, fontWeight: 500 }}>
                {q.number}. {q.title}
              </legend>
              {q.prompt.map((p, i) => (
                <p key={i} style={{ margin: 0, fontSize: 13 }}>
                  {p}
                </p>
              ))}
              <div role="radiogroup" aria-label={q.title} style={{ display: "grid", gap: 6 }}>
                {SCALE.map((s) => (
                  <label key={s.value} style={{ display: "flex", gap: 10, alignItems: "center", fontSize: 13, padding: "8px 10px", border: "1px solid var(--line-2)", borderRadius: 6, background: answers[q.id] === s.value ? "var(--card-hi)" : undefined }}>
                    <input
                      type="radio"
                      name={q.id}
                      value={s.value}
                      checked={answers[q.id] === s.value}
                      onChange={() => {
                        setAnswers((a) => ({ ...a, [q.id]: s.value }));
                        setStatus({ kind: "idle" });
                      }}
                      style={{ width: 18, height: 18, flex: "none" }}
                    />
                    <span>
                      <strong>{s.value}</strong> · {s.label}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
        </section>
      ) : (
        <section className="card" data-review style={{ padding: 14, display: "grid", gap: 12 }}>
          <h2 style={{ fontWeight: 600, fontSize: 15 }}>{t("reviewTitle")}</h2>
          {SECTIONS.map((s, index) => (
            <div key={s.id} style={{ display: "grid", gap: 4 }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "baseline" }}>
                <h3 style={{ fontSize: 13, fontWeight: 600 }}>
                  {s.id}. {s.title}
                </h3>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => go(index)}>
                  {t("change")}
                </button>
              </div>
              <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 2, fontSize: 13 }}>
                {s.questions.map((q) => (
                  <li key={q.id} data-review-question={q.id} data-value={answers[q.id] ?? ""}>
                    {q.number}. {q.title}: {answers[q.id] !== undefined ? <strong>{answers[q.id]}</strong> : <span style={{ color: "var(--rust)" }}>{t("notAnswered")}</span>}
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {left > 0 ? (
            <p role="status" data-left style={{ margin: 0, fontSize: 13, color: "var(--rust)" }}>
              {t("leftToAnswer", { count: left })}
            </p>
          ) : (
            <p style={{ margin: 0, fontSize: 13 }}>{t("submitWarning")}</p>
          )}
        </section>
      )}

      <div data-tour="survey-actions" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        {step > 0 ? (
          <button type="button" className="btn" disabled={pending} onClick={() => go(step - 1)}>
            {t("previous")}
          </button>
        ) : null}
        {!review ? (
          <button type="button" className="btn btn-primary" disabled={pending} onClick={() => (answered === 0 ? go(step + 1) : save(() => go(step + 1)))}>
            {step === SECTIONS.length - 1 ? t("review") : t("next")}
          </button>
        ) : (
          <button type="button" className="btn btn-primary" disabled={pending || left > 0} onClick={submit} data-submit>
            {pending ? t("submitting") : t("submit")}
          </button>
        )}
        <button type="button" className="btn btn-ghost" disabled={pending || answered === 0} onClick={() => save()}>
          {t("saveDraft")}
        </button>
        <span role="status" aria-live="polite" style={{ fontSize: 12, color: status.kind === "error" ? "var(--rust)" : "var(--ink-3)" }}>
          {status.kind === "saving" ? t("saving") : status.kind === "saved" ? t("saved") : status.text}
        </span>
      </div>
    </div>
  );
}
