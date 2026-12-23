// The quizzes on the phone (the website's /quizzes pages, and for an ASCEND
// login its /programmes/assessments pages):
//   POST /api/app/v1/quizzes/{slug}/start                  no body
//   POST /api/app/v1/quizzes/{slug}/submit                 quizSubmitRequest
//   GET  /api/app/v1/quizzes/{slug}/result/{submissionId}
//
// NEVER OFFLINE. The server times the attempt and scores it, so a submission is
// never queued for later: send it while there is a connection. Without one, keep
// the answers on the screen and send the same request again. It is safe to repeat.
//
// SEVERAL RIGHT ANSWERS. A phone that can show such a question adds `?multiple=1`
// to start and result. Without it, a quiz with one answers 409 on_website and
// nothing is opened. Practice quizzes are done on the website.
//
// Refusals:
//   403 forbidden           this login takes no such quiz
//   409 on_website          this quiz is done on the website
//   404 not_found           no such quiz for her (missing, switched off, or on a subject she is not shown), or not a result of hers
//   409 attempts_exhausted  no tries left
//   409 time_up             (start) no time left; answers already on the screen may still be sent for a few seconds
//   409 time_expired        the time ran out; the attempt is closed and nothing was scored
//   409 attempt_closed      this attempt takes no answers: ask to start again
// A submit refused with attempts_exhausted or time_expired has closed the
// attempt: sent again, it answers attempt_closed.

import { z } from "zod";

const id = z.string().uuid();
const count = z.number().int().nonnegative();
const score = z.number().int().min(0).max(100);

/**
 * An explicit start. Asked again while the attempt is open, it answers the same
 * attempt with the time that is left.
 */
export const quizStartResponse = z
  .object({
    attemptId: id,
    title: z.string(),
    /**
     * Seconds left when the server answered, because the phone's clock cannot be trusted; null: no time limit.
     * Count down from the moment the request was SENT, on a clock that does not jump: counted from the arrival
     * of the answer, a slow connection shows time that is not there.
     */
    remainingSeconds: count.nullable(),
    /** `multiple`: every right option is to be picked, and sent as `selectedIndexes`. */
    questions: z.array(z.object({ id, prompt: z.string(), options: z.array(z.string()), multiple: z.literal(true).optional() }).strict()),
  })
  .strict();
export type QuizStartResponse = z.infer<typeof quizStartResponse>;

/** A question left out, or with null, was skipped and counts as wrong. */
export const quizSubmitRequest = z.object({
  attemptId: id,
  answers: z.array(
    z.union([
      z.object({ questionId: z.string(), selectedIndexes: z.array(z.number().int()) }),
      z.object({ questionId: z.string(), selectedIndex: z.number().int().nullable() }),
    ]),
  ),
});
export type QuizSubmitRequest = z.infer<typeof quizSubmitRequest>;

/**
 * What was recorded for the attempt. A repeat answers this again, also when
 * what it carries differs from what was recorded first.
 */
export const quizSubmitResponse = z.object({ submissionId: id, score, passed: z.boolean(), questionCount: count, answeredCount: count }).strict();
export type QuizSubmitResponse = z.infer<typeof quizSubmitResponse>;

/** What the website's result page shows her. */
export const quizResultResponse = z
  .object({
    title: z.string(),
    score,
    passed: z.boolean(),
    passThreshold: score,
    /** The band of the score on the quiz's scale, if there is one. */
    grade: z.string().nullable(),
    /** null: no limit on tries. */
    attemptsLeft: count.nullable(),
    canRetake: z.boolean(),
    /** While another try could gain from it, the right options and the explanations are not sent. */
    keyShown: z.boolean(),
    questions: z.array(
      z
        .object({
          id: z.string(),
          prompt: z.string(),
          options: z.array(z.string()),
          selectedIndex: z.number().nullable(),
          /** Several right answers: `selectedIndex` is null and her picks are here; all or nothing. */
          multiple: z.literal(true).optional(),
          selectedIndexes: z.array(z.number().int()).optional(),
          /** Whether her own pick was right. */
          correct: z.boolean(),
          correctIndex: z.number().int().optional(),
          correctIndexes: z.array(z.number().int()).optional(),
          explanation: z.string().nullable().optional(),
        })
        .strict(),
    ),
  })
  .strict();
export type QuizResultResponse = z.infer<typeof quizResultResponse>;
