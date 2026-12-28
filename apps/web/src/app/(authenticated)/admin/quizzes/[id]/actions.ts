"use server";

// Server actions for /admin/quizzes/[id].
// `saveQuizSchema` validates incoming JSON shape, updates quiz metadata and --
// only when the payload carries a `questions` array -- rewrites the
// quiz_questions rows, in one transaction. Audits `quiz.schema.update`.
// A refusal carries a code (`error`) and a sentence in the user's language
// (`message`, adminData.quizzes.save); the payload's key names in it are code.

import { revalidatePath } from "next/cache";
import { and, eq, inArray, sql } from "drizzle-orm";
import { getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { quizzes, quizQuestions, quizSubmissions, quizVersions, rttSubjects } from "@gml/db/schema";
import { isUuid } from "@/lib/ids";
import { requireRole } from "@/lib/guards";
import { recordAudit } from "@/lib/audit";

type IncomingQuestion = {
  /** The question it is, so that it keeps its id when moved. Null: a new one. No question carrying the key: by position. */
  id?: string | null;
  prompt: string;
  options: string[];
  correctIndex: number;
  /** Several right answers: two or more of the options, correctIndex the first of them. Absent or null: one. */
  correctIndexes?: number[] | null;
  /** From 1 to 20; absent: 1. */
  marks?: number;
  explanation?: string | null;
};

type IncomingPayload = {
  title?: string;
  passThreshold?: number;
  // Spec 159 — Workflow Run 15 audit-closure MISS: optional per-attempt
  // time limit. `null` = explicit "untimed" (the editor can flip a timed
  // quiz back to untimed by sending null). `undefined` = field omitted
  // (no change to the existing value). A finite integer between 60 and
  // 7200 = the new time limit in seconds.
  timeLimitSeconds?: number | null;
  // Attempts allowed per learner: `null` = unlimited, `undefined` = no
  // change, an integer 1..20 (the quizzes_max_attempts_range CHECK) = the
  // cap. The runner and submit action enforced a cap nothing could set --
  // this editor was the only admin surface for a quiz and did not accept it.
  maxAttempts?: number | null;
  // The RTT subject the quiz belongs to. A quiz must have exactly one scope
  // (quizzes_one_scope), so this can be changed but not cleared; the create
  // form sets it, and this is how a wrong choice there is corrected. `null`
  // is accepted only where there is none to clear (see below).
  rttSubjectId?: string | null;
  active?: boolean;
  // Practice: no tries counted and no clock, and nothing stored (spec 174, D9). Changed by approving once there is a version.
  practice?: boolean;
  questions?: IncomingQuestion[];
};

export type SaveQuizResult =
  | { ok: true; questionCount: number }
  | { ok: false; error: string; message?: string };

/**
 * Save the quiz schema (metadata, and the questions when `questions` is sent).
 *
 *  - Validates JSON parses
 *  - Validates each question has prompt + options[] + correctIndex within bounds
 *  - Rewrites quiz_questions only when the payload has a `questions` array,
 *    in the same transaction as the metadata
 *  - Records `quiz.schema.update` audit with metadata
 */
export async function saveQuizSchema(
  quizId: string,
  rawJson: string,
): Promise<SaveQuizResult> {
  await requireRole(["programme_admin", "super_admin"]);
  const t = await getTranslations("adminData");

  let parsed: IncomingPayload;
  try {
    parsed = JSON.parse(rawJson) as IncomingPayload;
  } catch (e) {
    return { ok: false, error: "invalid_json", message: (e as Error).message };
  }

  if (!parsed || typeof parsed !== "object") {
    return { ok: false, error: "invalid_shape", message: t("quizzes.save.notObject") };
  }

  // Validate questions if present.
  //
  // ABSENT MEANS "LEAVE THEM ALONE", NOT "DELETE THEM". An omitted array used
  // to be read as an empty one, so saving {"active": false} to take a quiz
  // offline deleted every question and reported "Saved · 0 questions" -- and
  // every past result's review lost the questions it answered.
  if (parsed.questions !== undefined && !Array.isArray(parsed.questions)) {
    return { ok: false, error: "invalid_questions", message: t("quizzes.save.questionsArray") };
  }
  const replaceQuestions = Array.isArray(parsed.questions);
  const incoming = parsed.questions ?? [];
  for (let i = 0; i < incoming.length; i++) {
    const q = incoming[i];
    if (!q || typeof q !== "object") {
      return { ok: false, error: "invalid_question", message: t("quizzes.save.questionNotObject", { n: i + 1 }) };
    }
    if (typeof q.prompt !== "string" || q.prompt.trim().length === 0) {
      return {
        ok: false,
        error: "invalid_prompt",
        message: t("quizzes.save.missingPrompt", { n: i + 1 }),
      };
    }
    if (!Array.isArray(q.options) || q.options.length < 2) {
      return {
        ok: false,
        error: "invalid_options",
        message: t("quizzes.save.options", { n: i + 1 }),
      };
    }
    if (
      typeof q.correctIndex !== "number" ||
      !Number.isInteger(q.correctIndex) ||
      q.correctIndex < 0 ||
      q.correctIndex >= q.options.length
    ) {
      return {
        ok: false,
        error: "invalid_correct_index",
        message: t("quizzes.save.correctIndex", { n: i + 1, max: q.options.length - 1 }),
      };
    }
    const several: unknown = q.correctIndexes;
    const options = q.options.length;
    if (
      several != null &&
      !(
        Array.isArray(several) &&
        several.length >= 2 &&
        new Set(several).size === several.length &&
        several.every((n) => Number.isInteger(n) && n >= 0 && n < options) &&
        Math.min(...(several as number[])) === q.correctIndex
      )
    ) {
      return { ok: false, error: "invalid_correct_indexes", message: t("quizzes.save.correctIndexes", { n: i + 1 }) };
    }
    if (q.marks != null && !(Number.isInteger(q.marks) && q.marks >= 1 && q.marks <= 20)) {
      return { ok: false, error: "invalid_marks", message: t("quizzes.save.marks", { n: i + 1 }) };
    }
  }

  // Load existing — ensures the row exists.
  const [existing] = await db
    .select()
    .from(quizzes)
    .where(eq(quizzes.id, quizId))
    .limit(1);
  if (!existing) {
    return { ok: false, error: "not_found", message: t("quizzes.save.notFound") };
  }

  // Emptying a quiz on purpose is still possible -- until learners have sat
  // it. After that it would leave their results with nothing to review, and
  // switching the quiz off ("active": false) is what taking it down means.
  if (replaceQuestions && incoming.length === 0) {
    const [sat] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(quizSubmissions)
      .where(eq(quizSubmissions.quizId, quizId));
    if ((sat?.n ?? 0) > 0) {
      return {
        ok: false,
        error: "questions_in_use",
        message: t("quizzes.save.inUse"),
      };
    }
  }

  // Build the update set for metadata.
  const updateSet: Partial<typeof quizzes.$inferInsert> = {
    updatedAt: new Date(),
  };
  if (typeof parsed.title === "string" && parsed.title.trim().length > 0) {
    updateSet.title = parsed.title.trim();
  }
  if (
    typeof parsed.passThreshold === "number" &&
    Number.isFinite(parsed.passThreshold) &&
    parsed.passThreshold >= 0 &&
    parsed.passThreshold <= 100
  ) {
    updateSet.passThreshold = Math.round(parsed.passThreshold);
  }
  // Spec 159 — timeLimitSeconds validation mirrors the DB CHECK
  // constraint (60..7200) so the editor refuses the same set of values
  // Postgres would refuse. `null` explicitly clears any existing limit;
  // an out-of-range number returns an editor error instead of silently
  // dropping the field (which would have surprised the editor — "I sent
  // 30 and the save said OK but the field still shows 600").
  if (parsed.timeLimitSeconds === null) {
    updateSet.timeLimitSeconds = null;
  } else if (parsed.timeLimitSeconds !== undefined) {
    if (
      typeof parsed.timeLimitSeconds !== "number" ||
      !Number.isFinite(parsed.timeLimitSeconds) ||
      !Number.isInteger(parsed.timeLimitSeconds) ||
      parsed.timeLimitSeconds < 60 ||
      parsed.timeLimitSeconds > 7200
    ) {
      return {
        ok: false,
        error: "invalid_time_limit",
        message: t("quizzes.save.timeLimit"),
      };
    }
    updateSet.timeLimitSeconds = parsed.timeLimitSeconds;
  }
  if (parsed.maxAttempts === null) {
    updateSet.maxAttempts = null;
  } else if (parsed.maxAttempts !== undefined) {
    if (
      typeof parsed.maxAttempts !== "number" ||
      !Number.isInteger(parsed.maxAttempts) ||
      parsed.maxAttempts < 1 ||
      parsed.maxAttempts > 20
    ) {
      return {
        ok: false,
        error: "invalid_max_attempts",
        message: t("quizzes.save.maxAttempts"),
      };
    }
    updateSet.maxAttempts = parsed.maxAttempts;
  }
  // null on a quiz that has no RTT subject (one on a curriculum subject) asks
  // for what is already there, and is no change: an export taken before the
  // editor stopped writing that null must still save (W3-16). On an RTT quiz
  // null would clear the scope, and is refused below like any non-subject.
  if (parsed.rttSubjectId === null && existing.rttSubjectId === null) {
    // Nothing to change.
  } else if (parsed.rttSubjectId !== undefined) {
    // A programme quiz stays its programme's; the data table moves one that is not approved yet.
    if (existing.programmeId) {
      return { ok: false, error: "programme_quiz", message: t("quizzes.save.programmeQuiz") };
    }
    const [subject] = isUuid(parsed.rttSubjectId)
      ? await db
          .select({ id: rttSubjects.id })
          .from(rttSubjects)
          .where(eq(rttSubjects.id, parsed.rttSubjectId))
          .limit(1)
      : [];
    if (!subject) {
      return {
        ok: false,
        error: "invalid_rtt_subject",
        message: t("quizzes.save.rttSubject"),
      };
    }
    updateSet.rttSubjectId = subject.id;
    // One scope only: a quiz moved to an RTT subject leaves any curriculum one.
    updateSet.subjectId = null;
  }
  if (typeof parsed.active === "boolean") {
    updateSet.active = parsed.active;
  }
  if (typeof parsed.practice === "boolean") {
    updateSet.practice = parsed.practice;
  }

  let practice = false; // what the quiz is after this save, for the audit row
  const saved = await db.transaction(async (tx) => {
    // The row lock an approval takes too (lib/quizzes/versions.ts): what is checked here cannot change under it.
    const [held] = await tx.select().from(quizzes).where(eq(quizzes.id, quizId)).for("no key update"); // i18n-ignore: a Postgres lock strength, never shown
    if (!held) return "not_found" as const;
    const [version] = await tx.select({ id: quizVersions.id }).from(quizVersions).where(eq(quizVersions.quizId, quizId)).limit(1);
    const next = { ...held, ...updateSet };
    // The newest version says whether it is practice.
    if (version && next.practice !== held.practice) return "practice_approved" as const;
    if (next.practice && next.rttSubjectId) return "practice_rtt" as const;
    if (next.practice && (next.maxAttempts != null || next.timeLimitSeconds != null)) return "practice_limited" as const;
    if (updateSet.active && held.programmeId && !version) return "not_approved" as const;
    practice = next.practice;

    await tx.update(quizzes).set(updateSet).where(eq(quizzes.id, quizId));

    // Settings only: report the questions the quiz still has.
    if (!replaceQuestions) {
      const [kept] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(quizQuestions)
        .where(eq(quizQuestions.quizId, quizId));
      return kept?.n ?? 0;
    }

    // UPDATE IN PLACE. NOT delete-all-then-insert.
    //
    // The previous "replace-all questions strategy: simpler than diffing, fine
    // at v1 scale" was not fine at any scale, because the rows it discarded
    // were still referenced. Every quiz_submissions.answers blob stores a
    // questionId, and a delete-and-reinsert mints fresh UUIDs for every
    // question -- so saving ANY edit, even a typo fix in the title, silently
    // orphaned the answers of every attempt ever submitted against that quiz.
    // The learner's score stays correct (it is stored), but the per-question
    // review can no longer resolve what was asked.
    //
    // A question that says which row it is (`id`: the form, and the export)
    // keeps that row wherever it moves, so a report can join it. A payload in
    // which none does is matched by `sequence`, as before. Either way only new
    // questions are inserted and only removed ones are deleted.
    //
    // Rewording still rewrites a row, so the rows are not history. History is
    // the question snapshot each submission now carries (migration 0030): the
    // result page reads what the learner was asked from there, not from these
    // rows.
    const existing = await tx
      .select({ id: quizQuestions.id, sequence: quizQuestions.sequence })
      .from(quizQuestions)
      .where(eq(quizQuestions.quizId, quizId));
    const named = incoming.some((q) => "id" in q);
    const claimed = new Set<string>();
    const rowIds = incoming.map((q, i) => {
      const row = existing.find((r) => (named ? r.id === q.id : r.sequence === i + 1));
      if (!row || claimed.has(row.id)) return undefined;
      claimed.add(row.id);
      return row.id;
    });

    const removed = existing.filter((r) => !claimed.has(r.id)).map((r) => r.id);
    if (removed.length) await tx.delete(quizQuestions).where(and(eq(quizQuestions.quizId, quizId), inArray(quizQuestions.id, removed)));
    // Out of the way first: (quiz_id, sequence) is unique and checked row by row.
    await tx.update(quizQuestions).set({ sequence: sql`-${quizQuestions.sequence}` }).where(eq(quizQuestions.quizId, quizId));

    for (let i = 0; i < incoming.length; i++) {
      const q = incoming[i]!;
      const sequence = i + 1;
      const values = {
        sequence,
        prompt: q.prompt.trim(),
        options: q.options.map((o) => String(o)),
        correctIndex: q.correctIndex,
        // Written together with correct_index: a save without them is one right answer and one mark.
        correctIndexes: q.correctIndexes ? [...q.correctIndexes].sort((a, b) => a - b) : null,
        marks: q.marks ?? 1,
        explanation: q.explanation ?? null,
      };
      const rowId = rowIds[i];
      if (rowId) {
        await tx.update(quizQuestions).set(values).where(eq(quizQuestions.id, rowId));
      } else {
        await tx.insert(quizQuestions).values({ quizId, ...values });
      }
    }
    return incoming.length;
  });
  if (typeof saved === "string") {
    const said = {
      not_found: "quizzes.save.notFound",
      practice_approved: "quizzes.save.practiceApproved",
      practice_rtt: "quizzes.save.practiceRtt",
      practice_limited: "quizzes.save.practiceLimited",
      not_approved: "quizzes.save.notApproved",
    } as const;
    return { ok: false, error: saved, message: t(said[saved]) };
  }
  const questionCount = saved;

  void recordAudit({
    action: "quiz.schema.update",
    entityType: "quizzes",
    entityId: quizId,
    metadata: {
      questionCount,
      // Whether this save rewrote the questions or only the settings.
      questionsReplaced: replaceQuestions,
      title: updateSet.title,
      passThreshold: updateSet.passThreshold,
      // Spec 159 — record the time-limit change in audit. `undefined`
      // means the editor didn't touch the field; the audit reader can
      // tell "explicitly set to null (untimed)" from "left as-is" by
      // this key being present at all (the key is dropped from the
      // metadata when undefined per JSON serialization rules).
      timeLimitSeconds: updateSet.timeLimitSeconds,
      maxAttempts: updateSet.maxAttempts,
      rttSubjectId: updateSet.rttSubjectId,
      active: updateSet.active,
      practice,
    },
  });

  return { ok: true, questionCount };
}

/** "Switch on" and "Switch off" on the quiz's page. A refusal (removed or changed meanwhile) shows as the state the page then has. */
export async function switchQuizAction(formData: FormData): Promise<void> {
  const quizId = String(formData.get("quizId") ?? "");
  if (!isUuid(quizId)) return;
  await saveQuizSchema(quizId, JSON.stringify({ active: formData.get("active") === "yes" }));
  revalidatePath(`/admin/quizzes/${quizId}`);
}
