// Scoring and recording a submitted attempt, for the website's server action
// and the phone app's route. The caller says who is asking, writes the audit
// row and decides where to send her; nothing here redirects or reads a session.

import "server-only";
import { and, eq, isNull, sql } from "drizzle-orm";
import { quizAttempts, quizSubmissions, quizVersions, type Quiz, type QuizQuestionSnapshot, type QuizVersionQuestion } from "@gml/db/schema";
import { isUuid } from "@/lib/ids";
import type { Actor, Db } from "@/lib/visibility";
import { isRight, pickedOf, type Entry, type Keyed } from "./answers";
import { quizShownTo } from "./scope";
import { rowQuestions, versionById } from "./versions";

// Seconds past the time limit a submission is still scored. It exists for the
// time the learner did NOT see: the auto-submit at 00:00 still has to travel
// back, and the interval that fires it can be a second late. On a Ladakh 2G
// link that is seconds, and penalising it would be penalising someone's
// bandwidth. It is applied HERE ONLY -- the countdown shows the real limit --
// because a grace that is also on the clock is no grace at all.
//
// It no longer has to cover the page's own load. The countdown used to start
// when the runner mounted, so delivery and hydration came out of this grace
// -- seconds on a warm cache, but a cold first load on 2G can take longer
// than 30 s, and then every answer was refused. The runner now takes that
// time off the countdown (components/quiz/deadline.ts, W3-18), except when
// the phone's clock is too far from the database's to tell latency from a
// wrong clock; then the load is paid from here, as before.
export const SUBMIT_GRACE_SECONDS = 30;

export type Submitted =
  | { kind: "gone" | "practice" | "attempt_closed" | "time_expired" | "attempts_exhausted" }
  | { kind: "submitted"; submissionId: string; score: number; passed: boolean; questionCount: number; answeredCount: number };

type Asked = Keyed & { id: string; options: string[]; marks?: number };

/** What a submit records and how it scores. `answers` is whatever was posted. */
export function scoreAnswers(asked: Asked[], answers: unknown) {
  // Spec 146 — grading-bug fix.
  // The denominator MUST be the count of questions stored in the DB,
  // NOT the count of answers the client posted. Before this fix the
  // client filtered to "answered only" before submitting, so a learner
  // who answered 3/10 questions correctly was scored 100% — the server
  // graded against the 3 they answered, not the 10 in the DB.
  // Now: skipped questions arrive as `selectedIndex: null` (or are
  // absent from the map for defensive back-compat), and BOTH cases
  // count as wrong (0 points). The learner had the chance to answer
  // and chose not to — same outcome as picking the wrong option.
  //
  // WHAT IS STORED IS WHAT WAS GRADED. `answers` is whatever the client
  // POSTed, and it used to be inserted verbatim: extra keys, ids of questions
  // not in this quiz, a 200 kB string as a selectedIndex, thousands of junk
  // entries -- none of it changed the score, all of it became the permanent
  // record of what the learner answered, and the result page printed it back
  // ("(option <whatever was sent>)"). So it is rebuilt from this quiz's own
  // questions: one entry each, in order, the pick kept only if it is a whole
  // number naming one of that question's options, and null (skipped)
  // otherwise. A non-array is no answers, not a TypeError.
  const posted = new Map<string, { selectedIndex?: unknown; selectedIndexes?: unknown }>();
  for (const a of Array.isArray(answers) ? (answers as unknown[]) : []) {
    if (a && typeof a === "object" && typeof (a as { questionId?: unknown }).questionId === "string") {
      const entry = a as { questionId: string; selectedIndex?: unknown; selectedIndexes?: unknown };
      posted.set(entry.questionId, entry);
    }
  }
  const recorded: Entry[] = asked.map((q) => {
    const entry = posted.get(q.id);
    const option = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v < q.options.length;
    if (!q.correctIndexes) {
      const raw = entry?.selectedIndex;
      return { questionId: q.id, selectedIndex: option(raw) ? raw : null };
    }
    // Several right answers: all or nothing, so a pick that names no option makes the whole answer none.
    const raw = entry?.selectedIndexes;
    return { questionId: q.id, selectedIndexes: Array.isArray(raw) && raw.every(option) ? [...new Set(raw)].sort((a, b) => a - b) : [] };
  });
  const answerMap = new Map(
    recorded.map((a) => [a.questionId, pickedOf(a)] as const),
  );
  let answeredCount = 0;
  for (const q of asked) {
    const picked = answerMap.get(q.id);
    if (picked !== undefined && picked !== null) answeredCount += 1;
  }
  // MARKS EARNED OF ALL MARKS (spec 174, D9): one entry for each mark. With one
  // mark each these are the questions themselves, the formula every quiz had.
  const qs = asked.flatMap((q) => Array<Asked>(q.marks ?? 1).fill(q));
  let correct = 0;
  for (const q of qs) if (isRight(q, answerMap.get(q.id))) correct += 1;
  const score = qs.length === 0 ? 0 : Math.round((correct / qs.length) * 100);
  return { recorded, answeredCount, score };
}

/** The copy kept on a result. Nothing new is written for a quiz of the old kind. */
const snapshot = (q: QuizVersionQuestion): QuizQuestionSnapshot => ({
  id: q.id,
  prompt: q.prompt,
  options: q.options,
  correctIndex: q.correctIndex,
  ...(q.correctIndexes ? { correctIndexes: q.correctIndexes } : {}),
  ...(q.marks === 1 ? {} : { marks: q.marks }),
  explanation: q.explanation,
});

/** Was this attempt of hers begun on a version that is marked? */
async function begunMarked(db: Db, userId: string, quizId: string, attemptId: string): Promise<boolean> {
  if (!isUuid(attemptId)) return false;
  const [marked] = await db
    .select({ id: quizAttempts.id })
    .from(quizAttempts)
    .innerJoin(quizVersions, and(eq(quizVersions.id, quizAttempts.versionId), eq(quizVersions.practice, false)))
    .where(and(eq(quizAttempts.id, attemptId), eq(quizAttempts.quizId, quizId), eq(quizAttempts.userId, userId)))
    .limit(1);
  return Boolean(marked);
}

/** `quiz` is the row the caller loaded by its slug, if there is one; `answers` is whatever was posted. */
export async function submitAttempt(db: Db, actor: Actor, quiz: Quiz | undefined, attemptId: string, answers: unknown): Promise<Submitted> {
  // Active, and on a subject this learner is shown: a runner opened before its
  // subject was retired cannot still submit (lib/quizzes/scope.ts, W3-21).
  if (!quiz || !quiz.active || !(await quizShownTo(db, actor, quiz))) return { kind: "gone" };
  const userId = actor.id;
  // Practice stores nothing (spec 174, D9). An attempt begun on a marked version is still marked by that version.
  if (quiz.practice && !(await begunMarked(db, userId, quiz.id, attemptId))) return { kind: "practice" };

  // What an attempt without a version is scored from.
  const rows = await rowQuestions(db, quiz.id);

  // ── ATTEMPT CAP AND TIME LIMIT, SERVER-SIDE ────────────────────────────────
  //
  // Both were enforced only in the browser, and the time limit could not have
  // been enforced anywhere else: quiz_submissions recorded submitted_at and
  // nothing else, so the server had no attempt start to measure against. The
  // countdown is an interval in a component; this action is a URL.
  //
  // The cap is checked against COMPLETED submissions, not attempts, because an
  // abandoned attempt (closed the tab, lost connectivity on the way home from
  // school) must not consume one of a learner's tries.
  //
  // ── ONE OPEN ATTEMPT, ONE SUBMISSION, IN ONE TRANSACTION ──────────────────
  //
  // This was four separate statements -- count, look up the open attempt,
  // insert, close -- and a submission without an open attempt was scored with
  // no time check at all. So six concurrent POSTs (a double tap on a slow
  // link, two tabs) all passed a cap of two, and a second tab submitted after
  // the first had closed the attempt was accepted however long it had been
  // open.
  //
  // Now the FIRST statement closes the learner's open attempt and returns it.
  // The row lock makes concurrent submits queue behind it; each one after the
  // first finds the attempt closed and is refused. No open attempt, no
  // submission. The cap is counted inside the same transaction, and cannot be
  // raced across attempts either: quiz_attempts_one_open_uq makes a new
  // attempt wait for this transaction before it can open.
  //
  // THE ATTEMPT THE RUNNER WAS RENDERED FOR, NOT WHICHEVER IS OPEN (W3-19).
  // The submit named no attempt, so it closed whatever attempt was open when
  // it arrived. A runner left open on an earlier attempt -- the desktop tab
  // after the learner submitted on the phone and pressed Retake -- then
  // auto-submitted its blank answers at 00:00 into the retake: scored, the
  // learner's last try gone, and their real answers refused as
  // attempt_closed. The page hands each runner its attempt's id, and only
  // that attempt, still open and still this learner's, can be closed here.
  return db.transaction(async (tx): Promise<Submitted> => {
    if (!isUuid(attemptId)) return { kind: "attempt_closed" };
    const [attempt] = await tx
      .update(quizAttempts)
      .set({ closedAt: sql`now()` })
      .where(
        and(
          eq(quizAttempts.id, attemptId),
          eq(quizAttempts.quizId, quiz.id),
          eq(quizAttempts.userId, userId),
          isNull(quizAttempts.closedAt),
        ),
      )
      // Elapsed time is measured by Postgres, the clock that wrote
      // started_at -- as lib/quizzes/start.ts does -- not by this process's clock.
      .returning({
        id: quizAttempts.id,
        versionId: quizAttempts.versionId,
        elapsedSeconds: sql<number>`EXTRACT(EPOCH FROM (now() - ${quizAttempts.startedAt}))::float8`,
      });
    if (!attempt) return { kind: "attempt_closed" };

    // Over time: the attempt stays closed (this transaction commits), so it
    // is recorded rather than silently discarded -- an over-time submission
    // is a fact about the learner's attempt.
    if (
      quiz.timeLimitSeconds != null &&
      attempt.elapsedSeconds > quiz.timeLimitSeconds + SUBMIT_GRACE_SECONDS
    ) {
      return { kind: "time_expired" };
    }

    if (quiz.maxAttempts != null) {
      const [prior] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(quizSubmissions)
        .where(and(eq(quizSubmissions.quizId, quiz.id), eq(quizSubmissions.userId, userId)));
      if ((prior?.n ?? 0) >= quiz.maxAttempts) return { kind: "attempts_exhausted" };
    }

    // The version this attempt was started on, also when a newer one has been
    // approved meanwhile. An attempt without one is scored from the rows.
    const version = attempt.versionId ? await versionById(tx, attempt.versionId) : undefined;
    const asked = version?.questions ?? rows;
    const { recorded, answeredCount, score } = scoreAnswers(asked, answers);
    const passed = score >= (version?.passThreshold ?? quiz.passThreshold);

    const [inserted] = await tx
      .insert(quizSubmissions)
      .values({
        quizId: quiz.id,
        userId,
        // The column's declared shape is the one-answer entry; a several-answer one has selectedIndexes (./answers.ts).
        answers: recorded as Array<{ questionId: string; selectedIndex: number | null }>,
        // The questions this was graded against, so the result keeps meaning
        // the same thing after the quiz is edited (migration 0030).
        questionSnapshot: asked.map(snapshot),
        versionId: attempt.versionId,
        score,
        passed,
      })
      .returning({ id: quizSubmissions.id });
    await tx
      .update(quizAttempts)
      .set({ submissionId: inserted!.id })
      .where(eq(quizAttempts.id, attempt.id));
    return { kind: "submitted", submissionId: inserted!.id, score, passed, questionCount: asked.length, answeredCount };
  });
}

/**
 * What was recorded for this attempt of hers, if anything was: the answer to a
 * submit that is sent again, after a lost reply or twice at once.
 */
export async function recordedFor(db: Db, userId: string, quizId: string, attemptId: string) {
  const [row] = await db
    .select({ submissionId: quizSubmissions.id, score: quizSubmissions.score, passed: quizSubmissions.passed, answers: quizSubmissions.answers })
    .from(quizAttempts)
    .innerJoin(quizSubmissions, eq(quizSubmissions.id, quizAttempts.submissionId))
    .where(and(eq(quizAttempts.id, attemptId), eq(quizAttempts.quizId, quizId), eq(quizAttempts.userId, userId)))
    .limit(1);
  if (!row) return null;
  // `answers` holds one entry for each question that was asked (see above).
  const { answers, ...recorded } = row;
  return { ...recorded, questionCount: answers.length, answeredCount: answers.filter((a) => pickedOf(a) !== null).length };
}
