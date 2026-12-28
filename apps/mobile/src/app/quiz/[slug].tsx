// One quiz that counts (F16 R7): what it allows, an explicit Start, one question
// at a time against GML's time, one send, and the result as the website shows
// it. Her picks are kept on the phone (core/quiz.ts); which answers are right
// never is: the result lives on this screen only. `subject`: an RTT quiz, else
// an ASCEND assessment.

import { useEffect, useMemo, useState } from "react";
import { View } from "react-native";
import { Stack, useLocalSearchParams, useNavigation } from "expo-router";
import type { QuizResultResponse, QuizSubmitResponse } from "@gml/shared/api-contracts/app/quizzes";
import { QuizRun, type Question, type Sent, type Started } from "../../core/quiz";
import type { Key } from "../../i18n";
import { emit, moment, type Open } from "../../native/app";
import { Button, Card, confirm, H, P, Row, Screen, Tick } from "../../ui/kit";
import { Banners, Unsent } from "../../ui/parts";
import { useApp, type App } from "../../ui/useApp";
import { useFetched, useOnline, whyNot } from "../../ui/useOnline";

type Why = Exclude<Started, "ready">;
type Marked = QuizResultResponse["questions"][number];

/** What Start, or a send, was refused with. */
const said = (why: Why): Key =>
  why === "attempts_exhausted" || why === "time_expired" || why === "attempt_closed" || why === "time_up" ? `quiz.${why}` : why === "on_website" ? "rtt.onWebsite" : whyNot(why);

const clockText = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

export default function QuizScreen() {
  const { slug, subject } = useLocalSearchParams<{ slug: string; subject?: string }>();
  const app = useApp();
  const [round, setRound] = useState(0);
  // The clock. Drawn from here, so that who is signed in is asked each time.
  const [, tick] = useState(0);
  useEffect(() => {
    const every = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(every);
  }, []);
  if (!app.open) return null;
  // Another quiz, another person, or another try is a screen of its own.
  return <Quiz key={`${app.open.account.user.id} ${slug} ${round}`} app={app} open={app.open} slug={slug} subject={subject} again={() => setRound(round + 1)} />;
}

function Quiz({ app, open, slug, subject, again }: { app: App; open: Open; slug: string; subject?: string; again: () => void }) {
  const { t, online } = app;
  const navigation = useNavigation();
  const run = useMemo(() => new QuizRun(open.account.api, open.account.store, slug, moment, subject), [open.account]);
  const [why, setWhy] = useState<Why | null>(null);
  const [sent, setSent] = useState<Sent | null>(null);
  const [busy, setBusy] = useState(false);
  const [at, setAt] = useState(0);
  const [, draw] = useState(0);
  const redraw = () => draw((n) => n + 1);

  const lists = (o: Open) => (subject ? o.account.rtt.openSubject(subject) : o.account.ascend.refresh());
  // What it allows as GML has it now: Start waits for this.
  const got = useFetched(open, online, lists);
  const rules = subject
    ? open.account.rtt.subject(subject)?.assessments.find((q) => q.slug === slug)
    : open.account.ascend.me()?.assessments?.find((q) => q.slug === slug);

  const start = async () => {
    setBusy(true);
    setSent(null);
    const out = await run.start();
    setWhy(out === "ready" ? null : out);
    setAt(0);
    setBusy(false);
    emit();
  };
  const post = async (how: () => Promise<Sent | null>) => {
    setBusy(true);
    const out = await how();
    if (!out) {
      setBusy(false);
      return emit();
    }
    setSent("refused" in out ? null : out);
    setWhy("refused" in out ? out.refused : null);
    setBusy(false);
    emit();
    // What the lists say about this quiz has changed.
    if (!("unsure" in out)) {
      await lists(open);
      emit();
    }
  };

  const send = () => post(() => run.send());

  const left = run.left();
  const picks = run.kept?.picks ?? {};
  const chosen = Object.keys(picks).length;

  // At 00:00 what she chose goes by itself, once, when there is a network (core/quiz.ts), and she sees this screen.
  useEffect(() => {
    if (!app.lock && navigation.isFocused() && run.due(online)) void post(() => run.timeUp());
  });

  const title = run.running?.title ?? rules?.title ?? run.kept?.title ?? "";

  const running = () => {
    const questions = run.running!.questions;
    const i = Math.min(at, questions.length - 1);
    const q: Question = questions[i]!;
    const on = (option: number) => {
      const pick = picks[q.id];
      return Array.isArray(pick) ? pick.includes(option) : pick === option;
    };
    const blank = questions.length - chosen;
    return (
      <>
        {run.lost ? <P live>{t("quiz.lost")}</P> : null}
        <P soft>{t("quiz.question", { number: i + 1, total: questions.length })}</P>
        {left === null ? null : <P>{left ? t("quiz.left", { time: clockText(left) }) : t("quiz.timeUp")}</P>}
        {!online && left !== 0 ? (
          <P bad live>
            {t(left === null ? "quiz.offlineKept" : "quiz.offline")}
          </P>
        ) : null}
        <H small>{q.prompt}</H>
        {q.multiple ? <P soft>{t("quiz.several")}</P> : null}
        <View accessibilityRole={q.multiple ? undefined : "radiogroup"} style={{ gap: 8 }}>
          {q.options.map((option, n) => (
            <Tick
              key={`${q.id} ${n}`}
              one={!q.multiple}
              title={option}
              on={on(n)}
              disabled={left === 0}
              onPress={() => {
                run.choose(q, n);
                redraw();
              }}
            />
          ))}
        </View>
        <Row>
          <Button title={t("rtt.previous")} disabled={i === 0} onPress={() => setAt(i - 1)} />
          <Button title={t("activity.next")} disabled={i === questions.length - 1} onPress={() => setAt(i + 1)} />
        </Row>
        {i === questions.length - 1 || left === 0 ? (
          <Button
            kind="primary"
            title={t("quiz.send")}
            disabled={busy || !online}
            onPress={() => (blank ? confirm(t("quiz.blank", { count: blank }), t("quiz.send"), t("cancel"), () => run.running && !run.kept!.sent && void send()) : void send())}
          />
        ) : null}
      </>
    );
  };

  const removePicks = () => (
    <Button
      kind="danger"
      title={t("quiz.remove")}
      onPress={() =>
        confirm(t("quiz.removeConfirm"), t("quiz.remove"), t("cancel"), () => {
          run.discard();
          setSent(null);
          setWhy(null);
          emit();
        })
      }
    />
  );

  const unsure = () => (
    <>
      <H small>{title}</H>
      {busy ? (
        <P live>{t("quiz.sending")}</P>
      ) : (
        <>
          <P live>{t("quiz.mayHave")}</P>
          {sent && "unsure" in sent && sent.unsure !== "offline" ? <P live>{t(whyNot(sent.unsure))}</P> : null}
          {!online ? <P soft>{t("online.needed")}</P> : null}
          <Button kind="primary" title={t("quiz.sendAgain")} disabled={!online} onPress={() => void send()} />
          {sent && "unsure" in sent && sent.unsure === "gone" ? removePicks() : null}
        </>
      )}
    </>
  );

  const before = () => {
    const practice = rules && "practice" in rules && rules.practice;
    const spent = rules && rules.maxAttempts !== null && rules.attempts >= rules.maxAttempts;
    const shut = rules && "canTake" in rules && !rules.canTake;
    const minutes = rules?.timeLimitSeconds ? Math.round(rules.timeLimitSeconds / 60) : null;
    // Picks for a quiz she can no longer start here: hers to remove, or they would count as not sent for good.
    const stranded = chosen > 0 && (why === "gone" || why === "on_website" || got === "gone" || (got === "done" && (!rules || practice || spent || shut)));
    return (
      <>
        {title ? <H>{title}</H> : null}
        {rules && rules.maxAttempts !== null ? (
          <>
            <P>{rules.maxAttempts === 1 ? t("quiz.attemptsOne") : t("quiz.attemptsAll", { count: rules.maxAttempts })}</P>
            <P soft>{t("quiz.attemptsLeft", { count: Math.max(0, rules.maxAttempts - rules.attempts) })}</P>
          </>
        ) : null}
        {minutes ? <P>{run.kept ? t("quiz.timeRuns") : minutes === 1 ? t("quiz.timeOne") : t("quiz.time", { minutes })}</P> : null}
        {why ? <P live>{t(why === "time_up" && !chosen ? "quiz.timeUp" : said(why))}</P> : null}
        {why === "time_up" && chosen ? <Button kind="primary" title={t("quiz.send")} disabled={busy || !online} onPress={() => void send()} /> : null}
        {!rules ? (
          <P live>{got === "done" ? t("quiz.notOpen") : t(whyNot(got))}</P>
        ) : practice ? (
          <P>{t("rtt.onWebsite")}</P>
        ) : spent ? (
          <P>{t("quiz.attempts_exhausted")}</P>
        ) : shut ? (
          <P>{t("quiz.notOpen")}</P>
        ) : (
          <>
            {chosen ? <P soft>{t("quiz.keptPicks")}</P> : null}
            {got && got !== "done" ? <P soft>{t(whyNot(got))}</P> : null}
            <Button kind="primary" title={t(run.kept ? "quiz.continue" : "quiz.start")} disabled={busy || !online || got !== "done"} onPress={() => void start()} />
          </>
        )}
        {stranded ? removePicks() : null}
      </>
    );
  };

  return (
    <Screen>
      <Stack.Screen options={{ title }} />
      <Banners app={app} />
      {app.lock ? (
        <Unsent app={app} open={open} />
      ) : sent && "result" in sent ? (
        <Result app={app} open={open} slug={slug} sent={sent.result} again={again} />
      ) : run.kept?.sent ? (
        unsure()
      ) : run.running ? (
        running()
      ) : (
        before()
      )}
    </Screen>
  );
}

/** The website's result page. Asked for each time it is shown, and written nowhere. */
function Result({ app, open, slug, sent, again }: { app: App; open: Open; slug: string; sent: QuizSubmitResponse; again: () => void }) {
  const { t } = app;
  const asked = useOnline<QuizResultResponse>(open, app.online, `quizzes/${slug}/result/${sent.submissionId}?multiple=1`, "score");
  const r = asked.body;
  if (!r)
    return (
      <>
        <H>{t("quiz.score", { score: sent.score })}</H>
        <P live>{t(sent.passed ? "rtt.passed" : "quiz.notPassed")}</P>
        {asked.got && "out" in asked.got ? (
          <>
            <P soft>{t(whyNot(asked.got.out))}</P>
            <Button title={t("quiz.showResult")} disabled={!app.online} onPress={asked.again} />
          </>
        ) : (
          <P soft>{t("sync.busy")}</P>
        )}
      </>
    );
  const picked = (q: Marked) => q.selectedIndexes ?? (q.selectedIndex === null ? [] : [q.selectedIndex]);
  const right = (q: Marked) => q.correctIndexes ?? (q.correctIndex === undefined ? [] : [q.correctIndex]);
  const named = (q: Marked, list: number[]) => list.map((n) => q.options[n] ?? "").join("; ");
  const answered = r.questions.filter((q) => picked(q).length).length;
  return (
    <>
      <H>{t("quiz.score", { score: r.score })}</H>
      <P live>{t(r.passed ? "quiz.passBadge" : "quiz.failBadge", { threshold: r.passThreshold })}</P>
      {r.grade ? <P>{t("quiz.grade", { grade: r.grade })}</P> : null}
      <P>{r.passed ? t("quiz.passedWords") : r.keyShown ? t("quiz.revealed") : r.attemptsLeft === null ? t("quiz.wrongUnlimited") : t("quiz.wrongLimited", { left: r.attemptsLeft })}</P>
      <P soft>{t("quiz.breakdown", { answered, total: r.questions.length, correct: r.questions.filter((q) => q.correct).length, skipped: r.questions.length - answered })}</P>
      {r.questions.map((q, i) => (
        <Card key={q.id}>
          <P>{`${q.correct ? "✓" : "✗"} ${t(q.correct ? "quiz.right" : "quiz.wrong")}`}</P>
          <P>{`${i + 1}. ${q.prompt}`}</P>
          <P soft>{picked(q).length ? t("quiz.yourAnswer", { answer: named(q, picked(q)) }) : t("quiz.skipped")}</P>
          {r.keyShown && !q.correct && right(q).length ? <P>{t("quiz.correctAnswer", { answer: named(q, right(q)) })}</P> : null}
          {q.explanation ? <P soft>{q.explanation}</P> : null}
        </Card>
      ))}
      {r.canRetake ? <Button title={t("quiz.retake")} onPress={again} /> : null}
    </>
  );
}
