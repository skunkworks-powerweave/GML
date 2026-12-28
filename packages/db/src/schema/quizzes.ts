// Quizzes — multiple-choice assessments attached to a subject or rtt_subject.
// Revives the dropped spec 079 / 080 (quiz runner + builder) at the schema layer.
// Ports `LMS GML Frontend/forms.jsx::QuizRunner` (lines 157-266) into a real
// production stack:
//   1. `quizzes` carries the metadata (slug, title, pass threshold, scope).
//   2. `quiz_questions` carries the multiple-choice items in sequence.
//   3. `quiz_submissions` carries the per-user attempts (answers + score).
//
// Scope rule (CHECK constraint): a quiz is bound to exactly one of
// `subject_id` (curriculum subject), `rtt_subject_id` (RTT training unit) or,
// since migration 0055, `programme_id` (a programme such as ASCEND).
// The domains stay distinct — same rule formDrafts uses for
// template_id vs observation_cycle_id.
//
// Marked assessments (migration 0055 and _post/032, spec 174): `quiz_questions`
// is what the editor works on; a row of `quiz_versions` is an approved copy of
// it, which an attempt points at. A quiz without versions works from its rows,
// as every quiz did before.

import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { users } from "./identity";
import { subjects } from "./subjects";
import { rttSubjects } from "./rtt";
import { gradingScales } from "./grading";
import { programmes } from "./programmes";

export const quizzes = pgTable(
  "quizzes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: varchar("slug", { length: 60 }).notNull().unique(),
    title: varchar("title", { length: 200 }).notNull(),
    // RESTRICT, not SET NULL (migration 0029): nulling the only scope column
    // writes a row quizzes_one_scope forbids, so a SET NULL delete could never
    // succeed -- it failed as a CHECK violation the admin grid cannot explain.
    subjectId: uuid("subject_id").references(() => subjects.id, { onDelete: "restrict" }),
    rttSubjectId: uuid("rtt_subject_id").references(() => rttSubjects.id, { onDelete: "restrict" }),
    // Migration 0055. That the programme's workflow is `tracking` is checked by the application.
    programmeId: uuid("programme_id").references(() => programmes.id, { onDelete: "restrict" }),
    passThreshold: smallint("pass_threshold").notNull().default(60),
    // Migration 0043: the scale a result's grade comes from (NULL = the default
    // quiz scale, if any). Pass/fail still comes from passThreshold.
    gradingScaleId: uuid("grading_scale_id").references(() => gradingScales.id, { onDelete: "set null" }),
    // Spec 159 — Workflow Run 15 audit-closure MISS: optional time limit on
    // the quiz attempt. NULL = untimed (the default for every legacy quiz);
    // a positive integer = number of seconds the learner has to submit
    // before the runner auto-submits whatever it has collected. Range
    // enforced at the DB layer (60..7200) — 1 minute is the floor (anything
    // shorter is a UX trap, the learner can't realistically read questions
    // in under a minute) and 2 hours is the ceiling (the seed quizzes top
    // out at 30 questions × 90s per question ≈ 45 min; 2h is a comfortable
    // headroom for hypothetical long-form assessments without inviting
    // "infinite" timers that exist only to bypass the cap).
    timeLimitSeconds: integer("time_limit_seconds"),
    // Attempts allowed per learner. NULL = unlimited, which is the correct
    // default for every quiz that already exists -- retroactively capping a
    // quiz learners have been retaking would lock people out of an assessment
    // they were told they could retry.
    maxAttempts: smallint("max_attempts"),
    // Migration 0055: answered with the explanation at once; the application stores no attempt and no result.
    practice: boolean("practice").notNull().default(false),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    // Exactly one of subject_id / rtt_subject_id / programme_id must be non-null (scope is single).
    check("quizzes_one_scope", sql`num_nonnulls(${t.subjectId}, ${t.rttSubjectId}, ${t.programmeId}) = 1`),
    check("quizzes_practice_unlimited", sql`NOT ${t.practice} OR (${t.maxAttempts} IS NULL AND ${t.timeLimitSeconds} IS NULL)`),
    check(
      "quizzes_pass_threshold_range",
      sql`${t.passThreshold} BETWEEN 0 AND 100`,
    ),
    // Spec 159 — time_limit_seconds is NULLABLE (untimed quiz) or in
    // [60, 7200]. The CHECK uses the literal column name because Drizzle's
    // sql tagged-template emits the unqualified identifier inside CHECK
    // clauses (mirrors quizzes_pass_threshold_range above).
    check(
      "quizzes_max_attempts_range",
      sql`${t.maxAttempts} IS NULL OR ${t.maxAttempts} BETWEEN 1 AND 20`,
    ),
    check(
      "quizzes_time_limit_range",
      sql`${t.timeLimitSeconds} IS NULL OR ${t.timeLimitSeconds} BETWEEN 60 AND 7200`,
    ),
    index("quizzes_subject_idx").on(t.subjectId),
    index("quizzes_rtt_subject_idx").on(t.rttSubjectId),
    index("quizzes_programme_idx").on(t.programmeId),
  ],
);

export const quizQuestions = pgTable(
  "quiz_questions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    quizId: uuid("quiz_id").notNull().references(() => quizzes.id, { onDelete: "cascade" }),
    sequence: integer("sequence").notNull(),
    prompt: text("prompt").notNull(),
    // options is a string array of choice labels (typically 2..6 entries).
    options: jsonb("options").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    // 0-based index into `options`.
    correctIndex: smallint("correct_index").notNull(),
    // Migration 0055. NULL: one right answer, `correct_index`. Set: several, all of them in order,
    // `correct_index` being the first (quiz_question_answers in _post/032).
    correctIndexes: smallint("correct_indexes").array(),
    marks: smallint("marks").notNull().default(1),
    explanation: text("explanation"),
  },
  (t) => [
    uniqueIndex("quiz_questions_quiz_sequence_uq").on(t.quizId, t.sequence),
    check("quiz_questions_marks_range", sql`${t.marks} BETWEEN 1 AND 20`),
  ],
);

/** One question as it stood when a submission was made. */
export type QuizQuestionSnapshot = {
  id: string;
  prompt: string;
  options: string[];
  correctIndex: number;
  /** Absent on a copy made before migration 0055: one right answer, one mark. */
  correctIndexes?: number[] | null;
  marks?: number;
  explanation: string | null;
};

/** One question of an approved version. */
export type QuizVersionQuestion = Required<QuizQuestionSnapshot>;

// ── quiz_versions (migration 0055) ───────────────────────────────────────────
//
// An approved copy of a quiz's questions: who approved it, when, and exactly what. Attempts point at it, so a later
// edit of quiz_questions changes neither what a running attempt is asked nor how it is scored. _post/032: a version
// never changes, and goes only with its quiz.
export const quizVersions = pgTable(
  "quiz_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    quizId: uuid("quiz_id").notNull().references(() => quizzes.id, { onDelete: "cascade" }),
    versionNo: integer("version_no").notNull(),
    // The questions in order, with the ids of their quiz_questions rows, their marks and their keys. Never sent to
    // somebody taking the quiz.
    questions: jsonb("questions").$type<QuizVersionQuestion[]>().notNull(),
    passThreshold: smallint("pass_threshold").notNull(),
    practice: boolean("practice").notNull(),
    contentSha256: varchar("content_sha256", { length: 64 }).notNull(),
    note: varchar("note", { length: 500 }),
    approvedByUserId: uuid("approved_by_user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
    approvedAt: timestamp("approved_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    unique("quiz_versions_quiz_no_uq").on(t.quizId, t.versionNo),
    // Target of the composite keys that keep an attempt's version inside its quiz.
    unique("quiz_versions_id_quiz_uq").on(t.id, t.quizId),
    check("quiz_versions_no_check", sql`${t.versionNo} >= 1`),
    check("quiz_versions_pass_threshold_range", sql`${t.passThreshold} BETWEEN 0 AND 100`),
    check(
      "quiz_versions_questions_check",
      sql`CASE WHEN jsonb_typeof(${t.questions}) = 'array' THEN jsonb_array_length(${t.questions}) >= 1 AND octet_length(${t.questions}::text) <= 1048576 ELSE false END`,
    ),
    check("quiz_versions_sha_check", sql`${t.contentSha256} ~ '^[0-9a-f]{64}$'`),
  ],
);

export const quizSubmissions = pgTable(
  "quiz_submissions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    quizId: uuid("quiz_id").notNull().references(() => quizzes.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    // Per-question answer record: [{ questionId, selectedIndex }, ...].
    // Spec 146 — `selectedIndex` may be `null` to mark a skipped question.
    // Pre-146 rows store only number values; both shapes are valid.
    answers: jsonb("answers")
      .$type<Array<{ questionId: string; selectedIndex: number | null }>>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    // The questions exactly as this learner was asked them, frozen at submit
    // time (migration 0030). The quiz editor rewrites quiz_questions rows in
    // place by position, so a result read against the LIVE rows re-attached
    // every past answer to whatever question now sits at that position, and
    // re-graded it against the current correctIndex while the stored score
    // stayed as it was. The result page reads this; NULL only on a row written
    // before the column existed and not backfilled.
    questionSnapshot: jsonb("question_snapshot").$type<QuizQuestionSnapshot[]>(),
    // The version it was scored against; NULL: the quiz's rows (migration 0055). Never changes (_post/032).
    versionId: uuid("version_id"),
    // Percentage correct (0-100).
    score: smallint("score").notNull(),
    passed: boolean("passed").notNull(),
    submittedAt: timestamp("submitted_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    check("quiz_submissions_score_range", sql`${t.score} BETWEEN 0 AND 100`),
    index("quiz_submissions_user_idx").on(t.userId, t.submittedAt),
    index("quiz_submissions_quiz_idx").on(t.quizId, t.submittedAt),
    foreignKey({ columns: [t.versionId, t.quizId], foreignColumns: [quizVersions.id, quizVersions.quizId], name: "quiz_submissions_version_fk" }),
  ],
);

export type Quiz = typeof quizzes.$inferSelect;
export type NewQuiz = typeof quizzes.$inferInsert;
export type QuizQuestion = typeof quizQuestions.$inferSelect;
export type NewQuizQuestion = typeof quizQuestions.$inferInsert;
export type QuizVersion = typeof quizVersions.$inferSelect;
export type QuizSubmission = typeof quizSubmissions.$inferSelect;
export type NewQuizSubmission = typeof quizSubmissions.$inferInsert;

// ── quiz_attempts ─────────────────────────────────────────────────────────────
//
// Opened when a learner starts the runner, closed when they submit.
//
// WHY IT HAS TO EXIST. `quizzes.time_limit_seconds` was enforced ONLY by a
// countdown in the browser, because quiz_submissions records submitted_at and
// nothing else -- there was no record of when an attempt STARTED, so the server
// had nothing to measure against. It could not have enforced the limit even if
// the code had tried. And with no attempt record at all there was no attempt
// cap either: a learner could resubmit until they passed, which for a
// programme that issues completion on these scores is the difference between an
// assessment and a formality.
export const quizAttempts = pgTable(
  "quiz_attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    quizId: uuid("quiz_id").notNull().references(() => quizzes.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    // The version she is asked, written when the attempt opens; NULL: the quiz's rows, because it had no version then
    // (migration 0055). Never changes (_post/032).
    versionId: uuid("version_id"),
    startedAt: timestamp("started_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    submissionId: uuid("submission_id").references(() => quizSubmissions.id, { onDelete: "set null" }),
    closedAt: timestamp("closed_at", { withTimezone: true, mode: "date" }),
  },
  (t) => [
    // started_at DESC, as migration 0026 created it (F107: the snapshot must
    // describe the database). NULLS FIRST is Postgres's default for DESC;
    // drizzle's is NULLS LAST, so it is spelled out.
    index("quiz_attempts_user_quiz_idx").on(t.userId, t.quizId, t.startedAt.desc().nullsFirst()),
    // At most ONE open attempt per learner per quiz. Partial, so a closed
    // attempt does not block a legitimate retry -- opening the runner in two
    // tabs would otherwise create two attempts and the earlier one becomes an
    // invisible extra life.
    uniqueIndex("quiz_attempts_one_open_uq")
      .on(t.userId, t.quizId)
      .where(sql`closed_at IS NULL`),
    foreignKey({ columns: [t.versionId, t.quizId], foreignColumns: [quizVersions.id, quizVersions.quizId], name: "quiz_attempts_version_fk" }),
  ],
);

export type QuizAttempt = typeof quizAttempts.$inferSelect;
