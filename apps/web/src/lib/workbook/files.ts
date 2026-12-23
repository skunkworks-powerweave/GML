// Files in the workbook (spec 174; plan E6, WP 4.1c): the pictures and PDFs an
// activity shows, and the photos and PDFs a participant adds to her answers.
//
// Hers are the files of her attempt at the activity's task, added and removed
// only while it is a draft and the activity is open to her. Every write takes
// the locks of draft.ts, so two of her tabs make one draft and a submission
// sees a file or does not. A change of her files is one revision of the draft:
// a page that did not see it is told before it sends.
//
// `openMediaFile` is behind GET /api/workbook/file/[mediaId]. Every refusal is
// the same, and an opening is recorded before a byte moves.

import "server-only";
import { createHash } from "node:crypto";
import { and, asc, desc, eq, inArray, isNotNull, isNull, like, or, sql } from "drizzle-orm";
import { assignmentSubmissionFiles, assignmentSubmissions, files, learningMedia, workbookReleases, workbookVersionMedia } from "@gml/db/schema";
import type { Activity } from "@gml/shared/workbook";
import { recordAuditTx } from "@/lib/audit";
import { ATTEMPT_MAX_FILES, documentRow, objectName, sniffUpload, type DocumentRefusal, type OpenResult } from "@/lib/documents";
import { isUuid } from "@/lib/ids";
import { BUCKETS, storage, type BucketName } from "@/lib/video/storage";
import type { DbOrTx } from "../approvals/types";
import { isAdmin, type Actor, type Db } from "../visibility";
import { modeOf, participantWork, trainerWorkbookAccess, workbookAccess, type AttemptRow, type WorkbookAccess } from "./access";
import { closedTo, createDraft, inActivity, onVersion, seedOf, startedProgress } from "./draft";
import { refused, safely, type Refused, type WorkbookError } from "./errors";

export type Upload = { id: string; name: string | null; type: string; size: number | null };
export type UploadError = WorkbookError | DocumentRefusal | "location" | "too_many" | "storage" | "id_used";
type Failed = { ok: false; error: UploadError };
const failed = (error: UploadError): Failed => ({ ok: false, error });

/** Does the activity ask for a file? (_post/030 takes one only then.) */
export const takesFiles = (a: Activity) => a.parts.some((p) => p.blocks.some((b) => b.type === "upload"));

/** The files of one attempt, in the order she added them. No check: the caller has established whose it is. */
export const attemptFiles = (db: DbOrTx, submissionId: string): Promise<Upload[]> =>
  db
    .select({ id: files.id, name: files.originalFilename, type: files.mimeType, size: files.sizeBytes })
    .from(assignmentSubmissionFiles)
    .innerJoin(files, eq(files.id, assignmentSubmissionFiles.fileId))
    .where(and(eq(assignmentSubmissionFiles.submissionId, submissionId), isNull(files.deletedAt)))
    .orderBy(asc(assignmentSubmissionFiles.createdAt), asc(assignmentSubmissionFiles.id));

/** Sent and not sent back: nothing about it changes. */
const isSent = (latest: AttemptRow | null) => latest !== null && latest.status !== "draft" && latest.status !== "changes_requested";

/** Why she cannot add a file here, or null. */
const noUpload = (a: WorkbookAccess, versionId: unknown): WorkbookError | null =>
  closedTo(a) ?? (!onVersion(a, versionId) ? "version_unknown" : !a.release.assignmentId || !takesFiles(a.version.definition) ? "forbidden" : null);

export const remove = (key: string) => storage.remove(BUCKETS.documents, [key]).catch((err) => console.error("[workbook] an object could not be removed", { key }, err));

/**
 * After a write that did not say it was done. The connection may have broken just after the database had it, so the
 * object goes only when no row names it; where that cannot be asked it stays.
 */
export async function removeUnnamed(db: DbOrTx, key: string): Promise<void> {
  const named = await db.select({ id: files.id }).from(files).where(eq(files.objectKey, key)).then((rows) => rows.length > 0, () => true);
  if (!named) await remove(key);
}

export async function put(key: string, bytes: Uint8Array, type: string): Promise<boolean> {
  try {
    await storage.put(BUCKETS.documents, key, bytes, type);
    return true;
  } catch (err) {
    console.error("[workbook] storage refused a file", err);
    return false;
  }
}

/** The latest attempt and the draft's revision (0 when it is not a draft), as a phone names them in a submission. */
const numbers = (a: { attempt: number; status: string; revision: number } | null | undefined) => ({ attempt: a?.attempt ?? 0, revision: a?.status === "draft" ? a.revision : 0 });

/** The same for one activity of one of her enrolments, read now. */
export async function draftNow(db: DbOrTx, userId: string, activityId: string, enrolmentId: string): Promise<{ attempt: number; revision: number }> {
  const found = await workbookAccess(db as Db, userId, activityId, { enrolmentId });
  if (!found?.release.assignmentId) return numbers(null);
  const [latest] = await db
    .select({ attempt: assignmentSubmissions.attempt, status: assignmentSubmissions.status, revision: assignmentSubmissions.revision })
    .from(assignmentSubmissions)
    .where(and(eq(assignmentSubmissions.enrolmentId, found.enrolment.id), eq(assignmentSubmissions.assignmentId, found.release.assignmentId)))
    .orderBy(desc(assignmentSubmissions.attempt))
    .limit(1);
  return numbers(latest);
}

/**
 * A phone's file under an id it has used already. true: it is this one, taken before, whatever has happened to it since.
 * null: the id is free.
 */
export async function takenAs(db: DbOrTx, userId: string, fileId: string, sha: string): Promise<true | null | Failed> {
  const [f] = await db.select({ owner: files.ownerUserId, sha: files.checksumSha256 }).from(files).where(eq(files.id, fileId));
  if (!f) return null;
  return f.owner !== userId ? failed("not_found") : f.sha !== sha ? failed("id_used") : true;
}

type Added = { ok: true; fileId: string; attempt: number; revision: number };

/**
 * Add a photo or a PDF to her draft, starting the draft when this is the first thing in it. `fileId`: the id a phone
 * made for it (a UUID), so that sending it again stores nothing more.
 */
export function addUpload(
  db: Db,
  userId: string,
  input: { activityId: string; enrolmentId?: string; versionId: string; bytes: Uint8Array; filename: string | null; fileId?: string },
): Promise<Added | Failed> {
  return safely(async (): Promise<Added | Failed> => {
    // Looked at before anything is stored, and again under the locks.
    const found = await workbookAccess(db, userId, input.activityId, { enrolmentId: input.enrolmentId });
    if (!found) return refused("not_found");
    const { fileId } = input;
    const sha = createHash("sha256").update(input.bytes).digest("hex");
    // Before the rules: a repeat of what was taken is answered also after she has sent it or the activity has closed.
    const taken = fileId ? await takenAs(db, userId, fileId, sha) : null;
    if (taken === true) {
      const now = await draftNow(db, userId, input.activityId, found.enrolment.id);
      return now.attempt ? { ok: true, fileId: fileId!, ...now } : refused("not_found");
    }
    if (taken) return taken;
    const why = noUpload(found, input.versionId);
    if (why) return refused(why);
    const sniffed = sniffUpload(input.bytes);
    if ("refused" in sniffed) return failed(sniffed.refused);
    const key = `assignment/workbook/${objectName(sniffed.type)}`;
    if (!(await put(key, input.bytes, sniffed.type))) return failed("storage");
    const row = documentRow(key, sniffed.type, input.bytes, input.filename, userId);

    let linked = false;
    try {
      const result = await inActivity<(Added & { added: boolean }) | Failed>(db, userId, input.activityId, found.enrolment.id, async (tx, a, latest) => {
        // The same id from two requests at once: the one that waited finds it here.
        const meanwhile = fileId ? await takenAs(tx, userId, fileId, sha) : null;
        if (meanwhile === true) return { ok: true, fileId: fileId!, added: false, ...numbers(latest) };
        if (meanwhile) return meanwhile;
        const late = noUpload(a, input.versionId);
        if (late) return refused(late);
        if (isSent(latest)) return refused("already_submitted");
        let draft = latest?.status === "draft" ? latest : null;
        if (draft) {
          const held = await tx
            .select({ id: files.id, sha: files.checksumSha256 })
            .from(assignmentSubmissionFiles)
            .innerJoin(files, eq(files.id, assignmentSubmissionFiles.fileId))
            .where(and(eq(assignmentSubmissionFiles.submissionId, draft.id), isNull(files.deletedAt)));
          // The same bytes again, as after a reply that was lost: she has it already.
          const same = held.find((f) => f.sha === row.checksumSha256);
          if (same) return { ok: true, fileId: same.id, added: false, ...numbers(draft) };
          if (held.length >= ATTEMPT_MAX_FILES) return failed("too_many");
        }
        await startedProgress(tx, a);
        if (!draft) {
          const seed = await seedOf(tx, a, latest);
          draft = await createDraft(tx, userId, a, latest, seed.answers, seed.left);
        }
        await tx.update(assignmentSubmissions).set({ revision: draft.revision + 1, updatedAt: sql`now()` }).where(eq(assignmentSubmissions.id, draft.id));
        const [file] = await tx.insert(files).values({ ...row, id: fileId }).returning({ id: files.id });
        await tx.insert(assignmentSubmissionFiles).values({ submissionId: draft.id, fileId: file!.id });
        await recordAuditTx(tx, {
          action: "assignment.file_added",
          entityType: "assignment_submission",
          entityId: draft.id,
          userId,
          metadata: { fileId: file!.id, type: sniffed.type, bytes: input.bytes.byteLength },
        });
        return { ok: true, fileId: file!.id, added: true, attempt: draft.attempt, revision: draft.revision + 1 };
      });
      if (!result.ok) return result;
      linked = result.added;
      return { ok: true, fileId: result.fileId, attempt: result.attempt, revision: result.revision };
    } finally {
      if (!linked) await removeUnnamed(db, key);
    }
  });
}

/** Take a file off her draft. A removal sent twice answers as the first did. */
export function removeUpload(db: Db, userId: string, input: { activityId: string; enrolmentId?: string; fileId: string }): Promise<{ ok: true } | Refused> {
  return safely(async (): Promise<{ ok: true } | Refused> => {
    if (!isUuid(input.fileId)) return refused("not_found");
    const result = await inActivity<{ ok: true; key: string | null } | Refused>(db, userId, input.activityId, input.enrolmentId, async (tx, a, latest) => {
      const why = closedTo(a);
      if (why) return refused(why);
      if (isSent(latest)) return refused("already_submitted");
      const unlinked =
        latest?.status === "draft"
          ? await tx
              .delete(assignmentSubmissionFiles)
              .where(and(eq(assignmentSubmissionFiles.submissionId, latest.id), eq(assignmentSubmissionFiles.fileId, input.fileId)))
              .returning({ id: assignmentSubmissionFiles.id })
          : [];
      if (!unlinked.length) {
        const [gone] = await tx.select({ id: files.id }).from(files).where(and(eq(files.id, input.fileId), eq(files.ownerUserId, userId), isNotNull(files.deletedAt)));
        return gone ? { ok: true, key: null } : refused("not_found");
      }
      const [file] = await tx.update(files).set({ deletedAt: sql`now()` }).where(eq(files.id, input.fileId)).returning({ key: files.objectKey });
      await tx.update(assignmentSubmissions).set({ revision: latest!.revision + 1, updatedAt: sql`now()` }).where(eq(assignmentSubmissions.id, latest!.id));
      await recordAuditTx(tx, { action: "assignment.file_removed", entityType: "assignment_submission", entityId: latest!.id, userId, metadata: { fileId: input.fileId } });
      return { ok: true, key: file!.key };
    });
    if (!result.ok) return result;
    if (result.key) await remove(result.key);
    return { ok: true };
  });
}

/** Is it in the version of an activity she works on or reads, or, behind the trainer switch, in one her trainer's cohort is given? */
async function shownTo(db: Db, userId: string, mediaId: string): Promise<boolean> {
  const versions = new Set((await db.select({ id: workbookVersionMedia.versionId }).from(workbookVersionMedia).where(eq(workbookVersionMedia.mediaId, mediaId))).map((v) => v.id));
  if (!versions.size || !isUuid(userId)) return false;
  const reads = (await participantWork(db, userId)).some((w) => {
    const mode = modeOf(w);
    return mode !== null && mode !== "own" && versions.has(w.versionId);
  });
  if (reads) return true;
  const releases = await db
    .select({ activityId: workbookReleases.activityId, cohortId: workbookReleases.cohortId })
    .from(workbookReleases)
    .where(inArray(workbookReleases.versionId, [...versions]));
  for (const r of releases) if (await trainerWorkbookAccess(db, userId, r.activityId, r.cohortId)) return true;
  return false;
}

/**
 * The picture or PDF of a media record, for someone who may see it; anything else is 404. `keeping`: to keep it on a
 * phone, so only one whose record allows that.
 */
export async function openMediaFile(db: Db, actor: Actor, mediaId: string, { keeping = false } = {}): Promise<OpenResult> {
  if (!isUuid(mediaId)) return { status: 404 };
  const [item] = await db
    .select({ fileId: files.id, bucket: files.bucket, key: files.objectKey, type: files.mimeType, rights: learningMedia.rightsStatus })
    .from(learningMedia)
    .innerJoin(files, eq(files.id, learningMedia.fileId))
    .where(
      and(
        eq(learningMedia.id, mediaId),
        eq(learningMedia.kind, "file"),
        eq(files.status, "stored"),
        isNull(files.deletedAt),
        inArray(files.bucket, [BUCKETS.documents, BUCKETS.pdfs]),
        keeping ? and(eq(learningMedia.offlineAllowed, true), or(like(files.mimeType, "image/%"), eq(files.mimeType, "application/pdf"))) : undefined,
      ),
    );
  // Withdrawn is final for everybody; one waiting for approval is for the administrators, who approve it.
  if (!item || item.rights === "withdrawn" || !(isAdmin(actor) || (item.rights === "approved" && (await shownTo(db, actor.id, mediaId))))) return { status: 404 };
  try {
    await recordAuditTx(db, { action: "document.viewed", entityType: "learning_media", entityId: mediaId, userId: actor.id, metadata: { fileId: item.fileId } });
  } catch (err) {
    console.error("[workbook] could not audit a view; refusing it", err);
    return { status: 503 };
  }
  try {
    const stream = await storage.stream(item.bucket as BucketName, item.key);
    return { status: 200, body: stream.body, size: stream.size, type: item.type, filename: `item.${item.key.slice(item.key.lastIndexOf(".") + 1)}` };
  } catch {
    return { status: 502 };
  }
}
