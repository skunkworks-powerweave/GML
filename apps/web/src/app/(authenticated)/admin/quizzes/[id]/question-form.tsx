"use client";

// The questions of a quiz as a form. It saves through the same saveQuizSchema
// as the JSON under "Advanced", and sends the questions only: the settings stay
// as they are. A question carries its id, so that it keeps it when moved.
// Words: adminData.client.questionForm and .problems.

import { useRef, useState, useTransition, type CSSProperties } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { move } from "@/components/workbook/editor/model";
import { quizProblems, type Problem } from "@/lib/quizzes/checks";
import { saveQuizSchema } from "./actions";

type Saved = { id?: string | null; prompt: string; options: string[]; correctIndex: number; correctIndexes?: number[] | null; marks?: number; explanation?: string | null };
type Option = { key: number; text: string; right: boolean };
type Question = { key: number; id: string | null; prompt: string; options: Option[]; marks: number; explanation: string };

let lastKey = 0;
const option = (text = "", right = false): Option => ({ key: ++lastKey, text, right });

export function fromQuestions(questions: Saved[]): Question[] {
  return questions.map((q) => {
    const right = q.correctIndexes ?? [q.correctIndex];
    return { key: ++lastKey, id: q.id ?? null, prompt: q.prompt, options: q.options.map((text, i) => option(text, right.includes(i))), marks: q.marks ?? 1, explanation: q.explanation ?? "" };
  });
}

export function toPayload(questions: Question[]) {
  return {
    questions: questions.map((q) => {
      const right = q.options.flatMap((o, i) => (o.right ? [i] : []));
      return {
        id: q.id,
        prompt: q.prompt,
        options: q.options.map((o) => o.text),
        correctIndex: right[0] ?? -1,
        correctIndexes: right.length > 1 ? right : null,
        marks: q.marks,
        explanation: q.explanation.trim() ? q.explanation : null,
      };
    }),
  };
}

const CONTROL: CSSProperties = { minHeight: 44, maxWidth: "100%" };
const TEXT: CSSProperties = { ...CONTROL, width: "100%", minWidth: 0, padding: "8px 10px", border: "1px solid var(--line)", borderRadius: "var(--r-2)", background: "var(--paper)", color: "var(--ink)", font: "inherit" };
const FIELD: CSSProperties = { display: "grid", gap: 3, fontSize: 12, color: "var(--ink-2)", minWidth: 0 };
const ROW: CSSProperties = { display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", minWidth: 0 };
// Only the faults of a question: the quiz's own settings are judged at approval.
const ANY_QUIZ = { practice: false, maxAttempts: null, timeLimitSeconds: null, rttSubjectId: null, programmeId: null, workflow: null, approved: true };

export function QuestionForm({ quizId, initial }: { quizId: string; initial: Saved[] }) {
  const t = useTranslations("adminData.client");
  const router = useRouter();
  const saved = JSON.stringify(toPayload(fromQuestions(initial)));
  const [from, setFrom] = useState(saved);
  const [questions, setQuestions] = useState(() => fromQuestions(initial));
  const [said, setSaid] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, start] = useTransition();
  const box = useRef<HTMLDivElement>(null);
  if (from !== saved) {
    setFrom(saved);
    setQuestions(fromQuestions(initial));
  }

  const payload = toPayload(questions);
  const dirty = JSON.stringify(payload) !== saved;
  const faults = questions.length ? quizProblems(ANY_QUIZ, payload.questions) : [];
  const sentence = (p: Problem) => t(`problems.${p.code}`, { n: p.question ?? 0 });

  /** Every edit goes through here: "Saved" must not stand beside something that is not. */
  const edit = (next: Question[]) => {
    setSaid(null);
    setQuestions(next);
  };
  const change = (i: number, next: Partial<Question>) => edit(questions.map((q, at) => (at === i ? { ...q, ...next } : q)));
  const changeOption = (i: number, j: number, next: Partial<Option>) => change(i, { options: questions[i]!.options.map((o, at) => (at === j ? { ...o, ...next } : o)) });
  const shift = (i: number, by: -1 | 1) => {
    const key = questions[i]!.key;
    edit(move(questions, i, by));
    // Keep the keyboard on the question that moved.
    requestAnimationFrame(() => {
      const at = box.current?.querySelector(`[data-q="${key}"]`);
      (at?.querySelector<HTMLButtonElement>(`[data-move="${by}"]:not(:disabled)`) ?? at?.querySelector<HTMLButtonElement>("[data-move]:not(:disabled)"))?.focus();
    });
  };

  const save = () => {
    // The server's own words for this one name a field of the JSON.
    const unticked = faults.find((p) => p.code === "no_answer");
    if (unticked) return setSaid({ ok: false, message: sentence(unticked) });
    start(async () => {
      const result = await saveQuizSchema(quizId, JSON.stringify(payload));
      if (!result.ok) return setSaid({ ok: false, message: result.message || result.error });
      setSaid({ ok: true, message: t("questionForm.saved", { count: result.questionCount }) });
      // Pending until the saved questions are here: they replace the ones on the screen.
      start(() => router.refresh());
    });
  };

  return (
    <div ref={box} data-tour="quiz-questions" style={{ display: "grid", gap: 12, minWidth: 0 }}>
      <h2 style={{ fontSize: 15, margin: 0 }}>{t("questionForm.heading")}</h2>
      {questions.map((q, i) => (
        <fieldset key={q.key} data-q={q.key} disabled={pending} className="card" style={{ padding: 14, display: "grid", gap: 10, minWidth: 0, margin: 0 }}>
          <legend style={{ fontWeight: 600, fontSize: 14 }}>{t("questionForm.question", { n: i + 1 })}</legend>
          <label style={FIELD}>
            {t("questionForm.prompt")}
            <textarea rows={2} value={q.prompt} onChange={(e) => change(i, { prompt: e.target.value })} style={{ ...TEXT, resize: "vertical" }} />
          </label>
          <p style={{ margin: 0, fontSize: 12, color: "var(--ink-3)" }}>{t("questionForm.tick")}</p>
          {q.options.map((o, j) => (
            <div key={o.key} style={ROW}>
              <label style={{ ...ROW, ...CONTROL, flexWrap: "nowrap", fontSize: 12 }}>
                <input type="checkbox" checked={o.right} onChange={(e) => changeOption(i, j, { right: e.target.checked })} style={{ width: 20, height: 20 }} />
                {t("questionForm.right")}
              </label>
              <input aria-label={t("questionForm.option", { n: j + 1 })} value={o.text} onChange={(e) => changeOption(i, j, { text: e.target.value })} style={{ ...TEXT, width: "auto", flex: "1 1 180px" }} />
              <button type="button" className="btn btn-sm" style={CONTROL} disabled={q.options.length <= 2} aria-label={t("questionForm.removeOptionNamed", { n: j + 1 })} onClick={() => change(i, { options: q.options.filter((x) => x.key !== o.key) })}>
                {t("questionForm.remove")}
              </button>
            </div>
          ))}
          <div style={ROW}>
            <button type="button" className="btn btn-sm" style={CONTROL} onClick={() => change(i, { options: [...q.options, option()] })}>
              {t("questionForm.addOption")}
            </button>
          </div>
          <label style={{ ...FIELD, maxWidth: 120 }}>
            {t("questionForm.marks")}
            <input type="number" min={1} max={20} value={q.marks || ""} onChange={(e) => change(i, { marks: Number(e.target.value) })} style={TEXT} />
          </label>
          <label style={FIELD}>
            {t("questionForm.explanation")}
            <textarea rows={2} value={q.explanation} onChange={(e) => change(i, { explanation: e.target.value })} style={{ ...TEXT, resize: "vertical" }} />
          </label>
          <div style={ROW}>
            <button type="button" className="btn btn-sm" style={CONTROL} data-move="-1" disabled={i === 0} aria-label={t("questionForm.upNamed", { n: i + 1 })} onClick={() => shift(i, -1)}>
              {t("questionForm.up")}
            </button>
            <button type="button" className="btn btn-sm" style={CONTROL} data-move="1" disabled={i === questions.length - 1} aria-label={t("questionForm.downNamed", { n: i + 1 })} onClick={() => shift(i, 1)}>
              {t("questionForm.down")}
            </button>
            <button type="button" className="btn btn-sm" style={{ ...CONTROL, marginLeft: "auto" }} aria-label={t("questionForm.removeQuestionNamed", { n: i + 1 })} onClick={() => edit(questions.filter((x) => x.key !== q.key))}>
              {t("questionForm.removeQuestion")}
            </button>
          </div>
        </fieldset>
      ))}
      {faults.length ? (
        <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: "var(--rust)" }}>
          {faults.map((p) => (
            <li key={`${p.code}${p.question ?? ""}`}>{sentence(p)}</li>
          ))}
        </ul>
      ) : null}
      <div style={ROW}>
        <button type="button" className="btn" style={CONTROL} disabled={pending} onClick={() => edit([...questions, { key: ++lastKey, id: null, prompt: "", options: [option(), option()], marks: 1, explanation: "" }])}>
          {t("questionForm.addQuestion")}
        </button>
        <button type="button" className="btn btn-primary" style={CONTROL} disabled={!dirty || pending} onClick={save}>
          {pending ? t("questionForm.saving") : t("questionForm.save")}
        </button>
        <button type="button" className="btn" style={CONTROL} disabled={!dirty || pending} onClick={() => edit(fromQuestions(initial))}>
          {t("questionForm.discard")}
        </button>
      </div>
      <p role="status" style={{ margin: 0, fontSize: 13, color: said?.ok === false ? "var(--rust)" : "var(--ink-2)" }}>
        {said?.message ?? (dirty ? t("questionForm.unsaved") : "")}
      </p>
    </div>
  );
}
