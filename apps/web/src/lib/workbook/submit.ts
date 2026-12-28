import "server-only";

// The one way ASCEND workbook work is sent (spec 174; plan E3 "Submission").
//
// What is sent is the draft as saved: a page saves (draft.ts) and then submits,
// so losing text is kept there. One transaction: her ownership, open enrolment,
// open activity and consent are established under lock, then the draft is
// checked against its own version. A failure at any step leaves a draft. Pages
// and the app API call this; nothing else sets a submit key (_post/030), and the
// older attempt paths refuse a workbook task.
//
// Locks: the release's turn (draft.ts), then in the order of _post/030 the task
// (share), her attempt (update), the enrolment (share), her consent rows
// (share), the release (share). The advisory lock of _post/022 is not taken, as
// no attempt is made here.

import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { assignmentSubmissions, assignments, programmeEnrolments, workbookReleases } from "@gml/db/schema";
import { checkAnswers, type AnswerProblem, type Answers } from "@gml/shared/workbook";
import { isUuid } from "@/lib/ids";
import { submitForApproval } from "../approvals";
import { recordAuditTx } from "../audit";
import { currentConsent } from "../mel/survey";
import type { Actor, Db } from "../visibility";
import { definitionsOf, isOpenStatus, myEnrolmentIds, workbookAccess, type WorkbookAccess } from "./access";
import { AGAIN, keepCopy, lockRelease, releaseTurn, same, type Tx } from "./draft";
import { refused, safely, WorkbookFault, type WorkbookError } from "./errors";
import { attemptFiles } from "./files";

export type SubmitInput = {
  activityId: string;
  /** Which of her enrolments; the open one when not given. */
  enrolmentId?: string;
  /** Made once per thing she sends: a repeat with the same key answers as the first did and writes nothing. */
  submitKey: string;
  /** The version, attempt number and draft `revision` she was looking at. */
  versionId: string;
  attempt: number;
  baseRevision: number;
  /**
   * Her answers as her screen showed them when she pressed Send. The save just before it may have brought in what
   * another device wrote, so the revision alone does not say that she saw it.
   */
  shown?: unknown;
  /** The ids of the files listed on it, for the same reason: a file added or removed elsewhere changes the revision only. */
  shownFiles?: unknown;
};
export type SubmitResult =
  | { ok: true; submissionId: string }
  | { ok: false; error: WorkbookError; problems?: AnswerProblem[]; attempt?: number; revision?: number };

export function submitWorkbookAttempt(db: Db, actor: Actor, input: SubmitInput): Promise<SubmitResult> {
  return safely(async (): Promise<SubmitResult> => {
    if (!isUuid(input.submitKey)) return refused("invalid_answers");
    for (;;) {
      const found = await workbookAccess(db, actor.id, input.activityId, { enrolmentId: input.enrolmentId });
      if (!found) return refused("not_found");
      if (!found.release.assignmentId) return refused("forbidden");
      const result = await db.transaction((tx) => send(tx, actor, found, input)).catch(keyTaken);
      if (result !== AGAIN) return result;
    }
  });
}

/** Another request used this key for something else between our look and our write. */
function keyTaken(err: unknown) {
  const e = err as { constraint?: unknown; cause?: { constraint?: unknown } };
  if ((e.constraint ?? e.cause?.constraint) === "assignment_submissions_submit_key_uq") return refused("not_found");
  throw err;
}

/** One try, in one transaction. Every refusal comes before the first write; AGAIN asks for another try. */
async function send(tx: Tx, actor: Actor, found: WorkbookAccess, input: SubmitInput): Promise<SubmitResult | typeof AGAIN> {
  const task = found.release.assignmentId!;
  const latestOf = () =>
    tx
      .select()
      .from(assignmentSubmissions)
      .where(and(eq(assignmentSubmissions.assignmentId, task), eq(assignmentSubmissions.enrolmentId, found.enrolment.id)))
      .orderBy(desc(assignmentSubmissions.attempt))
      .limit(1);

  await releaseTurn(tx, found.release.id, "shared");
  const [job] = await tx.select({ requiresReview: assignments.requiresReview }).from(assignments).where(eq(assignments.id, task)).for("share");
  const [held] = await latestOf().for("update");
  const [enrolment] = await tx.select({ participantId: programmeEnrolments.ascendParticipantId }).from(programmeEnrolments).where(eq(programmeEnrolments.id, found.enrolment.id)).for("share");
  const participantId = enrolment!.participantId!;
  await currentConsent(tx, participantId, true);
  await lockRelease(tx, found);
  const [latest] = await latestOf();
  if (latest?.id !== held?.id) return AGAIN;

  // A repeat of a request that succeeded answers as it did, and a key answers only for the attempt it sent.
  const [used] = await tx
    .select({
      id: assignmentSubmissions.id,
      attempt: assignmentSubmissions.attempt,
      enrolmentId: assignmentSubmissions.enrolmentId,
      hers: sql<boolean>`${inArray(assignmentSubmissions.enrolmentId, myEnrolmentIds(actor.id))}`,
      activityId: workbookReleases.activityId,
    })
    .from(assignmentSubmissions)
    .innerJoin(workbookReleases, eq(workbookReleases.assignmentId, assignmentSubmissions.assignmentId))
    .where(eq(assignmentSubmissions.submitKey, input.submitKey));
  if (used) {
    // Hers by the participant, not by who pressed Send: a replaced sign-in is still her.
    if (!used.hers || used.activityId !== found.activity.id) return refused("not_found");
    // The enrolment counts only when she named one: an honest repeat after a second enrolment gets its first answer.
    const same = used.attempt === input.attempt && (input.enrolmentId === undefined || used.enrolmentId === found.enrolment.id);
    return same ? { ok: true, submissionId: used.id } : refused("revision_conflict");
  }

  // Read again now that her enrolment and release are locked: a stop, withdrawal or move we waited for shows here.
  const a = await workbookAccess(tx, actor.id, found.activity.id, { enrolmentId: found.enrolment.id });
  if (!a) return refused("not_found");
  // Moved to another cohort while we waited: what is locked is not her release.
  if (a.release.id !== found.release.id) return AGAIN;
  // Withdrawn: nothing new is taken, and the database keeps no copy either.
  if (a.mode === "own") return refused("enrolment_closed");

  const draft = latest?.status === "draft" ? latest : null;
  // Work sent back is started again by opening it (draft.ts), never here.
  if (latest && !draft) return refused(latest.status === "changes_requested" ? "not_a_draft" : "already_submitted");
  if (a.mode !== "work") return refused(isOpenStatus(a.enrolment.status) ? "closed" : "enrolment_closed");
  // Read again, not only locked: a withdrawal of another of her forms may have committed while the lock was awaited.
  if (!(await currentConsent(tx, participantId, false))) return refused("no_consent");
  // The revision starts again with every attempt, so both are compared.
  if (draft && (input.attempt !== draft.attempt || input.baseRevision !== draft.revision)) {
    return { ok: false, error: "revision_conflict", attempt: draft.attempt, revision: draft.revision };
  }
  // A draft answers the version it is on, whatever is released now.
  const versionId = draft?.activityVersionId ?? a.version.id;
  if (typeof input.versionId !== "string" || input.versionId.toLowerCase() !== versionId) return refused("version_unknown");
  const def = versionId === a.version.id ? a.version.definition : (await definitionsOf(tx, [versionId])).get(versionId)!;
  // With no draft yet, this names the questions she has to answer.
  const result = checkAnswers(def, (draft?.answers ?? {}) as Answers, "submit");
  if (!result.ok) return { ok: false, error: "invalid_answers", problems: result.problems };
  if (!draft) return refused("not_a_draft");
  if (input.shown !== undefined) {
    const hers = checkAnswers(def, input.shown, "submit");
    const keys = Object.keys(result.answers);
    if (!hers.ok || Object.keys(hers.answers).length !== keys.length || !keys.every((k) => same(hers.answers[k], result.answers[k]))) {
      return { ok: false, error: "revision_conflict", attempt: draft.attempt, revision: draft.revision };
    }
  }
  if (input.shownFiles !== undefined && !same(input.shownFiles, (await attemptFiles(tx, draft.id)).map((f) => f.id))) {
    return { ok: false, error: "revision_conflict", attempt: draft.attempt, revision: draft.revision };
  }

  if (Object.keys(result.hidden).length) {
    await keepCopy(tx, actor.id, a, { kind: "answers", reason: "hidden_answer", versionId, payload: result.hidden });
  }
  const review = job!.requiresReview;
  await tx
    .update(assignmentSubmissions)
    .set({
      answers: result.answers,
      revision: draft.revision + 1,
      submitKey: input.submitKey,
      updatedAt: sql`now()`,
      ...(review ? {} : { status: "submitted" as const, submittedAt: new Date(), submittedByUserId: actor.id }),
    })
    .where(eq(assignmentSubmissions.id, draft.id));
  if (!review) {
    await recordAuditTx(tx, { action: "assignment.submitted", entityType: "assignment_submission", entityId: draft.id, userId: actor.id, metadata: { review: false } });
  } else {
    // The queue's own path, with this transaction as its database: the request, the move to submitted, the audit row and the notices.
    const asked = await submitForApproval(tx as unknown as Db, { itemType: "assignment_submission", itemId: draft.id, actor });
    if (!asked.ok) throw new WorkbookFault(asked.error, null);
    // A notice that cannot be written is swallowed there, but it spoils the transaction, and COMMIT would then discard
    // everything without an error. This statement fails instead, so success is never claimed for nothing.
    await tx.execute(sql`SELECT 1`);
  }
  return { ok: true, submissionId: draft.id };
}
