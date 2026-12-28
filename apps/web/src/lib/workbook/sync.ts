// One change from a phone (spec 174; plan F7, F8). The rules of saving, notes,
// saved copies and sending are the website's own (draft.ts, notes.ts,
// submit.ts), run inside this transaction. What is added here is what a phone
// without a network needs:
//
//   - a change is decided once. Its id and result are written with the change
//     itself (sync_mutations), so a repeat gets the first answer and nothing is
//     done twice;
//   - a change belongs to one person. An id that somebody else used, or an
//     enrolment that is not hers, is "not found", and is not written down: when
//     the phone changes hands in the middle of a sync, the changes of the first
//     person are still there to be sent as hers;
//   - a submission sends the draft that a change before it left, or nothing;
//   - `conflict` is only said when all she wrote is on the server, in her work or
//     in an open saved copy. Otherwise it is `refused`, and the phone keeps it.
//
// Locks: the change's id first, which nothing else takes, then those of the
// function that does the work. Several tries of one function hold their locks
// together here, so a deadlock is possible where it is not on the website; the
// whole change is then tried again.

import "server-only";
import { and, eq, gte, inArray, sql, TransactionRollbackError } from "drizzle-orm";
import { assignments, assignmentSubmissions, auditLog, programmeEnrolments, syncMutations, workbookNotes, workbookReleases, workbookSavedCopies } from "@gml/db/schema";
import { change, type Change, type ChangeResult } from "@gml/shared/api-contracts/app/sync";
import { canonicalJson } from "@gml/shared/workbook";
import type { Actor, Db } from "../visibility";
import { openDraft } from "../programmes/open-draft";
import { submitAttempt } from "../programmes/submit-attempt";
import { draftMark, ownEnrolmentWhere, saveDraft } from "../assignments";
import { savePlace, setTick, shownItem } from "../rtt/tick";
import { accessList, myEnrolmentIds } from "./access";
import { sha256 } from "./curriculum";
import { finishConfirm, lockEnrolment, lockRelease, releaseTurn, saveAnswers, startedProgress } from "./draft";
import { safely, WorkbookFault } from "./errors";
import { deleteNote, deleteSavedCopy, resolveSavedCopy, saveNote } from "./notes";
import { submitWorkbookAttempt } from "./submit";

type Decision = Omit<ChangeResult, "id">;
type Row = typeof syncMutations.$inferSelect;
const no = (error: string): Decision => ({ result: "refused", error });
/** Of a function whose refusals lose no text. */
const plain = (r: { ok: true } | { ok: false; error: string }): Decision => (r.ok ? { result: "accepted" } : no(r.error));

const decisionOf = (r: Row): Decision => ({
  result: r.result as Decision["result"],
  error: r.error ?? undefined,
  recordId: r.recordId,
  attempt: r.attempt ?? undefined,
  revision: r.revision ?? undefined,
});

/**
 * What an id was used for. Without `dependsOn`, which a phone may drop when it sends the change again. Twelve bits:
 * enough to notice a phone that uses an id twice, too few to find a deleted note by guessing.
 */
const digestOf = ({ dependsOn: _, ...c }: Change) => sha256(c).slice(0, 3);

/** Another transaction was in the way: nothing of ours is stored, and it can be tried again. */
const IN_THE_WAY = new Set(["40P01", "40001"]);

/**
 * `sent` is read by the contract here, one by one: what cannot be read is refused and does not stop the others.
 * `stale`: the phone has not read the server for so long that its changes may be decided and forgotten already.
 */
export async function applyChange(db: Db, actor: Actor, sent: { id: string }, opts: { deviceId: string; stale: boolean }): Promise<ChangeResult> {
  const { id } = sent;
  const read = change.safeParse(sent);
  const c = read.success ? read.data : null;
  for (let tries = 1; ; tries++) {
    try {
      const done = await safely(() => db.transaction((tx) => decide(tx as unknown as Db, actor, id, c, opts)));
      return { id, ...("ok" in done ? no(done.error) : done) };
    } catch (err) {
      const { code, constraint } = err as WorkbookFault;
      if (IN_THE_WAY.has(code) && tries < 4) continue;
      // i18n-ignore: for the server log, never shown; the kind of change and the database's codes only
      console.error("[workbook-sync] a change could not be decided", { kind: c?.kind, code, constraint });
      return { id, result: "wait" };
    }
  }
}

async function decide(tx: Db, actor: Actor, id: string, c: Change | null, { deviceId, stale }: { deviceId: string; stale: boolean }): Promise<Decision> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`sync:${id}`}, 0))`);
  const [had] = await tx.select().from(syncMutations).where(eq(syncMutations.id, id));
  if (had && had.userId !== actor.id) return no("not_found");
  // With the first answer a phone would let go of words that never arrived.
  if (had) return c && digestOf(c) === had.digest ? decisionOf(had) : no("id_used");
  if (stale) return no("too_old");
  if (!c) return no("invalid_answers");
  const enrolmentId = "enrolmentId" in c ? c.enrolmentId : null;
  // RTT hangs on no enrolment: rttScope decides, in carryOut.
  if (enrolmentId) {
    const [mine] = await tx
      .select({ id: programmeEnrolments.id })
      .from(programmeEnrolments)
      // Ordinary tasks are of any programme she is in, RTT too; the workbook only of the ASCEND ones.
      .where(and(eq(programmeEnrolments.id, enrolmentId), "assignmentId" in c ? ownEnrolmentWhere(actor.id) : inArray(programmeEnrolments.id, myEnrolmentIds(actor.id))));
    if (!mine) return no("not_found");
  }
  const [before] = c.dependsOn ? await tx.select().from(syncMutations).where(and(eq(syncMutations.id, c.dependsOn), eq(syncMutations.userId, actor.id))) : [];
  // The one before it has not arrived: a later message brings both.
  if (c.dependsOn && !before) return { result: "wait" };

  const { recordId, ...done } = await undoneWhenRefused(tx, (part) => carryOut(part, actor, c, before));
  const [row] = await tx
    .insert(syncMutations)
    .values({
      id,
      userId: actor.id,
      deviceId,
      enrolmentId,
      recordId: recordId ?? aboutOf(c),
      kind: c.kind,
      digest: digestOf(c),
      ...(done as { result: Row["result"] }),
    })
    .returning();
  return decisionOf(row!);
}

/** What a change is about, for the log. */
const aboutOf = (c: Change): string =>
  c.kind === "rttTick" ? c.itemId : c.kind === "rttPlace" ? c.lessonId : "assignmentId" in c ? c.assignmentId : "noteId" in c ? c.noteId : "copyId" in c ? c.copyId : c.activityId;

/** Of a refused change nothing stays, so no activity is started by one. The phone keeps all of it. */
async function undoneWhenRefused(tx: Db, run: (part: Db) => Promise<Decision>): Promise<Decision> {
  let decision: Decision | undefined;
  try {
    await tx.transaction(async (part) => {
      decision = await run(part as unknown as Db);
      if (decision.result === "refused") part.rollback();
    });
  } catch (err) {
    if (!decision || !(err instanceof TransactionRollbackError)) throw err;
  }
  return decision!;
}

async function carryOut(tx: Db, actor: Actor, c: Change, before: Row | undefined): Promise<Decision> {
  const { id: userId } = actor;
  if ("versionId" in c) await startOnEarlierVersion(tx, userId, c);
  switch (c.kind) {
    case "answers": {
      const { activityId, enrolmentId, versionId, answers, base } = c;
      const r = await saveAnswers(tx, userId, { activityId, enrolmentId, versionId, baseRevision: 0, answers, base });
      if (r.ok) return { result: "accepted", attempt: r.attempt, revision: r.revision };
      const work = r.answers ?? {};
      const lost = Object.entries(answers).filter(([k, v]) => v.length && !(Object.hasOwn(work, k) && inOrder(v) === inOrder(work[k])));
      return lostText(tx, userId, c, r.error, lost);
    }
    case "note": {
      const { activityId, enrolmentId, versionId, blockId, body } = c;
      const r = await saveNote(tx, userId, { ...(await noteSeen(tx, c, before)), activityId, enrolmentId, versionId, blockId, body });
      return r.ok ? { result: "accepted", recordId: r.id, revision: r.revision } : lostText(tx, userId, c, r.error, body ? [["body", body]] : []);
    }
    case "noteDelete": {
      const r = await deleteNote(tx, userId, await noteSeen(tx, c, before));
      if (r.ok) return { result: "accepted", revision: r.revision };
      // Another phone wrote more: the note stays.
      return r.error === "revision_conflict" ? { result: "conflict", error: r.error } : no(r.error);
    }
    case "copyResolve":
      // She used the copy, and that did not become her work: the copy may be all there is of it.
      if (before && before.result !== "accepted") return no("depends_failed");
      return plain(await (c.erase ? deleteSavedCopy : resolveSavedCopy)(tx, userId, c.copyId));
    case "parts":
    case "resume": {
      const { activityId, enrolmentId, versionId } = c;
      return plain(await saveAnswers(tx, userId, { activityId, enrolmentId, versionId, baseRevision: 0, answers: {}, ...(c.kind === "parts" ? { parts: c.parts } : { resume: c.resume }) }));
    }
    case "finish":
      return plain(await finishConfirm(tx, userId, c.activityId, c));
    case "submit": {
      let seen = c.base;
      if (before) {
        const same = before.kind === "answers" && before.enrolmentId === c.enrolmentId && before.recordId === c.activityId;
        if (!same || before.result !== "accepted") return no("depends_failed");
        seen = { attempt: before.attempt!, revision: before.revision! };
      }
      if (!seen) return no("invalid_answers");
      const { activityId, enrolmentId, versionId } = c;
      const r = await submitWorkbookAttempt(tx, actor, { activityId, enrolmentId, versionId, submitKey: c.id, attempt: seen.attempt, baseRevision: seen.revision, shown: c.answers, shownFiles: c.files ?? [] });
      return r.ok ? { result: "accepted", attempt: seen.attempt } : no(r.error);
    }
    case "task":
    case "taskSubmit":
      return ordinaryTask(tx, actor, c, before);
    case "rttTick":
      if (!(await shownItem(tx, actor, c.item, c.itemId)) || !(await setTick(tx, userId, c.item, c.itemId, c.done))) return no("not_found");
      return { result: "accepted" };
    case "rttPlace":
      if (!(await shownItem(tx, actor, "lesson", c.lessonId)) || !(await savePlace(tx, userId, c.lessonId, c.seconds))) return no("not_found");
      return { result: "accepted" };
  }
}

/** Her draft of an ordinary task, or the sending of it: the website's own rules (lib/assignments.ts). */
async function ordinaryTask(tx: Db, actor: Actor, c: Extract<Change, { assignmentId: string }>, before: Row | undefined): Promise<Decision> {
  if (before && !(before.kind === "task" && before.enrolmentId === c.enrolmentId && before.recordId === c.assignmentId && before.result === "accepted")) {
    return no("depends_failed");
  }
  const found = await openDraft(tx, actor, c.enrolmentId, c.assignmentId, c.kind === "task");
  if (!found.ok) {
    // Nothing is there to send, and she says she saw words: another device's doing.
    const words = c.body.trim() || c.linkUrl || (c.kind === "taskSubmit" && c.files.length);
    return no(found.error === "no_draft" ? (words ? "changed_elsewhere" : "empty") : found.error);
  }
  if (c.kind === "task") {
    const r = await saveDraft(tx, actor, found.submissionId, { body: c.body, linkUrl: c.linkUrl, seen: before ? before.revision! : c.seen });
    if (!r.ok) return no(r.error);
    const [now] = await tx.select({ body: assignmentSubmissions.body, linkUrl: assignmentSubmissions.linkUrl }).from(assignmentSubmissions).where(eq(assignmentSubmissions.id, found.submissionId));
    return { result: "accepted", attempt: found.attempt, revision: draftMark(found.attempt, now!.body, now!.linkUrl) };
  }
  const seen = before ? before.revision! : c.seen;
  if (seen === undefined) return no("invalid_answers");
  const r = await submitAttempt(tx, actor, found.submissionId, { body: c.body, linkUrl: c.linkUrl, files: c.files, seen });
  if (r.ok) return { result: "accepted", attempt: found.attempt };
  // The queue says only that it does not take it.
  if (r.error === "not_allowed") return no(c.body.trim() || c.linkUrl || c.files.length ? "not_open" : "empty");
  return no(r.error === "already_pending" ? "already_submitted" : r.error);
}

/**
 * The note as she had it in front of her. Changed twice without a network, the second change rests on what the first one
 * left, which can be her note from another phone with the same words. When the first did not become the note, neither
 * does this one: the revision she had before it is no longer the note's.
 */
async function noteSeen(tx: Db, c: Extract<Change, { noteId: string }>, before: Row | undefined) {
  const own = { id: c.noteId, baseRevision: c.base };
  if (before?.kind !== "note" || before.result !== "accepted" || before.enrolmentId !== c.enrolmentId) return own;
  if (before.recordId !== c.noteId) {
    // Her note took another's place only when it was never stored itself; else the change before was of another note.
    const [stored] = await tx.select({ id: workbookNotes.id }).from(workbookNotes).where(eq(workbookNotes.id, c.noteId));
    if (stored) return own;
  }
  return { id: before.recordId, baseRevision: before.revision! };
}

const inOrder = (v: unknown) => canonicalJson(Array.isArray(v) ? [...v].sort() : v);
/** With these the text may be in a saved copy; draft.ts and notes.ts decide when. With any other it is not. */
const MAY_BE_KEPT = new Set(["revision_conflict", "already_submitted", "closed", "enrolment_closed", "version_unknown"]);

/** Hers did not become her work. Whether the phone may let go of it is looked up, not guessed from the code. */
async function lostText(tx: Db, userId: string, c: Extract<Change, { kind: "answers" | "note" }>, error: string, lost: [string, unknown][]): Promise<Decision> {
  if (!MAY_BE_KEPT.has(error)) return no(error);
  const { rows } = await tx.execute(sql`
    SELECT count(*)::int AS n FROM jsonb_each(${JSON.stringify(Object.fromEntries(lost))}::jsonb) AS mine
     WHERE EXISTS (SELECT 1 FROM ${workbookSavedCopies} c
                    WHERE c.user_id = ${userId} AND c.activity_id = ${c.activityId} AND c.resolved_at IS NULL
                      AND c.block_id IS NOT DISTINCT FROM ${c.kind === "note" ? c.blockId : null}::text AND c.payload -> mine.key = mine.value)`);
  return (rows[0] as { n: number }).n === lost.length ? { result: "conflict", error } : no(error);
}

/**
 * A phone may have been without a network while the cohort got a newer version. When this is her first step here, the
 * activity is started on the version she had in front of her, as it would have been that day; from then on that is
 * the version of her work. Only a version this release had while it was open counts, which the audit log says: a
 * change of version is written there with it (release.ts), and nothing is ever removed from it.
 */
async function startOnEarlierVersion(tx: Db, userId: string, c: Extract<Change, { versionId: string }>) {
  const [had] = await tx
    .select({ task: workbookReleases.assignmentId })
    .from(programmeEnrolments)
    .innerJoin(workbookReleases, and(eq(workbookReleases.cohortId, programmeEnrolments.cohortId), eq(workbookReleases.activityId, c.activityId)))
    .innerJoin(
      auditLog,
      and(
        eq(auditLog.entityType, "workbook_release"),
        eq(auditLog.entityId, sql`${workbookReleases.id}::text`),
        eq(auditLog.action, "workbook.release_version_changed"),
        sql`${auditLog.metadata} ->> 'fromVersionId' = ${c.versionId}`,
        gte(auditLog.createdAt, workbookReleases.opensAt),
      ),
    )
    .where(and(eq(programmeEnrolments.id, c.enrolmentId), sql`${workbookReleases.versionId} <> ${c.versionId}`))
    .limit(1);
  if (!had) return;
  const look = async () => {
    const [a] = await accessList(tx, userId, c.activityId, { enrolmentId: c.enrolmentId });
    return a && a.mode === "work" && !a.work.progress?.startedAt && !a.work.attempts.length ? a : null;
  };
  const a = await look();
  if (!a) return;
  // The order of _post/030, as in draft.ts; there is no attempt to lock.
  type Tx = Parameters<typeof releaseTurn>[0];
  const t = tx as unknown as Tx;
  await releaseTurn(t, a.release.id, "shared");
  if (had.task) await tx.select({ id: assignments.id }).from(assignments).where(eq(assignments.id, had.task)).for("share");
  await lockEnrolment(t, a);
  if (had.task) await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${had.task}::text || ${a.enrolment.id}::text))`);
  await lockRelease(t, a);
  const now = await look();
  if (now && now.release.id === a.release.id) await startedProgress(t, { ...now, version: { ...now.version, id: c.versionId } });
}
