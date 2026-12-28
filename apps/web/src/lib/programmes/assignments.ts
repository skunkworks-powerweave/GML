// A participant's own task list and attempt pages (spec 172, R6: AS-11).
//
// Reads only. Everything starts from the signed-in login (ownEnrolmentWhere /
// ownAttempt in ../assignments.ts, the one definition of "hers"); no id from a
// URL or a form decides whose rows are read. The writes are ../assignments.ts.
//
// Takes the database as a parameter so the behaviour suite can run it.

import { and, asc, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import {
  assignmentSubmissionFiles,
  assignmentSubmissions,
  assignments,
  cohorts,
  files,
  programmeEnrolments,
  programmes,
  workbookActivities,
  workbookModules,
  workbookReleases,
} from "@gml/db/schema";
import type { Answers } from "@gml/shared/workbook";
import { ownAttempt, ownEnrolmentWhere } from "../assignments";
import type { Db } from "../visibility";
import { activityHref, byPlace, definitionsOf, modeOf, participantWork } from "../workbook/access";
import { paperDone } from "../workbook/paper";
import { questionsOnly } from "./submission";

/** The enrolment is open: she may start attempts at its tasks (_post/021). */
const isOpen = (status: string) => status === "active" || status === "paused";

export type Attempt = { id: string; attempt: number; status: string; feedback: string | null };

/** One task of one enrolment, with her latest attempt at it. */
export type Task = {
  assignmentId: string;
  kind: string;
  title: string;
  dueOn: string | null;
  requiresReview: boolean;
  latest: Attempt | null;
  /** Start (the next) attempt: open enrolment, open task, and none yet or the last was sent back. */
  canStart: boolean;
  nextAttempt: number;
  /** A workbook task's activity page, where it is done instead of on the attempt page; null for an ordinary task. */
  href: string | null;
  /** A workbook activity her cohort does not require. */
  optional: boolean;
  /** Seen finished on paper, or not asked of her (exempt): nothing reminds her. After paper she may still hand it in. */
  settled: boolean;
};

export type EnrolmentTasks = { enrolmentId: string; programmeName: string; cohortLabel: string; status: string; tasks: Task[] };

/**
 * Her tasks, by enrolment: the active tasks of an open enrolment's programme
 * (for every cohort or its own), and any task of a closed one -- or an
 * inactive one -- that she has attempts at, read-only. Nothing else.
 */
export async function myTasks(db: Db, userId: string): Promise<EnrolmentTasks[]> {
  const rows = await db
    .select({
      enrolmentId: programmeEnrolments.id,
      status: programmeEnrolments.status,
      programmeName: programmes.name,
      cohortLabel: cohorts.label,
      assignmentId: assignments.id,
      kind: assignments.kind,
      title: assignments.title,
      dueOn: assignments.dueOn,
      requiresReview: assignments.requiresReview,
      active: assignments.active,
      release: workbookReleases.id,
      required: workbookReleases.required,
    })
    .from(programmeEnrolments)
    .innerJoin(programmes, eq(programmes.id, programmeEnrolments.programmeId))
    .innerJoin(cohorts, eq(cohorts.id, programmeEnrolments.cohortId))
    .innerJoin(
      assignments,
      and(eq(assignments.programmeId, programmeEnrolments.programmeId), or(isNull(assignments.cohortId), eq(assignments.cohortId, programmeEnrolments.cohortId))),
    )
    .leftJoin(workbookReleases, eq(workbookReleases.assignmentId, assignments.id))
    .where(ownEnrolmentWhere(userId))
    .orderBy(asc(programmes.name), asc(cohorts.label), sql`${assignments.dueOn} NULLS LAST`, asc(assignments.title));

  const enrolmentIds = [...new Set(rows.map((r) => r.enrolmentId))];
  const attempts = enrolmentIds.length
    ? await db
        .select({
          id: assignmentSubmissions.id,
          enrolmentId: assignmentSubmissions.enrolmentId,
          assignmentId: assignmentSubmissions.assignmentId,
          attempt: assignmentSubmissions.attempt,
          status: assignmentSubmissions.status,
          feedback: assignmentSubmissions.feedback,
        })
        .from(assignmentSubmissions)
        .where(inArray(assignmentSubmissions.enrolmentId, enrolmentIds))
        .orderBy(desc(assignmentSubmissions.attempt))
    : [];
  // Newest first, so the first one met for a (enrolment, task) is its latest.
  const latest = new Map<string, Attempt>();
  for (const a of attempts) {
    const key = `${a.enrolmentId}:${a.assignmentId}`;
    if (!latest.has(key)) latest.set(key, { id: a.id, attempt: a.attempt, status: a.status, feedback: a.feedback });
  }

  // A workbook task is listed once its activity has opened to her: lib/workbook/access.ts says to whom. Exempted, she is not asked to start it
  // (done on paper is no exemption: she may still hand it in).
  const opened = new Map(
    rows.some((r) => r.release)
      ? (await participantWork(db, userId))
          .filter((w) => w.everOpened && modeOf(w))
          .sort(byPlace)
          .map((w, place) => [`${w.enrolment.id}:${w.release.assignmentId}`, { place, href: activityHref(w.module.code, w.activity.code, w.enrolment.id), exempt: Boolean(w.progress?.exemptAt) && !paperDone(w.progress), settled: Boolean(paperDone(w.progress) || w.progress?.exemptAt) }])
      : [],
  );

  const out = new Map<string, EnrolmentTasks>();
  for (const r of rows) {
    const workbook = r.release ? opened.get(`${r.enrolmentId}:${r.assignmentId}`) : null;
    if (workbook === undefined) continue;
    const last = latest.get(`${r.enrolmentId}:${r.assignmentId}`) ?? null;
    const open = isOpen(r.status);
    if (!last && !(open && r.active)) continue;
    const section = out.get(r.enrolmentId) ?? { enrolmentId: r.enrolmentId, programmeName: r.programmeName, cohortLabel: r.cohortLabel, status: r.status, tasks: [] };
    section.tasks.push({
      assignmentId: r.assignmentId,
      kind: r.kind,
      title: r.title,
      dueOn: r.dueOn,
      requiresReview: r.requiresReview,
      latest: last,
      canStart: open && r.active && !workbook?.exempt && (!last || last.status === "changes_requested"),
      nextAttempt: (last?.attempt ?? 0) + 1,
      href: workbook?.href ?? null,
      optional: r.required === false,
      settled: workbook?.settled ?? false,
    });
    out.set(r.enrolmentId, section);
  }
  // By due date, as read; workbook tasks of one date in the order of the workbook, after the others.
  const placeOf = (e: EnrolmentTasks, k: EnrolmentTasks["tasks"][number]) => opened.get(`${e.enrolmentId}:${k.assignmentId}`)?.place ?? -1;
  for (const e of out.values()) e.tasks.sort((a, b) => (a.dueOn ?? "9999").localeCompare(b.dueOn ?? "9999") || placeOf(e, a) - placeOf(e, b));
  return [...out.values()];
}

/**
 * One of her attempts with its task, files and earlier attempts -- or null if it
 * is not hers (ownAttempt), whoever's it is. A workbook attempt also has its
 * `answers`, the questions they answer (`version`) and its activity's `href`.
 */
export async function myAttempt(db: Db, userId: string, submissionId: string) {
  const own = await ownAttempt(db, userId, submissionId);
  if (!own) return null;
  const [row] = await db
    .select({
      assignmentId: assignmentSubmissions.assignmentId,
      enrolmentId: assignmentSubmissions.enrolmentId,
      attempt: assignmentSubmissions.attempt,
      feedback: assignmentSubmissions.feedback,
      submittedAt: assignmentSubmissions.submittedAt,
      decidedAt: assignmentSubmissions.decidedAt,
      kind: assignments.kind,
      title: assignments.title,
      instructions: assignments.instructions,
      dueOn: assignments.dueOn,
      taskActive: assignments.active,
      enrolmentStatus: programmeEnrolments.status,
      versionId: assignmentSubmissions.activityVersionId,
      answers: assignmentSubmissions.answers,
      moduleCode: workbookModules.code,
      activityCode: workbookActivities.code,
    })
    .from(assignmentSubmissions)
    .innerJoin(assignments, eq(assignments.id, assignmentSubmissions.assignmentId))
    .innerJoin(programmeEnrolments, eq(programmeEnrolments.id, assignmentSubmissions.enrolmentId))
    .leftJoin(workbookReleases, eq(workbookReleases.assignmentId, assignments.id))
    .leftJoin(workbookActivities, eq(workbookActivities.id, workbookReleases.activityId))
    .leftJoin(workbookModules, eq(workbookModules.id, workbookActivities.moduleId))
    .where(eq(assignmentSubmissions.id, submissionId))
    .limit(1);
  const [evidence, others] = await Promise.all([
    db
      .select({ id: files.id, name: files.originalFilename })
      .from(assignmentSubmissionFiles)
      .innerJoin(files, eq(files.id, assignmentSubmissionFiles.fileId))
      .where(eq(assignmentSubmissionFiles.submissionId, submissionId))
      .orderBy(asc(assignmentSubmissionFiles.createdAt)),
    db
      .select({ id: assignmentSubmissions.id, attempt: assignmentSubmissions.attempt, status: assignmentSubmissions.status, feedback: assignmentSubmissions.feedback })
      .from(assignmentSubmissions)
      .where(and(eq(assignmentSubmissions.assignmentId, row!.assignmentId), eq(assignmentSubmissions.enrolmentId, row!.enrolmentId)))
      .orderBy(asc(assignmentSubmissions.attempt)),
  ]);
  const latestAttempt = others.at(-1)!.attempt;
  const { versionId, answers, moduleCode, activityCode, ...task } = row!;
  const version = versionId ? questionsOnly((await definitionsOf(db, [versionId])).get(versionId)!) : null;
  return {
    ...own,
    ...task,
    version,
    answers: version ? (answers as Answers) : null,
    href: version ? activityHref(moduleCode!, activityCode!, row!.enrolmentId) : null,
    evidence,
    earlier: others.filter((o) => o.attempt < row!.attempt),
    /** Sent back, still the latest, and the task and enrolment are open: she may start the next. */
    canStartNext: own.status === "changes_requested" && row!.attempt === latestAttempt && row!.taskActive && isOpen(row!.enrolmentStatus),
  };
}
