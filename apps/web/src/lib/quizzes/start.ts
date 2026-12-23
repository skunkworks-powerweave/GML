// Starting a quiz, or going on with it, for the website's page and the phone
// app's route. The caller says who is asking, writes the audit row of an
// expired attempt and decides where to send her; nothing here redirects or
// reads a session.

import "server-only";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { quizAttempts, quizQuestions, quizSubmissions, type Quiz } from "@gml/db/schema";
import type { Actor, Db } from "@/lib/visibility";
import { quizShownTo } from "./scope";
import { SUBMIT_GRACE_SECONDS } from "./submit";

export type Started =
  | { kind: "gone" | "attempts_exhausted" | "time_up" }
  /** `closedNow`: this call closed the attempt, so it is the one to audit it. */
  | { kind: "time_expired"; closedNow: boolean }
  | {
      kind: "ready";
      /** Without the key and the explanations: what a runner is given. */
      questions: { id: string; prompt: string; options: string[] }[];
      /** None if it was closed between the opening and the reading. */
      attempt: { id: string; serverNowMs: number } | undefined;
      /** Seconds left on the attempt; null: no time limit. */
      remainingSeconds: number | null;
    };

/** `quiz` is the row the caller loaded by its slug, if there is one. */
export async function startAttempt(db: Db, actor: Actor, quiz: Quiz | undefined): Promise<Started> {
  // A quiz on an RTT subject this viewer is not shown -- retired, or taught
  // in another district or zone -- is treated as not there, as /rtt and the
  // subject page treat it; a direct link used to open it (lib/quizzes/scope.ts,
  // W3-21).
  if (!quiz || !quiz.active || !(await quizShownTo(db, actor, quiz))) return { kind: "gone" };

  const questions = await db
    .select({
      id: quizQuestions.id,
      sequence: quizQuestions.sequence,
      prompt: quizQuestions.prompt,
      options: quizQuestions.options,
    })
    .from(quizQuestions)
    .where(eq(quizQuestions.quizId, quiz.id))
    .orderBy(asc(quizQuestions.sequence));

  // ── OPEN AN ATTEMPT ────────────────────────────────────────────────────────
  //
  // This is what the server-side time limit measures against. Without a record
  // of when the attempt started, `quizzes.time_limit_seconds` could only ever
  // be a countdown in the browser -- a setTimeout in a component, against a
  // submit action that is a URL.
  //
  // IDEMPOTENT ON PURPOSE. A server component can render more than once for a
  // single visit, and a learner may reload or open a second tab. The partial
  // unique index (user_id, quiz_id) WHERE closed_at IS NULL absorbs all of
  // that, so the FIRST load starts the clock and every subsequent one is a
  // no-op -- rather than each reload quietly granting a fresh time limit.
  //
  // Refuse to start one at all when the learner has no attempts left, so they
  // are told before they answer thirty questions rather than after.
  let attemptsUsed = 0;
  if (quiz.maxAttempts != null) {
    const prior = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(quizSubmissions)
      .where(
        and(eq(quizSubmissions.quizId, quiz.id), eq(quizSubmissions.userId, actor.id)),
      );
    attemptsUsed = prior[0]?.n ?? 0;
    if (attemptsUsed >= quiz.maxAttempts) return { kind: "attempts_exhausted" };
  }

  await db
    .insert(quizAttempts)
    .values({ quizId: quiz.id, userId: actor.id })
    .onConflictDoNothing();

  // THE COUNTDOWN MUST CONTINUE THE ATTEMPT, NOT RESTART IT.
  //
  // The runner was handed `timeLimitSeconds` and nothing else, so it started a
  // fresh countdown from the FULL limit on every render -- while the server
  // measures elapsed time from quiz_attempts.startedAt, which is set once when
  // the attempt opens. A learner who reloaded the page, lost their connection
  // and came back, or simply reopened the tab saw the whole time again,
  // answered in good faith, and was rejected with ?error=time_expired at
  // submit. On a Ladakh connection a dropped page is ordinary, so this is the
  // normal path, not an edge case.
  //
  // Reading the attempt back and passing what is actually LEFT makes the
  // countdown agree with the rule it is displaying. Clamped at zero rather
  // than going negative.
  //
  // WITHOUT the submit grace. This used to add the +30s here too "so a learner
  // is never shown less time than the server will honour" -- which spent the
  // whole grace on the clock: the countdown reached 00:00 exactly at the
  // server's cut-off, so the auto-submit, arriving a page-load and an upload
  // later, was refused as time_expired and every answer was discarded. The
  // learner sees the limit; the grace covers the latency they cannot see.
  //
  // Elapsed time comes from POSTGRES, not from this process.
  //
  // started_at is a database timestamp, so measuring against the app
  // server's clock introduces a second source of truth that drifts -- and on
  // a countdown a learner is being graded against, drift means being cut off
  // early. now() - started_at uses one clock for both ends. It also keeps
  // the page free of Date.now(), which React's purity rule flags in a
  // component body.
  const [attempt] = await db
    .select({
      id: quizAttempts.id,
      elapsedSeconds: sql<number>`EXTRACT(EPOCH FROM (now() - ${quizAttempts.startedAt}))::int`,
      // The same clock at the same moment, for the runner to measure how long
      // the page took to reach it (components/quiz/deadline.ts).
      serverNowMs: sql<number>`(EXTRACT(EPOCH FROM now()) * 1000)::float8`,
    })
    .from(quizAttempts)
    .where(
      and(
        eq(quizAttempts.quizId, quiz.id),
        eq(quizAttempts.userId, actor.id),
        isNull(quizAttempts.closedAt),
      ),
    )
    .limit(1);
  let remainingSeconds: number | null = quiz.timeLimitSeconds ?? null;
  if (remainingSeconds != null && attempt) {
    remainingSeconds = Math.max(
      0,
      Math.round(remainingSeconds - (attempt.elapsedSeconds ?? 0)),
    );
  }

  // NO TIME LEFT: NO RUNNER.
  //
  // A runner handed 0 seconds showed 00:00 and auto-submitted on its first
  // tick whatever it held -- nothing, after the reload that brought the
  // learner here. Inside the grace that blank was scored, and on a capped quiz
  // it used up an attempt the learner never acted on; after the grace it was
  // refused, so coming back later cost nothing. The learner who came back
  // sooner was the one penalised. Nobody can answer in no time, so no runner
  // is mounted; the history page says why.
  //
  //  - Past the grace, no submit can be scored any more, so the attempt is
  //    closed here and recorded as the submit path records it. Postgres's
  //    clock decides, as it does at submit. This is also what closes an
  //    attempt abandoned past its deadline: it stays open until the learner
  //    comes back, and used to be closed by a runner flashing 00:00.
  //  - Inside the grace it is left open: an auto-submit already on its way
  //    from the tab that timed out (the 2G case the grace exists for) must
  //    still be scored, not refused as attempt_closed.
  if (quiz.timeLimitSeconds != null && attempt && remainingSeconds === 0) {
    if (attempt.elapsedSeconds > quiz.timeLimitSeconds + SUBMIT_GRACE_SECONDS) {
      const closed = await db
        .update(quizAttempts)
        .set({ closedAt: sql`now()` })
        .where(
          and(
            eq(quizAttempts.id, attempt.id),
            isNull(quizAttempts.closedAt),
            sql`now() - ${quizAttempts.startedAt} > make_interval(secs => ${quiz.timeLimitSeconds + SUBMIT_GRACE_SECONDS})`,
          ),
        )
        .returning({ id: quizAttempts.id });
      return { kind: "time_expired", closedNow: closed.length > 0 };
    }
    return { kind: "time_up" };
  }

  return {
    kind: "ready",
    questions: questions.map((q) => ({
      id: q.id,
      prompt: q.prompt,
      options: Array.isArray(q.options) ? q.options : [],
    })),
    attempt: attempt && { id: attempt.id, serverNowMs: attempt.serverNowMs },
    remainingSeconds,
  };
}
