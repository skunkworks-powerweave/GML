"use client";

// A practice quiz (spec 174, D9): one question at a time, checked on the server
// and answered with its explanation at once. Nothing is saved, here or there, so
// a reload starts again. One layout for desktop and phone.

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import type { Checked } from "@/lib/quizzes/practice";
import { PickedMark } from "./PickedMark";

export type PracticeRunnerProps = {
  slug: string;
  title: string;
  /** The version the questions were read from; null when the quiz has none. */
  versionId: string | null;
  questions: Array<{ id: string; prompt: string; options: string[]; multiple?: boolean }>;
  checkAction: (slug: string, versionId: string | null, questionId: string, picks: number[]) => Promise<Checked | null>;
};

export function PracticeRunner({ slug, title, versionId, questions, checkAction }: PracticeRunnerProps) {
  const t = useTranslations("rtt.client.quizRunner");
  const [idx, setIdx] = useState(0);
  const [picks, setPicks] = useState<number[]>([]);
  const [checked, setChecked] = useState<Checked | null>(null);
  const [failed, setFailed] = useState(false);
  const [right, setRight] = useState(0);
  const [isPending, startTransition] = useTransition();
  const total = questions.length;
  const q = questions[idx];

  const onPick = (i: number) => {
    if (checked || isPending) return;
    setFailed(false);
    if (!q!.multiple) setPicks([i]);
    else setPicks((had) => (had.includes(i) ? had.filter((n) => n !== i) : [...had, i]));
  };
  const onCheck = () =>
    startTransition(async () => {
      setFailed(false);
      const answer = await checkAction(slug, versionId, q!.id, picks).catch(() => null);
      if (!answer) return setFailed(true);
      setChecked(answer);
      if (answer.correct) setRight((n) => n + 1);
    });
  // One past the last question is the end screen.
  const goTo = (n: number) => {
    setIdx(n);
    setPicks([]);
    setChecked(null);
    setFailed(false);
  };
  const button = { minHeight: 44 };

  return (
    <div>
      <div className="page-header">
        <div className="label">{t("quiz")}</div>
        <h1 style={{ fontFamily: "var(--serif)", fontSize: 26, marginTop: 4 }}>{title}</h1>
        <p style={{ color: "var(--ink-3)", fontSize: 13, marginTop: 4 }}>{t("practiceNote")}</p>
      </div>
      <div className="page-body" style={{ display: "grid", placeItems: "center" }}>
        <div className="card card-hi" style={{ width: "100%", maxWidth: 640, padding: 20 }}>
          {total === 0 ? (
            <p style={{ margin: 0 }}>{t("noQuestions")}</p>
          ) : !q ? (
            <div role="status" style={{ display: "grid", gap: 12, justifyItems: "start" }}>
              <p style={{ margin: 0, fontSize: 16 }}>{t("practiceDone", { right, total })}</p>
              <button
                type="button"
                className="btn"
                style={button}
                onClick={() => {
                  setRight(0);
                  goTo(0);
                }}
              >
                {t("startAgain")}
              </button>
            </div>
          ) : (
            <>
              <div className="mono" style={{ fontSize: 11, color: "var(--ink-3)" }}>
                {t("question", { number: idx + 1 })} · {idx + 1} / {total}
              </div>
              <h2 style={{ fontFamily: "var(--serif)", fontSize: 22, marginTop: 8, lineHeight: 1.3 }}>{q.prompt}</h2>
              {q.multiple ? <p style={{ margin: "8px 0 0", fontSize: 13 }}>{t("chooseSeveral")}</p> : null}
              <div style={{ display: "grid", gap: 8, marginTop: 16 }}>
                {q.options.map((opt, i) => {
                  const isSel = picks.includes(i);
                  const isRightOne = checked?.rightIndexes.includes(i);
                  return (
                    <button
                      key={i}
                      type="button"
                      onClick={() => onPick(i)}
                      aria-pressed={isSel}
                      // Not `disabled`: the answered options stay readable in the tab order.
                      aria-disabled={checked ? true : undefined}
                      style={{
                        ...button,
                        textAlign: "left",
                        padding: "12px 14px",
                        background: isSel ? "var(--ink)" : "var(--paper)",
                        color: isSel ? "var(--paper)" : "var(--ink)",
                        border: "1px solid " + (isSel ? "var(--ink)" : "var(--line)"),
                        borderRadius: 8,
                        fontSize: 14,
                        cursor: checked ? "default" : "pointer",
                        display: "flex",
                        flexWrap: "wrap",
                        gap: 12,
                        alignItems: "center",
                      }}
                    >
                      <span className="mono" style={{ fontSize: 11, fontWeight: 600 }}>
                        {String.fromCharCode(65 + i)}
                      </span>
                      <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{opt}</span>
                      {/* In words, so that colour is never the only sign. */}
                      {isRightOne ? <span style={{ fontSize: 11, fontWeight: 600 }}>{t("rightAnswer")}</span> : null}
                      {isSel ? <PickedMark /> : null}
                    </button>
                  );
                })}
              </div>
              <div role="status" style={{ marginTop: checked || failed ? 16 : 0, fontSize: 14 }}>
                {checked ? (
                  <>
                    <strong style={{ color: checked.correct ? "var(--lichen)" : "var(--rust)" }}>{t(checked.correct ? "correct" : "incorrect")}</strong>
                    {checked.explanation ? <p style={{ margin: "6px 0 0", whiteSpace: "pre-wrap" }}>{checked.explanation}</p> : null}
                  </>
                ) : failed ? (
                  <span style={{ color: "var(--rust)" }}>{t("checkFailed")}</span>
                ) : null}
              </div>
              <div style={{ marginTop: 20 }}>
                {checked ? (
                  <button type="button" className="btn btn-primary" style={button} onClick={() => goTo(idx + 1)}>
                    {t(idx === total - 1 ? "finish" : "next")}
                  </button>
                ) : (
                  <button type="button" className="btn btn-primary" style={button} disabled={picks.length === 0 || isPending} onClick={onCheck}>
                    {t(isPending ? "checking" : "check")}
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
