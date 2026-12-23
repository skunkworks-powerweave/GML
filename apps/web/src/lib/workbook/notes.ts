// Her private notes and saved copies (plan E6, F8): the author only. No staff
// page, report, export, log or audit row reads them, and nothing here writes
// one. A note changed in two places keeps the first as current and the other as
// a saved copy.
//
// "Author only" is two facts together: her login wrote it, and the enrolment is
// one of that login's. A login that replaced hers inherits neither.

import "server-only";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { cohorts, programmeEnrolments, workbookNotes, workbookSavedCopies } from "@gml/db/schema";
import { fieldsOf, ID_PATTERN, labelText, MAX_ANSWER_CHARS, type Activity, type Text } from "@gml/shared/workbook";
import { isUuid } from "@/lib/ids";
import type { DbOrTx } from "../approvals/types";
import type { Db } from "../visibility";
import { definitionsOf, isOpenStatus, myEnrolmentIds, workbookAccess } from "./access";
import { AGAIN, keepCopy, lockEnrolment, lockRelease, releaseTurn, startedProgress, writtenFor } from "./draft";
import { refused, safely, type Refused, type WorkbookError } from "./errors";

type NoteRow = typeof workbookNotes.$inferSelect;
export type CurrentNote = { id: string; body: string; revision: number; updatedAt: Date };
export type NoteResult = { ok: true; id: string; revision: number } | { ok: false; error: WorkbookError; note?: CurrentNote };

/** Text Postgres cannot store: NUL, and half of a surrogate pair. */
const UNSTORABLE = /[\u0000\ud800-\udfff]/u;
const saved = (n: { id: string; revision: number }): NoteResult => ({ ok: true, id: n.id, revision: n.revision });
const currentOf = (n: NoteRow): CurrentNote => ({ id: n.id, body: n.body, revision: n.revision, updatedAt: n.updatedAt });
const myNote = (userId: string, id: string) =>
  and(eq(workbookNotes.id, id), eq(workbookNotes.userId, userId), inArray(workbookNotes.enrolmentId, myEnrolmentIds(userId)));

export type NoteInput = {
  /** Made by the client, so a repeated request is the same note. */
  id: string;
  activityId: string;
  blockId: string;
  body: string;
  /** The `revision` she last saw; 0 for a new note. */
  baseRevision: number;
  /** For a new note: which of her enrolments. A note that exists keeps its own. */
  enrolmentId?: string;
  /** For a new note: the version whose note box she was looking at. */
  versionId?: string;
};

export function saveNote(db: Db, userId: string, input: NoteInput): Promise<NoteResult> {
  return safely(async (): Promise<NoteResult> => {
    const { blockId, body, baseRevision } = input;
    if (!isUuid(userId) || !isUuid(input.id) || !isUuid(input.activityId)) return refused("not_found");
    const [id, activityId] = [input.id.toLowerCase(), input.activityId.toLowerCase()];
    if (!Number.isInteger(baseRevision) || baseRevision < 0 || typeof body !== "string" || UNSTORABLE.test(body) || !ID_PATTERN.test(blockId)) {
      return refused("invalid_answers");
    }
    // Refused, never cut.
    if (Array.from(body).length > MAX_ANSWER_CHARS) return refused("too_large");
    const hasBox = (d: Activity) => d.parts.some((p) => p.blocks.some((b) => b.id === blockId && b.type === "note"));

    for (;;) {
      const [had] = await db.select({ enrolmentId: workbookNotes.enrolmentId }).from(workbookNotes).where(myNote(userId, id));
      const found = await workbookAccess(db, userId, activityId, { enrolmentId: had?.enrolmentId ?? input.enrolmentId });
      if (!found) return refused("not_found");

      const result = await db.transaction(async (tx): Promise<NoteResult | typeof AGAIN> => {
        await releaseTurn(tx, found.release.id, "shared");
        await lockEnrolment(tx, found);
        await lockRelease(tx, found);
        const a = await workbookAccess(tx, userId, activityId, { enrolmentId: found.enrolment.id });
        if (!a) return refused("not_found");
        // Moved to another cohort while we waited: what is locked is not her release.
        if (a.release.id !== found.release.id) return AGAIN;
        const sameVersion = typeof input.versionId === "string" && input.versionId.toLowerCase() === a.version.id;
        const box = hasBox(a.version.definition);
        // A first note starts the activity, which also pins its version. Progress before the note: the lock order.
        if (!had && a.mode === "work" && sameVersion && box && body !== "") await startedProgress(tx, a);

        const keep = async (reason: "note_conflict" | "version_move", versionId: string) => {
          if (body !== "") await keepCopy(tx, userId, a, { kind: "note", reason, versionId, blockId, payload: { body } });
        };
        /** Hers did not become the note: keep it, and say what is there instead. */
        const lost = async (theirs: NoteRow | undefined, versionId: string): Promise<NoteResult> => {
          await keep("note_conflict", versionId);
          return { ok: false, error: "revision_conflict", note: theirs && !theirs.deletedAt ? currentOf(theirs) : undefined };
        };

        const [note] = await tx.select().from(workbookNotes).where(myNote(userId, id)).for("update");
        if (note) {
          if (note.activityId !== activityId || note.blockId !== blockId) return refused("not_found");
          if (note.body === body && !note.deletedAt) return saved(note); // the same request again
          if (a.mode === "own") {
            // Her enrolment ended under her hands: kept, unless she was withdrawn.
            if (a.enrolment.status !== "withdrawn") await keep("note_conflict", note.versionId);
            return refused("enrolment_closed");
          }
          if (note.deletedAt || note.revision !== baseRevision) return lost(note, note.versionId);
          const [next] = await tx
            .update(workbookNotes)
            .set({ body, revision: note.revision + 1, updatedAt: sql`now()` })
            .where(eq(workbookNotes.id, id))
            .returning();
          return saved(next!);
        }

        if (baseRevision !== 0) return refused("not_found");
        if (a.enrolment.status === "withdrawn") return refused("enrolment_closed");
        if (!sameVersion) {
          // Written beside another version: kept there, when that is one of this activity with this note box.
          const was = await writtenFor(tx, a, input.versionId);
          if (was && hasBox(was.definition)) await keep("version_move", was.id);
          return refused("version_unknown");
        }
        if (!box) return refused("invalid_answers");
        if (a.mode === "own") {
          await keep("note_conflict", a.version.id);
          return refused("enrolment_closed");
        }
        if (body === "") return { ok: true, id, revision: 0 }; // nothing to keep yet

        const onThisQuestion = () =>
          tx
            .select()
            .from(workbookNotes)
            .where(
              and(
                eq(workbookNotes.enrolmentId, a.enrolment.id),
                eq(workbookNotes.activityId, activityId),
                eq(workbookNotes.blockId, blockId),
                eq(workbookNotes.userId, userId),
                isNull(workbookNotes.deletedAt),
              ),
            )
            .for("update");
        // Written first on another device: that one stays the note.
        const second = (first: NoteRow) => (first.body === body ? Promise.resolve(saved(first)) : lost(first, a.version.id));
        const [first] = await onThisQuestion();
        if (first) return second(first);
        // No new note on a stopped activity; what she wrote is still kept.
        if (a.release.stoppedAt) {
          await keep("note_conflict", a.version.id);
          return refused("closed");
        }
        const [made] = await tx
          .insert(workbookNotes)
          .values({ id, userId, programmeId: a.enrolment.programmeId, enrolmentId: a.enrolment.id, activityId, versionId: a.version.id, blockId, body })
          .onConflictDoNothing()
          .returning();
        if (made) return saved(made);
        // Another request got in between the look and the insert.
        const [sameId] = await tx.select().from(workbookNotes).where(myNote(userId, id));
        if (sameId) return sameId.body === body && sameId.blockId === blockId ? saved(sameId) : lost(sameId, sameId.versionId);
        const [winner] = await onThisQuestion();
        // Neither: the id belongs to a note that is not hers.
        return winner ? second(winner) : refused("not_found");
      });
      if (result !== AGAIN) return result;
    }
  });
}

/** Empties the note. The row stays, so that her other devices learn of it. Allowed even after withdrawal. */
export function deleteNote(db: Db, userId: string, input: { id: string; baseRevision: number }): Promise<NoteResult> {
  return safely(async (): Promise<NoteResult> => {
    if (!isUuid(userId) || !isUuid(input.id)) return refused("not_found");
    return db.transaction(async (tx): Promise<NoteResult> => {
      const [had] = await tx.select({ enrolmentId: workbookNotes.enrolmentId }).from(workbookNotes).where(myNote(userId, input.id));
      if (!had) return refused("not_found");
      await tx.select({ id: programmeEnrolments.id }).from(programmeEnrolments).where(eq(programmeEnrolments.id, had.enrolmentId)).for("share");
      const [note] = await tx.select().from(workbookNotes).where(myNote(userId, input.id)).for("update");
      if (!note) return refused("not_found");
      if (note.deletedAt) return saved(note);
      // Text she has not seen is not thrown away.
      if (note.revision !== input.baseRevision) return { ok: false, error: "revision_conflict", note: currentOf(note) };
      const [gone] = await tx
        .update(workbookNotes)
        .set({ body: "", deletedAt: sql`now()`, revision: note.revision + 1, updatedAt: sql`now()` })
        .where(eq(workbookNotes.id, note.id))
        .returning();
      return saved(gone!);
    });
  });
}

type Pick = { activityId?: string; enrolmentId?: string };
const validPick = (userId: string, pick: Pick) =>
  isUuid(userId) && [pick.activityId, pick.enrolmentId].every((v) => v === undefined || isUuid(v));

/** The labels of a question, a table's cell or a note box and of its options, and the title of its activity, as the version it was written on had them. */
async function wording(db: DbOrTx, versionIds: string[]) {
  const definitions = await definitionsOf(db, versionIds, { skipUnreadable: true });
  return (versionId: string) => {
    // Her words are listed even when their version cannot be read; only the wording is missing then.
    const d = definitions.get(versionId);
    const blocks = (d?.parts ?? []).flatMap((p) => p.blocks);
    const fields = d ? fieldsOf(d) : [];
    const labels = new Map([
      ...blocks.flatMap((b): [string, Text][] => ("label" in b ? [[b.id, b.label]] : [])),
      ...fields.map((f): [string, Text] => [f.key, labelText(f.labels)]),
    ]);
    const options = new Map(fields.flatMap((f): [string, Record<string, Text>][] => (f.options ? [[f.key, Object.fromEntries(f.options.map((o) => [o.id, o.label]))]] : [])));
    return { activityTitle: d?.title, reviewed: d?.reviewed, labels, options };
  };
}

/**
 * Her notes, newest first, those of earlier enrolments under their own cohort
 * name (`earlier`). Deleted ones are left out.
 */
export async function myNotes(db: Db, userId: string, pick: Pick = {}) {
  if (!validPick(userId, pick)) return [];
  const rows = await db
    .select({ note: workbookNotes, cohortLabel: cohorts.label, status: programmeEnrolments.status })
    .from(workbookNotes)
    .innerJoin(programmeEnrolments, eq(programmeEnrolments.id, workbookNotes.enrolmentId))
    .innerJoin(cohorts, eq(cohorts.id, programmeEnrolments.cohortId))
    .where(
      and(
        eq(workbookNotes.userId, userId),
        inArray(workbookNotes.enrolmentId, myEnrolmentIds(userId)),
        isNull(workbookNotes.deletedAt),
        pick.activityId ? eq(workbookNotes.activityId, pick.activityId) : undefined,
        pick.enrolmentId ? eq(workbookNotes.enrolmentId, pick.enrolmentId) : undefined,
      ),
    )
    .orderBy(desc(workbookNotes.updatedAt));
  const of = await wording(db, rows.map((r) => r.note.versionId));
  return rows.map(({ note, cohortLabel, status }) => {
    const { activityTitle, reviewed, labels } = of(note.versionId);
    return {
      ...currentOf(note),
      activityId: note.activityId,
      enrolmentId: note.enrolmentId,
      blockId: note.blockId,
      cohortLabel,
      earlier: !isOpenStatus(status),
      activityTitle,
      reviewed,
      label: labels.get(note.blockId),
    };
  });
}

/** Her saved copies that are still open, newest first. */
export async function mySavedCopies(db: Db, userId: string, pick: Pick = {}) {
  if (!validPick(userId, pick)) return [];
  const rows = await db
    .select({ copy: workbookSavedCopies, cohortLabel: cohorts.label })
    .from(workbookSavedCopies)
    .innerJoin(programmeEnrolments, eq(programmeEnrolments.id, workbookSavedCopies.enrolmentId))
    .innerJoin(cohorts, eq(cohorts.id, programmeEnrolments.cohortId))
    .where(
      and(
        eq(workbookSavedCopies.userId, userId),
        inArray(workbookSavedCopies.enrolmentId, myEnrolmentIds(userId)),
        isNull(workbookSavedCopies.resolvedAt),
        pick.activityId ? eq(workbookSavedCopies.activityId, pick.activityId) : undefined,
        pick.enrolmentId ? eq(workbookSavedCopies.enrolmentId, pick.enrolmentId) : undefined,
      ),
    )
    .orderBy(desc(workbookSavedCopies.createdAt));
  const of = await wording(db, rows.map((r) => r.copy.versionId));
  return rows.map(({ copy, cohortLabel }) => {
    const { activityTitle, reviewed, labels, options } = of(copy.versionId);
    return {
      id: copy.id,
      activityId: copy.activityId,
      enrolmentId: copy.enrolmentId,
      blockId: copy.blockId,
      kind: copy.kind,
      reason: copy.reason,
      payload: copy.payload as Record<string, unknown>,
      createdAt: copy.createdAt,
      cohortLabel,
      activityTitle,
      reviewed,
      labels: Object.fromEntries(labels),
      options: Object.fromEntries(options),
    };
  });
}

function settle(db: Db, userId: string, id: string, empty: { payload?: Record<string, never> }): Promise<{ ok: true } | Refused> {
  return safely(async (): Promise<{ ok: true } | Refused> => {
    if (!isUuid(userId) || !isUuid(id)) return refused("not_found");
    const [row] = await db
      .update(workbookSavedCopies)
      .set({ ...empty, resolvedAt: sql`coalesce(${workbookSavedCopies.resolvedAt}, now())`, updatedAt: sql`now()` })
      .where(and(eq(workbookSavedCopies.id, id), eq(workbookSavedCopies.userId, userId), inArray(workbookSavedCopies.enrolmentId, myEnrolmentIds(userId))))
      .returning({ id: workbookSavedCopies.id });
    return row ? { ok: true } : refused("not_found");
  });
}

/** She has dealt with it: it leaves the list, the text stays. */
export const resolveSavedCopy = (db: Db, userId: string, id: string) => settle(db, userId, id, {});
/** She throws it away: the text is emptied. */
export const deleteSavedCopy = (db: Db, userId: string, id: string) => settle(db, userId, id, { payload: {} });
