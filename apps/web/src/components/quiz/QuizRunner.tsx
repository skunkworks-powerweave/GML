"use client";

// QuizRunner — multiple-choice quiz client component.
// Ports `LMS GML Frontend/forms.jsx::QuizRunner` (lines 157-266) into a real
// Next.js client component. Owns:
//   - Per-question A/B/C/D radio selection
//   - Progress bar + "x / y" counter
//   - Previous / Next / Submit navigation
//   - Calls `submitQuizAttempt` server action on Submit
//
// The component is intentionally dumb about scoring — grading happens entirely
// server-side via the server action passed in from the parent page. The UI only
// collects answers and redirects to the result page on submit.
//
// Spec 159 — Workflow Run 15 audit-closure MISS: optional time-limit
// countdown. When `timeLimitSeconds` is set on the quiz, the runner shows a
// mono-font countdown banner ("08:42 remaining"). The banner shifts to
// var(--rust) under 60 seconds remaining. On 00:00 the runner submits
// whatever state it has — same wire shape as a click on the Submit button,
// but with every unanswered question carrying `selectedIndex: null` per the
// spec 146 contract. The countdown uses setInterval + a useEffect cleanup
// so navigating away tears the timer down cleanly.

import { useEffect, useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { sent } from "@/lib/quizzes/answers";
import { PickedMark } from "./PickedMark";
import { useQuizAnswers } from "./answer-drafts";
import { loadLatencyMs } from "./deadline";
import { TIME_UP_NOTHING_SENT, timeWarning } from "./time-warning";
import { ConfirmButton } from "@/components/ui/ConfirmDialog";

export type QuizRunnerQuestion = {
  id: string;
  prompt: string;
  options: string[];
  /** Several right answers (spec 174): every one of them is to be picked. */
  multiple?: boolean;
};

export type QuizRunnerProps = {
  slug: string;
  title: string;
  questions: QuizRunnerQuestion[];
  // Spec 159 — optional time-limit in seconds. null/undefined = untimed.
  timeLimitSeconds?: number | null;
  // The quiz_attempts row this runner was rendered for. Every submit names it,
  // so a runner left open on an earlier attempt cannot close a newer one
  // (W3-19); "" when there is none, which the action refuses.
  attemptId: string;
  // Whose attempt it is: with the attempt id, the key the answers are kept
  // under in this tab so a reload does not lose them (answer-drafts.ts).
  userId?: string | null;
  // The database's clock (epoch ms) as the page rendered: what the page took
  // to arrive comes off the countdown (deadline.ts, W3-18).
  serverNowMs?: number | null;
  // Server action — receives slug + attempt id + answers; redirects to /quizzes/[slug]/result/[id].
  // Spec 146: client sends ALL questions; skipped answers carry
  // `selectedIndex: null` so the server can count them as wrong (0 points)
  // instead of silently shrinking the denominator.
  submitAction: (
    slug: string,
    attemptId: string,
    answers: Array<{ questionId: string; selectedIndex: number | null }>,
  ) => Promise<void>;
};

// Spec 159 — format a non-negative number of seconds as MM:SS for the
// countdown banner. Clamped at 0 (no negative-time flash if a tick fires
// after the auto-submit has already redirected). The pad is fine for
// timers up to 99:59 (5999 s); the DB CHECK caps the field at 7200s so
// the worst case is 120:00 which renders without surprise.
function formatRemaining(s: number): string {
  const clamped = Math.max(0, Math.floor(s));
  const mm = Math.floor(clamped / 60)
    .toString()
    .padStart(2, "0");
  const ss = (clamped % 60).toString().padStart(2, "0");
  return `${mm}:${ss}`;
}

export function QuizRunner({
  slug,
  title,
  questions,
  timeLimitSeconds,
  attemptId,
  userId,
  serverNowMs,
  submitAction,
}: QuizRunnerProps) {
  const t = useTranslations("rtt.client.quizRunner");
  const [idx, setIdx] = useState(0);
  // selected[questionId] = chosen option index (0-based).
  // Kept in this tab's sessionStorage as they are picked and restored for
  // the same attempt, so a reload or a stray tap does not lose them (W3-20).
  const [selected, pickAnswer] = useQuizAnswers(userId, slug, attemptId, questions);
  const [isPending, startTransition] = useTransition();
  const [serverErr, setServerErr] = useState<string | null>(null);
  // Spec 159 — countdown state. null = untimed quiz; non-null = seconds
  // left until auto-submit. We seed it from the prop once (the useEffect
  // dep array is intentionally [] so a parent re-render does NOT reset
  // the timer mid-attempt).
  const [remaining, setRemaining] = useState<number | null>(
    typeof timeLimitSeconds === "number" ? timeLimitSeconds : null,
  );
  // The limit the attempt opened with, seeded once like `remaining`: which
  // spoken warnings are due depends on it (time-warning.ts).
  const [openedWith] = useState(() => (typeof timeLimitSeconds === "number" ? timeLimitSeconds : 0));
  // The time ran out with nothing to send (see the countdown effect). True
  // from the start for a runner handed no time at all.
  const [nothingSent, setNothingSent] = useState(
    () => typeof timeLimitSeconds === "number" && timeLimitSeconds <= 0,
  );
  // Spec 159 — a ref so the interval tick can call the latest selection
  // map / submit path without re-arming the timer when those change.
  const selectedRef = useRef(selected);
  const submittedRef = useRef(false);
  const questionsRef = useRef(questions);
  // Assigned in an effect, never in the render body. Writing to a ref during
  // render is a render-phase side effect (react-hooks/refs) and is unsafe
  // under StrictMode's double render and concurrent features. No dep array
  // means this runs after every commit, preserving the "always latest"
  // contract. Safe because both refs are read only inside the countdown interval callback.
  useEffect(() => {
    selectedRef.current = selected;
    questionsRef.current = questions;
  });

  // Spec 159 — countdown effect. Mounted ONCE on first render; reads the
  // initial `timeLimitSeconds` prop. When the time is up it fires the
  // auto-submit (idempotent via submittedRef so a race between the tick and
  // a manual click can't double-submit). The cleanup function clears the
  // interval so navigating away tears the timer down. Empty dep array is
  // intentional: we don't want a parent re-render to reset the timer
  // mid-attempt (a NEW attempt remounts the runner -- the page keys it).
  //
  // COUNTED AGAINST A DEADLINE, NOT BY TICKS. It used to subtract one per
  // interval callback, but a phone with its screen locked, or a background
  // tab, runs no callbacks -- so it came back showing more time than the
  // server allows. The remaining time is now recomputed from the deadline on
  // every tick, so a suspended timer catches up the moment it runs again.
  //
  // FIRES ONCE. The interval is cleared when the auto-submit goes. It used to
  // keep ticking at 00:00 and re-arm on a refused submit, so after the server
  // bounced a late attempt the runner POSTed the same answers again one second
  // later. If the auto-submit fails, the error is shown and Submit still works.
  //
  // NOTHING CHOSEN IN NO TIME IS NOT AN ANSWER (W3-17). A runner that appears
  // with no time left gave the learner no second to answer, so an empty
  // selection then is not their answer: sending it only recorded a 0% and, on
  // a capped quiz, used up an attempt. It is not sent. Anything that IS chosen
  // by the first tick still goes, as at any other 00:00. (The page mounts no
  // runner for an attempt with no time left; this covers a load that took
  // longer than the time there was.)
  //
  // FROM WHEN THE PAGE RENDERED, NOT WHEN IT ARRIVED (W3-18). The seconds
  // left were measured as the page rendered; counting them from mount added
  // the page's delivery and hydration time to the countdown, and that time
  // was paid out of the server's submit grace. It is taken off here
  // (deadline.ts).
  useEffect(() => {
    if (typeof timeLimitSeconds !== "number") return;
    const mountedAt = Date.now();
    const deadline = mountedAt + timeLimitSeconds * 1000 - loadLatencyMs(serverNowMs, mountedAt);
    const hadTime = deadline > mountedAt;
    // Auto-submit closure — reads from refs so it always sees the latest
    // selection map and the latest question list, even though the effect
    // captured the initial values.
    const autoSubmit = () => {
      if (submittedRef.current) return;
      const live = selectedRef.current;
      if (!hadTime && Object.keys(live).length === 0) {
        setNothingSent(true);
        return;
      }
      setNothingSent(false);
      submittedRef.current = true;
      const answers = sent(questionsRef.current.map((qq) => ({
        questionId: qq.id,
        selectedIndex: live[qq.id] === undefined ? null : live[qq.id],
      })));
      // Fire-and-forget: same shape as the manual onSubmit but without
      // the useTransition wrapper (we're already inside an interval
      // callback, not a render path).
      submitAction(slug, attemptId, answers).catch((e: unknown) => {
        setServerErr((e as Error).message);
        submittedRef.current = false; // a manual Submit may retry
      });
    };
    const id = setInterval(() => {
      const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setRemaining(left);
      if (left === 0) {
        clearInterval(id);
        autoSubmit();
      }
    }, 1000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (questions.length === 0) {
    return (
      <div className="card card-hi" style={{ padding: 32, textAlign: "center" }}>
        <h2 style={{ fontFamily: "var(--serif)", fontSize: 20, margin: 0 }}>
          {t("noQuestions")}
        </h2>
        <p style={{ color: "var(--ink-3)", marginTop: 8, fontSize: 13 }}>
          {t("noQuestionsBody")}
        </p>
      </div>
    );
  }

  const q = questions[idx];
  const totalCount = questions.length;
  const progressPct = ((idx + 1) / totalCount) * 100;
  const selection = selected[q.id];
  const isLast = idx === totalCount - 1;

  const onPick = (i: number) => pickAnswer(q.id, i);
  // What the polite region says (time-warning.ts): a key, "" for nothing.
  const warning = remaining === null ? "" : nothingSent ? TIME_UP_NOTHING_SENT : timeWarning(remaining, openedWith);

  const onSubmit = () => {
    // Spec 146 — grading-bug fix. Send EVERY question, with
    // `selectedIndex: null` for any the learner skipped. Before this fix
    // we filtered to "answered only", which caused the server to grade
    // against a shorter list than the DB held and silently turned
    // skipped questions into a free pass on the denominator. Skipped
    // questions are now graded as wrong (0 points) — the learner had
    // the chance to answer and chose not to.
    // Spec 159 — mark submittedRef so the auto-submit tick can't fire
    // a second submit if the user happens to click Submit exactly at
    // the 0-second boundary.
    if (submittedRef.current) return;
    submittedRef.current = true;
    const answers = sent(questions.map((qq) => ({
      questionId: qq.id,
      selectedIndex: selected[qq.id] === undefined ? null : selected[qq.id],
    })));
    setServerErr(null);
    startTransition(async () => {
      try {
        await submitAction(slug, attemptId, answers);
      } catch (e) {
        setServerErr((e as Error).message);
        submittedRef.current = false;
      }
    });
  };

  return (
    <div>
      <div className="page-header">
        <div
          style={{
            display: "flex",
            alignItems: "flex-end",
            justifyContent: "space-between",
            gap: 16,
          }}
        >
          <div>
            <div className="label">{t("quiz")}</div>
            <h1 style={{ fontFamily: "var(--serif)", fontSize: 26, marginTop: 4 }}>{title}</h1>
            <p style={{ color: "var(--ink-3)", marginTop: 4 }}>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <span className="chip">{t("questionCount", { count: totalCount })}</span>
                <span className="chip chip-saffron">{t("multipleChoice")}</span>
              </span>
            </p>
          </div>
          <div className="mono" style={{ fontSize: 14, color: "var(--ink-3)" }}>
            {idx + 1} / {totalCount}
          </div>
        </div>
        {/* Spec 159 — countdown banner. Only renders when the quiz has a
            time limit. The banner shifts to var(--rust) under 60s
            remaining so the learner has a clear last-minute cue. The
            data-testid attribute makes the banner scrapable by the
            governance test (and any future Playwright integration).
            role="timer" and NOT a live region: the value changes every
            second, and aria-live="polite" here had a screen reader read out
            every tick. The region after it speaks at 5 minutes, 1 minute and
            time up only (F135). */}
        {remaining !== null ? (
          <div
            data-testid="quiz-countdown"
            role="timer"
            style={{
              marginTop: 12,
              padding: "8px 12px",
              background:
                remaining < 60 ? "var(--rust-soft)" : "var(--paper-2)",
              border:
                "1px solid " +
                (remaining < 60 ? "var(--rust)" : "var(--line)"),
              borderRadius: "var(--r-2)",
              fontFamily: "var(--mono)",
              fontSize: 13,
              color: remaining < 60 ? "var(--rust)" : "var(--ink)",
              display: "inline-flex",
              alignItems: "center",
              gap: 8,
            }}
          >
            <span style={{ fontSize: 11, opacity: 0.7 }}>
              {t("timeRemaining")}
            </span>
            <span style={{ fontWeight: 600 }}>
              {formatRemaining(remaining)}
            </span>
          </div>
        ) : null}
        {remaining !== null ? (
          <span role="status" className="sr-only" data-testid="quiz-time-warning">
            {warning ? t(`timeWarning.${warning}`) : ""}
          </span>
        ) : null}
        {nothingSent ? (
          <p data-testid="quiz-time-up" style={{ marginTop: 8, fontSize: 13, color: "var(--rust)" }}>
            {t("ranOut")}
          </p>
        ) : null}
        <div className="bar" style={{ marginTop: 14 }}>
          <div style={{ width: `${progressPct}%` }} />
        </div>
      </div>

      <div className="page-body" style={{ display: "grid", placeItems: "center" }}>
        <div
          className="card card-hi"
          style={{ width: "100%", maxWidth: 640, padding: 32 }}
        >
          <div style={{ fontFamily: "var(--mono)", fontSize: 11, color: "var(--ink-3)" }}>
            {t("question", { number: idx + 1 })}
          </div>
          <h2
            style={{
              fontFamily: "var(--serif)",
              fontSize: 22,
              marginTop: 8,
              lineHeight: 1.3,
            }}
          >
            {q.prompt}
          </h2>

          {q.multiple ? <p style={{ margin: "8px 0 0", fontSize: 13 }}>{t("chooseSeveral")}</p> : null}

          <div style={{ display: "grid", gap: 8, marginTop: 22 }}>
            {q.options.map((opt, i) => {
              const isSel = [selection].flat().includes(i);
              return (
                <button
                  key={i}
                  type="button"
                  onClick={() => onPick(i)}
                  // What assistive tech hears, so a screen-reader user can
                  // verify an answer before submitting a graded quiz.
                  // Deliberately NOT role="radio": a radiogroup obliges roving
                  // tabindex + arrow keys, and without them Tab traversal breaks.
                  // What a sighted user sees is the ink/paper inversion AND a
                  // check mark (./PickedMark.tsx): the inversion alone was
                  // colour only (F135).
                  aria-pressed={isSel}
                  style={{
                    textAlign: "left",
                    padding: "12px 14px",
                    background: isSel ? "var(--ink)" : "var(--paper)",
                    color: isSel ? "var(--paper)" : "var(--ink)",
                    border: "1px solid " + (isSel ? "var(--ink)" : "var(--line)"),
                    borderRadius: 8,
                    fontSize: 14,
                    cursor: "pointer",
                    display: "flex",
                    gap: 12,
                    alignItems: "center",
                  }}
                >
                  <span
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: "50%",
                      background: isSel ? "var(--paper)" : "var(--paper-3)",
                      color: isSel ? "var(--ink)" : "var(--ink-3)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: 11,
                      fontWeight: 600,
                      fontFamily: "var(--mono)",
                    }}
                  >
                    {String.fromCharCode(65 + i)}
                  </span>
                  {opt}
                  {isSel ? <PickedMark /> : null}
                </button>
              );
            })}
          </div>

          <div style={{ display: "flex", gap: 8, marginTop: 24 }}>
            <button
              type="button"
              className="btn"
              disabled={idx === 0 || isPending}
              onClick={() => setIdx((i) => Math.max(0, i - 1))}
            >
              {t("previous")}
            </button>
            {!isLast ? (
              <button
                type="button"
                className="btn btn-primary"
                disabled={selection === undefined || isPending}
                onClick={() => setIdx((i) => Math.min(totalCount - 1, i + 1))}
              >
                {t("next")}
              </button>
            ) : (
              <ConfirmButton
                action="quizSubmit"
                className="btn btn-primary"
                disabled={selection === undefined || isPending}
                onConfirm={onSubmit}
              >
                {isPending ? t("submitting") : t("submitAnswers")}
              </ConfirmButton>
            )}
          </div>

          {serverErr ? (
            <div
              style={{
                marginTop: 14,
                color: "var(--rust)",
                fontSize: 12,
                fontFamily: "var(--mono)",
              }}
            >
              {serverErr}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
