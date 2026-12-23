// A photo or a PDF for an ordinary task, from the phone, under an id the phone
// made (WP 7.3). The rules are the website's for these files (at most 10 on an
// attempt, only on her open draft); sending one again stores nothing more, as
// for the workbook's files, and a picture that says where it was taken is
// refused, as everything the phone sends.

import "server-only";
import { createHash } from "node:crypto";
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { assignmentSubmissionFiles, files } from "@gml/db/schema";
import { recordAuditTx } from "../audit";
import { ATTEMPT_MAX_FILES, documentRow, objectName, sniffUpload } from "../documents";
import type { Actor, Db } from "../visibility";
import { put, remove, removeUnnamed, takenAs } from "../workbook/files";
import { openDraft } from "./open-draft";

type Where = { enrolmentId: string; assignmentId: string };
type Failed = { ok: false; error: string };
const failed = (error: string): Failed => ({ ok: false, error });
type Added = { ok: true; fileId: string; attempt: number; revision: number };

/** The attempt she has now, for the answer; 0 when there is none. */
export async function taskAttempt(db: Db, actor: Actor, where: Where): Promise<number> {
  const found = await db.transaction((tx) => openDraft(tx as unknown as Db, actor, where.enrolmentId, where.assignmentId, false));
  return found.ok ? found.attempt : 0;
}

export async function addTaskFile(db: Db, actor: Actor, input: Where & { fileId: string; bytes: Uint8Array; filename: string | null }): Promise<Added | Failed> {
  const { fileId, enrolmentId, assignmentId } = input;
  const sha = createHash("sha256").update(input.bytes).digest("hex");
  const answer = (id: string, attempt: number): Added => ({ ok: true, fileId: id, attempt: Math.max(attempt, 1), revision: 0 });
  // Before the rules: a repeat of what was taken is answered also after she has sent it.
  const taken = await takenAs(db, actor.id, fileId, sha);
  if (taken === true) return answer(fileId, await taskAttempt(db, actor, input));
  if (taken) return taken;
  const sniffed = sniffUpload(input.bytes);
  if ("refused" in sniffed) return failed(sniffed.refused);
  const key = `assignment/phone/${objectName(sniffed.type)}`;
  if (!(await put(key, input.bytes, sniffed.type))) return failed("storage");
  const row = documentRow(key, sniffed.type, input.bytes, input.filename, actor.id);

  let linked = false;
  try {
    return await db.transaction(async (t): Promise<Added | Failed> => {
      const tx = t as unknown as Db;
      // Holds her other phone back until this one is in.
      const draft = await openDraft(tx, actor, enrolmentId, assignmentId, true);
      if (!draft.ok) return failed(draft.error);
      const meanwhile = await takenAs(tx, actor.id, fileId, sha);
      if (meanwhile === true) return answer(fileId, draft.attempt);
      if (meanwhile) return meanwhile;
      const held = await tx
        .select({ id: files.id, sha: files.checksumSha256 })
        .from(assignmentSubmissionFiles)
        .innerJoin(files, eq(files.id, assignmentSubmissionFiles.fileId))
        .where(and(eq(assignmentSubmissionFiles.submissionId, draft.submissionId), isNull(files.deletedAt)));
      // The same bytes again, as after a reply that was lost: she has it already.
      const same = held.find((f) => f.sha === row.checksumSha256);
      if (same) return answer(same.id, draft.attempt);
      if (held.length >= ATTEMPT_MAX_FILES) return failed("too_many");
      await tx.insert(files).values({ ...row, id: fileId });
      await tx.insert(assignmentSubmissionFiles).values({ submissionId: draft.submissionId, fileId });
      await recordAuditTx(t, { action: "assignment.file_added", entityType: "assignment_submission", entityId: draft.submissionId, userId: actor.id, metadata: { fileId, type: sniffed.type, bytes: input.bytes.byteLength } });
      linked = true;
      return answer(fileId, draft.attempt);
    });
  } catch (err) {
    linked = false;
    throw err;
  } finally {
    if (!linked) await removeUnnamed(db, key);
  }
}

/** Take a file off her draft. A removal sent twice answers as the first did. */
export async function removeTaskFile(db: Db, actor: Actor, input: Where & { fileId: string }): Promise<{ ok: true } | Failed> {
  const result = await db.transaction(async (t): Promise<{ ok: true; key: string | null } | Failed> => {
    const tx = t as unknown as Db;
    const [gone] = await tx.select({ id: files.id }).from(files).where(and(eq(files.id, input.fileId), eq(files.ownerUserId, actor.id), isNotNull(files.deletedAt)));
    if (gone) return { ok: true, key: null };
    const draft = await openDraft(tx, actor, input.enrolmentId, input.assignmentId, false);
    if (!draft.ok) return failed(draft.error === "no_draft" ? "not_found" : draft.error);
    const unlinked = await tx
      .delete(assignmentSubmissionFiles)
      .where(and(eq(assignmentSubmissionFiles.submissionId, draft.submissionId), eq(assignmentSubmissionFiles.fileId, input.fileId)))
      .returning({ id: assignmentSubmissionFiles.id });
    if (!unlinked.length) return failed("not_found");
    const [file] = await tx.update(files).set({ deletedAt: new Date() }).where(eq(files.id, input.fileId)).returning({ key: files.objectKey });
    await recordAuditTx(t, { action: "assignment.file_removed", entityType: "assignment_submission", entityId: draft.submissionId, userId: actor.id, metadata: { fileId: input.fileId } });
    return { ok: true, key: file!.key };
  });
  if (!result.ok) return result;
  if (result.key) await remove(result.key);
  return { ok: true };
}
