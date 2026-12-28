// Trainer review of ASCEND work (cycle 1). "Reviewed" says somebody read it: it
// is never an approval, and it changes no status, count or progress. A review is
// a row of workbook_reviews and nothing of assignment_submissions.
//
// Who: a live trainer role with "Reviews submissions" for the participant's
// cohort, or an administrator. Asked of the database on every request, never of
// the token. Nobody sees or reviews their own work here.
//
// Two actions. "review": work with something a reviewer may read, with an
// optional comment. "acknowledge": a completion whose written parts are all
// private. Which one is worked out from the released version's blocks and its
// done policy (forReader, lib/programmes/submission.ts). A task that needs an
// approval has neither: it is decided in Approvals.
//
// db is a parameter so the behaviour suite runs this directly.

import "server-only";
import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import {
  ascendParticipants,
  ASCEND_PROGRAMME_ID,
  assignmentSubmissions,
  cohorts,
  programmeEnrolments,
  programmeStaff,
  users,
  workbookActivities,
  workbookModules,
  workbookProgress,
  workbookReleases,
  workbookReviews,
} from "@gml/db/schema";
import { textFor, type Answers } from "@gml/shared/workbook";
import { recordAuditTx } from "@/lib/audit";
import { isUuid } from "@/lib/ids";
import { currentConsent } from "../mel/survey";
import { notifyLocalized } from "../notify-localized";
import { reviewerRole } from "../programmes/review";
import { forReader, submissionForReview } from "../programmes/submission";
import type { DbOrTx } from "../approvals/types";
import type { Db } from "../visibility";
import { definitionsOf, everOpened, myEnrolmentIds } from "./access";
import { paperDone } from "./paper";
import { releaseTurn, type Tx } from "./draft";

export const REVIEW_COMMENT_MAX = 2000;
/** One word per person and task, decided in `cellOf`. "paper": an administrator saw it finished on paper. */
export type ReviewWord = "notSubmitted" | "submitted" | "reviewed" | "done" | "acknowledged" | "exempt" | "paper";
export type ReviewAction = "review" | "acknowledge";
export const REVIEW_ERRORS = ["not_found", "not_ready", "no_consent", "no_comment", "too_long", "already_reviewed"] as const;
export type ReviewResult = { ok: true } | { ok: false; error: (typeof REVIEW_ERRORS)[number] };

/**
 * What a review row says: a sent attempt with nothing to read (only private parts) is stored as a review without
 * words, and reads as an acknowledgement. The one place that decides it, for every page and figure.
 */
export const reviewSays = (row: { kind: string; comment: string | null }, readable: boolean): "reviewed" | "acknowledged" =>
  row.kind === "acknowledged" || (row.comment === null && !readable) ? "acknowledged" : "reviewed";

/** A participant a trainer still sees. */
const LISTED = ["active", "paused", "completed"];

/** The cohorts `userId` reviews today: none, no Review in the menu and no page. */
export async function reviewingCohorts(db: DbOrTx, userId: string): Promise<{ id: string; label: string }[]> {
  if (!isUuid(userId)) return [];
  return db
    .selectDistinct({ id: cohorts.id, label: cohorts.label })
    .from(programmeStaff)
    .innerJoin(cohorts, eq(cohorts.id, programmeStaff.cohortId))
    .innerJoin(users, eq(users.id, programmeStaff.userId))
    .where(and(reviewerRole(userId), eq(programmeStaff.programmeId, ASCEND_PROGRAMME_ID), eq(users.active, true), isNull(users.deletedAt)))
    .orderBy(asc(cohorts.label));
}

/** An administrator, or a reviewing trainer of this cohort. With `lock`, a role ended meanwhile waits or is seen. */
async function mayOpen(db: DbOrTx, userId: string, cohortId: string, lock: boolean): Promise<boolean> {
  const admin = db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, userId), inArray(users.role, ["programme_admin", "super_admin"]), eq(users.active, true), isNull(users.deletedAt)));
  if ((await (lock ? admin.for("share") : admin)).length) return true;
  const role = db
    .select({ id: programmeStaff.id })
    .from(programmeStaff)
    .innerJoin(users, eq(users.id, programmeStaff.userId))
    .where(and(reviewerRole(userId), eq(programmeStaff.programmeId, ASCEND_PROGRAMME_ID), eq(programmeStaff.cohortId, cohortId), eq(users.active, true), isNull(users.deletedAt)));
  return (await (lock ? role.for("share", { of: programmeStaff }) : role)).length > 0;
}

/** The activities a cohort has been given, in reading order. */
const releasesOf = (db: DbOrTx, cohortId: string, activityId?: string) =>
  db
    .select({
      id: workbookReleases.id,
      activityId: workbookReleases.activityId,
      versionId: workbookReleases.versionId,
      policy: workbookReleases.donePolicy,
      assignmentId: workbookReleases.assignmentId,
      required: workbookReleases.required,
    })
    .from(workbookReleases)
    .innerJoin(workbookActivities, eq(workbookActivities.id, workbookReleases.activityId))
    .innerJoin(workbookModules, eq(workbookModules.id, workbookActivities.moduleId))
    .where(and(eq(workbookReleases.cohortId, cohortId), activityId ? eq(workbookReleases.activityId, activityId) : undefined, everOpened))
    .orderBy(asc(workbookModules.position), asc(workbookReleases.position), asc(workbookActivities.code));
type Release = Awaited<ReturnType<typeof releasesOf>>[number];

/** What these people have on these releases. Drafts, notes and saved copies are never read. */
async function loadWork(db: DbOrTx, enrolmentIds: string[], releases: Release[]) {
  const tasks = releases.flatMap((r) => r.assignmentId ?? []);
  const some = enrolmentIds.length > 0;
  const [progress, sent, reviews] = await Promise.all([
    some
      ? db
          .select({
            enrolmentId: workbookProgress.enrolmentId,
            activityId: workbookProgress.activityId,
            versionId: workbookProgress.versionId,
            doneAt: workbookProgress.doneAt,
            exemptAt: workbookProgress.exemptAt,
            exemptReason: workbookProgress.exemptReason,
          })
          .from(workbookProgress)
          .where(inArray(workbookProgress.enrolmentId, enrolmentIds))
      : [],
    some && tasks.length
      ? db
          .select({
            id: assignmentSubmissions.id,
            assignmentId: assignmentSubmissions.assignmentId,
            enrolmentId: assignmentSubmissions.enrolmentId,
            status: assignmentSubmissions.status,
            submittedAt: assignmentSubmissions.submittedAt,
            decidedAt: assignmentSubmissions.decidedAt,
            versionId: assignmentSubmissions.activityVersionId,
            answers: assignmentSubmissions.answers,
          })
          .from(assignmentSubmissions)
          .where(and(inArray(assignmentSubmissions.assignmentId, tasks), inArray(assignmentSubmissions.enrolmentId, enrolmentIds), ne(assignmentSubmissions.status, "draft")))
          .orderBy(asc(assignmentSubmissions.attempt))
      : [],
    some ? db.select().from(workbookReviews).where(inArray(workbookReviews.enrolmentId, enrolmentIds)) : [],
  ]);
  const definitions = await definitionsOf(db, [...releases.map((r) => r.versionId), ...sent.flatMap((s) => s.versionId ?? [])], { skipUnreadable: true });

  const cellOf = (r: Release, enrolmentId: string) => {
    const at = progress.find((p) => p.enrolmentId === enrolmentId && p.activityId === r.activityId) ?? null;
    const last = sent.filter((s) => s.assignmentId === r.assignmentId && s.enrolmentId === enrolmentId).at(-1) ?? null;
    // Of the attempt she sent last; of a ticked task, the acknowledgement.
    const review = reviews.find((v) => v.enrolmentId === enrolmentId && v.activityId === r.activityId && v.submissionId === (last?.id ?? null)) ?? null;
    const answered = last?.versionId ? definitions.get(last.versionId) : undefined;
    const released = definitions.get(r.versionId);
    const readable = Boolean(last && answered && released && forReader(answered, released, last.answers as Answers).readable);
    const done = r.policy === "confirm" ? at?.doneAt : r.policy === "submit" ? last?.submittedAt : last?.status === "approved" ? last.decidedAt : null;
    const paperOn = done ? null : paperDone(at);
    let word: ReviewWord;
    // An acknowledgement of a paper completion that was taken back says nothing any more.
    if (review && (review.submissionId || done || paperOn)) word = reviewSays(review, readable);
    else if (at?.exemptAt && !paperDone(at) && !(done && done <= at.exemptAt)) word = "exempt";
    else if (done) word = r.policy === "submit" ? "submitted" : "done";
    else if (r.policy === "approve" && last?.status === "submitted") word = "submitted";
    else word = paperOn ? "paper" : "notSubmitted";
    return { progress: at, sent: last, review, readable, word, paperOn };
  };
  return { definitions, cellOf };
}

export type CohortProgress = NonNullable<Awaited<ReturnType<typeof cohortProgress>>>;

/** One word per person and task of a cohort she reviews; null when she does not. Herself left out. */
export async function cohortProgress(db: DbOrTx, userId: string, cohortId: string) {
  const cohort = (await reviewingCohorts(db, userId)).find((c) => c.id === cohortId);
  if (!cohort) return null;
  const [releases, people] = await Promise.all([
    // An optional page that is only ticked is no task: the film of a session.
    releasesOf(db, cohortId).then((all) => all.filter((r) => r.required || r.policy !== "confirm")),
    db
      .select({ enrolmentId: programmeEnrolments.id, name: ascendParticipants.fullName })
      .from(programmeEnrolments)
      .innerJoin(ascendParticipants, eq(ascendParticipants.id, programmeEnrolments.ascendParticipantId))
      .where(
        and(
          eq(programmeEnrolments.cohortId, cohortId),
          eq(programmeEnrolments.programmeId, ASCEND_PROGRAMME_ID),
          inArray(programmeEnrolments.status, LISTED as ("active" | "paused" | "completed")[]),
          eq(ascendParticipants.active, true),
          sql`${ascendParticipants.userId} IS DISTINCT FROM ${userId}`,
        ),
      )
      .orderBy(asc(ascendParticipants.fullName), asc(programmeEnrolments.id)),
  ]);
  const work = await loadWork(db, people.map((p) => p.enrolmentId), releases);
  const tasks = releases.flatMap((r) => {
    const def = work.definitions.get(r.versionId);
    return def ? [{ release: r, activityId: r.activityId, title: def.title, reviewed: def.reviewed, policy: r.policy }] : [];
  });
  return {
    cohort,
    tasks: tasks.map(({ release: _, ...t }) => t),
    people: people.map((p) => ({ ...p, words: Object.fromEntries(tasks.map((t) => [t.activityId, work.cellOf(t.release, p.enrolmentId).word])) })),
  };
}

/** The person and the release, when `userId` may open them; null says nothing about why. */
async function subject(db: DbOrTx, userId: string, enrolmentId: string, activityId: string, lock: boolean) {
  if (![userId, enrolmentId, activityId].every(isUuid)) return null;
  const find = async () =>
    (
      await db
        .select({
          cohortId: programmeEnrolments.cohortId,
          cohortLabel: cohorts.label,
          status: programmeEnrolments.status,
          participantId: ascendParticipants.id,
          userId: ascendParticipants.userId,
          name: ascendParticipants.fullName,
          active: ascendParticipants.active,
        })
        .from(programmeEnrolments)
        .innerJoin(ascendParticipants, eq(ascendParticipants.id, programmeEnrolments.ascendParticipantId))
        .innerJoin(cohorts, eq(cohorts.id, programmeEnrolments.cohortId))
        .where(and(eq(programmeEnrolments.id, enrolmentId), eq(programmeEnrolments.programmeId, ASCEND_PROGRAMME_ID)))
    )[0];
  let person = await find();
  if (!person || !(await mayOpen(db, userId, person.cohortId, lock))) return null;
  let [release] = await releasesOf(db, person.cohortId, activityId);
  if (!release) return null;
  if (lock) {
    // The order of _post/030: the release's turn, the attempt, the enrolment; consent is taken by the caller.
    await releaseTurn(db as Tx, release.id, "shared");
    if (release.assignmentId)
      await db
        .select({ id: assignmentSubmissions.id })
        .from(assignmentSubmissions)
        .where(and(eq(assignmentSubmissions.assignmentId, release.assignmentId), eq(assignmentSubmissions.enrolmentId, enrolmentId), ne(assignmentSubmissions.status, "draft")))
        .for("share");
    await db.select({ id: programmeEnrolments.id }).from(programmeEnrolments).where(eq(programmeEnrolments.id, enrolmentId)).for("share");
    // Read again what the locks now hold still.
    person = await find();
    [release] = await releasesOf(db, person!.cohortId, activityId);
    if (!release) return null;
  }
  if (!person || !person.active || person.userId === userId || !LISTED.includes(person.status)) return null;
  return { ...person, release };
}

export type ReviewWork = NonNullable<Awaited<ReturnType<typeof reviewWork>>>;

/** One person's work on one activity, as whoever may review it sees it; null when she may not. */
export async function reviewWork(db: Db, actor: { id: string }, enrolmentId: string, activityId: string) {
  const s = await subject(db, actor.id, enrolmentId, activityId, false);
  if (!s) return null;
  const work = await loadWork(db, [enrolmentId], [s.release]);
  const cell = work.cellOf(s.release, enrolmentId);
  const released = work.definitions.get(s.release.versionId);
  const def = work.definitions.get(cell.sent?.versionId ?? cell.progress?.versionId ?? s.release.versionId) ?? released;
  if (!def || !released) return null;
  const [consent, submission] = await Promise.all([currentConsent(db, s.participantId, false), cell.sent ? submissionForReview(db, cell.sent.id) : null]);
  const finished = Boolean(cell.sent || cell.progress?.doneAt || cell.paperOn);
  // A task that needs an approval is decided in Approvals; only work seen on paper has nothing there.
  const elsewhere = s.release.policy === "approve" && (Boolean(cell.sent) || !cell.paperOn);
  const action: ReviewAction | null = cell.review || !consent || !finished || elsewhere ? null : cell.readable ? "review" : "acknowledge";
  return {
    enrolmentId,
    activityId,
    who: s.name,
    cohortId: s.cohortId,
    cohortLabel: s.cohortLabel,
    title: def.title,
    reviewed: def.reviewed,
    word: cell.word,
    paperOn: cell.paperOn,
    action,
    consent: Boolean(consent),
    privateParts: submission ? submission.privateParts : released.parts.some((p) => p.blocks.some((b) => b.type === "note")),
    submissionId: cell.sent?.id ?? null,
    submission,
    review: cell.review && { at: cell.review.createdAt, comment: consent ? cell.review.comment : null, seen: cell.word === "acknowledged" },
  };
}

/**
 * Save a review or an acknowledgement. `submissionId` is the attempt the reviewer read (null for a ticked task), so
 * nothing newer is marked unseen. The first one saved stays: the same save again is ok, any other is refused.
 */
export async function recordReview(
  db: Db,
  actor: { id: string },
  input: { enrolmentId: string; activityId: string; submissionId: string | null; comment?: string },
): Promise<ReviewResult> {
  const no = (error: (typeof REVIEW_ERRORS)[number]): ReviewResult => ({ ok: false, error });
  const comment = (input.comment ?? "").replace(/\r\n?/g, "\n").trim() || null;
  if (comment && [...comment].length > REVIEW_COMMENT_MAX) return no("too_long");
  const { enrolmentId, activityId, submissionId } = input;
  return db.transaction(async (tx) => {
    const s = await subject(tx, actor.id, enrolmentId, activityId, true);
    if (!s) return no("not_found");
    if (!(await currentConsent(tx, s.participantId, true))) return no("no_consent");
    const work = await loadWork(tx, [enrolmentId], [s.release]);
    const cell = work.cellOf(s.release, enrolmentId);
    if (s.release.policy === "approve" && (cell.sent || !cell.paperOn)) return no("not_ready");
    if (submissionId !== (cell.sent?.id ?? null)) return no(submissionId ? "not_found" : "not_ready");
    if (!cell.sent && !cell.progress?.doneAt && !cell.paperOn) return no("not_ready");
    if (!cell.readable && comment) return no("no_comment");
    const [made] = await tx
      .insert(workbookReviews)
      .values({
        programmeId: ASCEND_PROGRAMME_ID,
        enrolmentId,
        activityId,
        // The database takes "acknowledged" only for a ticked task; a sent attempt with nothing to read is a review without words.
        kind: cell.sent ? "reviewed" : "acknowledged",
        submissionId,
        comment,
        reviewerUserId: actor.id,
      })
      .onConflictDoNothing()
      .returning({ id: workbookReviews.id });
    if (!made) {
      // Somebody was first: this statement sees their committed row.
      const held = (await loadWork(tx, [enrolmentId], [s.release])).cellOf(s.release, enrolmentId).review;
      return held?.reviewerUserId === actor.id && held.comment === comment ? { ok: true as const } : no("already_reviewed");
    }
    await recordAuditTx(tx, {
      userId: actor.id,
      action: cell.readable ? "workbook.reviewed" : "workbook.acknowledged",
      entityType: "workbook_review",
      entityId: made.id,
      metadata: { enrolmentId, activityId, submissionId },
    });
    if (s.userId) {
      const def = work.definitions.get(cell.sent?.versionId ?? cell.progress?.versionId ?? s.release.versionId)!;
      const told = await notifyLocalized(tx as unknown as Db, "workbookAdmin", [
        {
          userId: s.userId,
          kind: "workbook",
          entityType: "workbook_review",
          entityId: made.id,
          // Never the comment's words: they are read on the task, where access is asked again.
          text: (t, intl) => ({
            subject: t(cell.readable ? "participantNotice.reviewed" : "participantNotice.seen", { title: textFor(def.title, intl.slice(0, 2), def.reviewed).text }),
            body: t("participantNotice.open"),
          }),
        },
      ]);
      if (told !== 1) throw new Error("workbook: the participant could not be told of the review");
    }
    return { ok: true as const };
  });
}

export type OwnReview = { activityId: string; enrolmentId: string; submissionId: string | null; seen: boolean; comment: string | null; at: Date };

/** The reviews of her own work, for her own screens. `seen`: acknowledged, there was nothing of it to read. */
export async function ownReviews(db: DbOrTx, userId: string): Promise<OwnReview[]> {
  if (!isUuid(userId)) return [];
  const rows = await db
    .select({
      activityId: workbookReviews.activityId,
      enrolmentId: workbookReviews.enrolmentId,
      submissionId: workbookReviews.submissionId,
      kind: workbookReviews.kind,
      comment: workbookReviews.comment,
      at: workbookReviews.createdAt,
      cohortId: programmeEnrolments.cohortId,
      answeredId: assignmentSubmissions.activityVersionId,
      answers: assignmentSubmissions.answers,
      releasedId: workbookReleases.versionId,
    })
    .from(workbookReviews)
    .innerJoin(programmeEnrolments, eq(programmeEnrolments.id, workbookReviews.enrolmentId))
    .innerJoin(workbookReleases, and(eq(workbookReleases.cohortId, programmeEnrolments.cohortId), eq(workbookReleases.activityId, workbookReviews.activityId)))
    .leftJoin(assignmentSubmissions, eq(assignmentSubmissions.id, workbookReviews.submissionId))
    .where(sql`${workbookReviews.enrolmentId} = ANY (ARRAY ${myEnrolmentIds(userId)})`);
  const definitions = await definitionsOf(db, rows.flatMap((r) => [r.releasedId, ...(r.answeredId ? [r.answeredId] : [])]), { skipUnreadable: true });
  return rows.flatMap((r) => {
    const released = definitions.get(r.releasedId);
    if (!released) return [];
    const answered = r.answeredId ? definitions.get(r.answeredId) : undefined;
    const seen = reviewSays(r, Boolean(answered && forReader(answered, released, r.answers as Answers).readable)) === "acknowledged";
    return [{ activityId: r.activityId, enrolmentId: r.enrolmentId, submissionId: r.submissionId, seen, comment: r.comment, at: r.at }];
  });
}
