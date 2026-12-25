// Documents people hand in (spec 172, AS-03/AS-05/AS-11; ADR-16): an ASCEND
// participant's consent form, or the files of an assignment attempt, kept in
// the private `documents` bucket (_post/020) and only ever served by
// /api/documents/[id].
//
//   who        a consent is handed in and seen by the participant's own login
//              and by programme admins; nobody else (BQ-24's proposed viewers --
//              a trainer sees at most that one exists); she hands one in only
//              while her profile is active. An attempt's evidence is seen by
//              its participant, the admins and the trainers who review it
//              (spec 172, AP-E; lib/programmes/review.ts). On a workbook
//              attempt staff see them only once it is sent and while her
//              consent stands (spec 174). Anyone else gets the same answer as
//              for a document that does not exist.
//              A participant's photo (spec 175, lib/ascend/photo.ts) is seen by
//              her and, while her consent stands, the admins.
//   what       the type is SNIFFED from the bytes (PDF, JPEG, PNG) and stored
//              as sniffed; a body cut short by the proxy's 10 MiB buffer is
//              caught by each format's end marker. An HTML page renamed .pdf
//              is refused.
//   record     the file row, the consent row (superseding the current one) and
//              the audit row commit together; a view is audited BEFORE a byte
//              moves, and a view that cannot be audited is not served.

import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { db } from "@gml/db";
import { ASCEND_PROGRAMME_ID, ascendParticipants, assignmentSubmissionFiles, assignmentSubmissions, consentDocuments, files, programmeEnrolments } from "@gml/db/schema";
import { ADMIN_ROLES, hasAnyRole, type RoleName } from "@gml/shared/auth/roles";
import { isWorkbookTask } from "@/admin/entities/assignments";
import { ownAttempt } from "@/lib/assignments";
import { recordAuditTx } from "@/lib/audit";
import { notWithdrawnSince } from "@/lib/mel/consent-rule";
import { currentConsent } from "@/lib/mel/survey";
import { openEnrolment } from "@/lib/programmes/participant";
import { mayReviewSubmission } from "@/lib/programmes/review";
import { BUCKETS, storage } from "@/lib/video/storage";

/** The largest document: the proxy buffers 10 MiB of a body (admin/pdf-upload.ts). */
export const DOCUMENT_MAX_BYTES = 9 * 1024 * 1024;
/** The body: the document plus the multipart framing and the other fields. */
export const DOCUMENT_MAX_BODY_BYTES = DOCUMENT_MAX_BYTES + 64 * 1024;

export type DocumentType = "application/pdf" | "image/jpeg" | "image/png";
export type DocumentRefusal = "no_file" | "too_large" | "unsupported" | "truncated";
const EXTENSION: Record<DocumentType, string> = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png" };

const startsWith = (b: Uint8Array, sig: number[]) => sig.every((v, i) => b[i] === v);
const tailHas = (b: Uint8Array, marker: string) =>
  Buffer.from(b.subarray(Math.max(0, b.byteLength - 1024))).toString("latin1").includes(marker);

/** What the bytes are, whatever the browser said, or why they are refused. */
export function sniffDocument(bytes: Uint8Array): { type: DocumentType } | { refused: DocumentRefusal } {
  if (bytes.byteLength === 0) return { refused: "no_file" };
  if (bytes.byteLength > DOCUMENT_MAX_BYTES) return { refused: "too_large" };
  const [type, end]: [DocumentType, string] | [null, null] = startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d]) // %PDF-
    ? ["application/pdf", "%%EOF"]
    : startsWith(bytes, [0xff, 0xd8, 0xff])
      ? ["image/jpeg", "\xff\xd9"]
      : startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
        ? ["image/png", "IEND"]
        : [null, null];
  if (!type) return { refused: "unsupported" };
  return tailHas(bytes, end) ? { type } : { refused: "truncated" };
}

/**
 * Whether EXIF at `at` (a TIFF block) names a place: a GPS directory with a latitude or a longitude. A camera with
 * location off may still write the directory, with its version alone.
 */
function tiffLocated(b: Buffer, at: number): boolean {
  const order = b.toString("latin1", at, at + 2);
  if (order !== "II" && order !== "MM") return false;
  const le = order === "II";
  const u16 = (o: number) => (o + 2 <= b.length ? (le ? b.readUInt16LE(o) : b.readUInt16BE(o)) : 0);
  const u32 = (o: number) => (o + 4 <= b.length ? (le ? b.readUInt32LE(o) : b.readUInt32BE(o)) : 0);
  /** The entries of the directory at `o`, as [tag, offset of the value]. */
  const entries = (o: number) => Array.from({ length: Math.min(u16(o), 500) }, (_, i) => [u16(o + 2 + 12 * i), o + 10 + 12 * i] as const);
  return entries(at + u32(at + 4)).some(([tag, value]) => tag === 0x8825 && entries(at + u32(value)).some(([g]) => g >= 1 && g <= 4));
}

/** Where a photo was taken, in its EXIF (JPEG and PNG) or in the text a JPEG or PNG carries (XMP). */
function hasLocation(bytes: Uint8Array): boolean {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // shortcut: compressed metadata (a PNG's zTXt, a compressed iTXt) is not opened; the browser has drawn the photo again before this.
  if (b.includes("GPSLatitude")) return true;
  for (const [marker, skip] of [["Exif\0\0", 6], ["eXIf", 4]] as const) {
    for (let at = b.indexOf(marker, 0, "latin1"); at >= 0; at = b.indexOf(marker, at + 1, "latin1")) {
      if (tiffLocated(b, at + skip)) return true;
    }
  }
  return false;
}

/** For a file handed into the workbook: sniffDocument, and a photo that still says where it was taken is refused (plan E6). */
export function sniffUpload(bytes: Uint8Array): { type: DocumentType } | { refused: DocumentRefusal | "location" } {
  const sniffed = sniffDocument(bytes);
  if ("refused" in sniffed || sniffed.type === "application/pdf") return sniffed;
  return hasLocation(bytes) ? { refused: "location" } : sniffed;
}

/** The last part of an object's key: nothing of the name she gave it. */
export const objectName = (type: DocumentType) => `${randomUUID()}.${EXTENSION[type]}`;

/** The `files` row of a document just put in the `documents` bucket. */
export const documentRow = (key: string, type: DocumentType, bytes: Uint8Array, filename: string | null, ownerUserId: string) => ({
  bucket: BUCKETS.documents,
  objectKey: key,
  mimeType: type,
  sizeBytes: bytes.byteLength,
  checksumSha256: createHash("sha256").update(bytes).digest("hex"),
  originalFilename: filename?.slice(0, 200) ?? null,
  kind: "attachment" as const,
  status: "stored" as const,
  ownerUserId,
  verifiedAt: new Date(),
});

export type Actor = { id: string; role: RoleName };

/** The participant, if `actor` may hand in or see her consent: an admin, or her own login. */
async function consentSubject(actor: Actor, participantId: string) {
  const [p] = await db
    .select({ id: ascendParticipants.id, userId: ascendParticipants.userId, active: ascendParticipants.active })
    .from(ascendParticipants)
    .where(eq(ascendParticipants.id, participantId))
    .limit(1);
  if (!p) return null;
  return hasAnyRole(actor.role, ADMIN_ROLES) || p.userId === actor.id ? p : null;
}

export type StoreResult =
  | { ok: true; consentId: string; fileId: string }
  | { ok: false; error: DocumentRefusal | "not_found" | "conflict" | "programme_required" | "storage" };

/**
 * Hand in a consent form for `participantId` (and `programmeId`, or none). It
 * becomes the current consent; the one it replaces is marked superseded and
 * kept. Admins verify it later (AS-05).
 *
 * Only an admin replaces a form that is received or verified, or files one for
 * a programme the participant is not enrolled in (SEC-4): her own hand-in
 * names a programme she is in (else 400/404) and only when no valid form
 * counts there -- the programme's own or a general one (programme NULL), as
 * progress.ts consents() reads them -- so she cannot undo a verification.
 * The refusal is 409. A deactivated profile hands in nothing (404, spec 172
 * L-2); an admin may still file for it.
 */
export async function storeConsent(input: {
  actor: Actor;
  participantId: string;
  programmeId: string | null;
  bytes: Uint8Array;
  filename: string | null;
}): Promise<StoreResult> {
  const subject = await consentSubject(input.actor, input.participantId);
  if (!subject) return { ok: false, error: "not_found" };
  const admin = hasAnyRole(input.actor.role, ADMIN_ROLES);
  if (!admin) {
    if (!subject.active) return { ok: false, error: "not_found" };
    if (!input.programmeId) return { ok: false, error: "programme_required" };
    const [enrolled] = await db
      .select({ id: programmeEnrolments.id })
      .from(programmeEnrolments)
      .where(and(eq(programmeEnrolments.ascendParticipantId, input.participantId), eq(programmeEnrolments.programmeId, input.programmeId)))
      .limit(1);
    if (!enrolled) return { ok: false, error: "not_found" };
  }
  const sniffed = sniffDocument(input.bytes);
  if ("refused" in sniffed) return { ok: false, error: sniffed.refused };

  const key = `consent/${input.participantId}/${randomUUID()}.${EXTENSION[sniffed.type]}`;
  try {
    await storage.put(BUCKETS.documents, key, input.bytes, sniffed.type);
  } catch (err) {
    console.error("[documents] storage refused the consent form", err);
    return { ok: false, error: "storage" };
  }
  try {
    const same = input.programmeId ? eq(consentDocuments.programmeId, input.programmeId) : isNull(consentDocuments.programmeId);
    const stored = await db.transaction(async (tx) => {
      // Her row, then the form: a retention run's order (lib/consent-retention.ts), so a replacement waits for a run, never deadlocks with it.
      await tx
        .select({ id: ascendParticipants.id })
        .from(ascendParticipants)
        .where(eq(ascendParticipants.id, input.participantId))
        .for("key share"); // i18n-ignore: a Postgres lock strength, never shown
      const currents = await tx
        .select({ id: consentDocuments.id, programmeId: consentDocuments.programmeId, inForce: sql<boolean>`${notWithdrawnSince("consent_documents")}` })
        .from(consentDocuments)
        .where(
          and(
            eq(consentDocuments.participantId, input.participantId),
            // the same programme's, or for a general consent the one with none; her own hand-in also yields to a general form
            admin ? same : or(same, isNull(consentDocuments.programmeId)),
            inArray(consentDocuments.status, ["received", "verified"]),
          ),
        )
        .for("update");
      // A withdrawal ends an ASCEND or general consent for good (lib/mel/consent-rule.ts): such a row no longer blocks her own
      // new hand-in. It still holds the one-current-consent slot, so the new form supersedes it below. Other programmes: all in force.
      const mayEnd = (input.programmeId ?? null) === null || input.programmeId === ASCEND_PROGRAMME_ID;
      if (!admin && currents.some((r) => !mayEnd || r.inForce)) return { ok: false as const, error: "conflict" as const };
      const current = currents.find((r) => r.programmeId === (input.programmeId ?? null));
      const [file] = await tx
        .insert(files)
        .values({
          bucket: BUCKETS.documents,
          objectKey: key,
          mimeType: sniffed.type,
          sizeBytes: input.bytes.byteLength,
          checksumSha256: createHash("sha256").update(input.bytes).digest("hex"),
          originalFilename: input.filename?.slice(0, 200) ?? null,
          kind: "attachment",
          status: "stored",
          ownerUserId: input.actor.id,
          verifiedAt: new Date(),
        })
        .returning({ id: files.id });
      if (current) {
        await tx.update(consentDocuments).set({ status: "superseded", updatedAt: new Date() }).where(eq(consentDocuments.id, current.id));
      }
      const [consent] = await tx
        .insert(consentDocuments)
        .values({
          participantId: input.participantId,
          programmeId: input.programmeId,
          fileId: file!.id,
          supersedesId: current?.id ?? null,
          uploadedByUserId: input.actor.id,
        })
        .returning({ id: consentDocuments.id });
      await recordAuditTx(tx, {
        action: "consent.uploaded",
        entityType: "consent_document",
        entityId: consent!.id,
        userId: input.actor.id,
        metadata: {
          participantId: input.participantId,
          programmeId: input.programmeId,
          fileId: file!.id,
          type: sniffed.type,
          bytes: input.bytes.byteLength,
          supersedes: current?.id ?? null,
        },
      });
      return { ok: true as const, consentId: consent!.id, fileId: file!.id };
    });
    // Refused: nothing points at the object.
    if (!stored.ok) await storage.remove(BUCKETS.documents, [key]).catch(() => undefined);
    return stored;
  } catch (err) {
    // Nothing points at the object any more: take it back out.
    await storage.remove(BUCKETS.documents, [key]).catch(() => undefined);
    if ((err as { code?: string }).code === "23505") return { ok: false, error: "conflict" };
    throw err;
  }
}

export type OpenResult =
  | { status: 200; body: ReadableStream; size: number; type: string; filename: string }
  | { status: 404 | 410 | 502 | 503 };

type Resolved = { entityType: string; entityId: string; key: string; type: string; erased: boolean; name: string; metadata: Record<string, unknown> };

/** Photos of participants are off until GML has approved the notice (spec 175). */
export const photoOn = () => process.env.ASCEND_PHOTO === "on";
/** A photo is taken in only while the participant takes part and the consent stands. It may be removed at any time. */
export const mayAddPhoto = async (participantId: string) =>
  photoOn() && Boolean(await openEnrolment(db, participantId)) && Boolean(await currentConsent(db, participantId, false));

/** What `fileId` is -- a consent form, an attempt's evidence or a participant's photo -- if `actor` may see it. */
async function resolveDocument(actor: Actor, fileId: string): Promise<Resolved | null> {
  const [consent] = await db
    .select({
      id: consentDocuments.id,
      participantId: consentDocuments.participantId,
      status: consentDocuments.status,
      originalDeletedAt: consentDocuments.originalDeletedAt,
      key: files.objectKey,
      type: files.mimeType,
    })
    .from(consentDocuments)
    .innerJoin(files, eq(files.id, consentDocuments.fileId))
    .where(and(eq(consentDocuments.fileId, fileId), eq(files.bucket, BUCKETS.documents)))
    .limit(1);
  if (consent) {
    if (!(await consentSubject(actor, consent.participantId))) return null;
    return {
      entityType: "consent_document",
      entityId: consent.id,
      key: consent.key,
      type: consent.type,
      // Erased, or its original deleted after retention (lib/consent-retention.ts): the row and its status stay.
      erased: consent.status === "erased" || consent.originalDeletedAt !== null,
      name: "consent",
      metadata: { fileId, participantId: consent.participantId },
    };
  }
  const [evidence] = await db
    .select({
      submissionId: assignmentSubmissionFiles.submissionId,
      key: files.objectKey,
      type: files.mimeType,
      status: assignmentSubmissions.status,
      /** Set on a workbook attempt only (_post/030). */
      versionId: assignmentSubmissions.activityVersionId,
      participantId: programmeEnrolments.ascendParticipantId,
    })
    .from(assignmentSubmissionFiles)
    .innerJoin(files, eq(files.id, assignmentSubmissionFiles.fileId))
    .innerJoin(assignmentSubmissions, eq(assignmentSubmissions.id, assignmentSubmissionFiles.submissionId))
    .innerJoin(programmeEnrolments, eq(programmeEnrolments.id, assignmentSubmissions.enrolmentId))
    .where(and(eq(assignmentSubmissionFiles.fileId, fileId), eq(files.bucket, BUCKETS.documents), isNull(files.deletedAt)))
    .limit(1);
  if (!evidence) return photoOn() ? resolvePhoto(actor, fileId) : null;
  if (!(await maySeeEvidence(actor, evidence))) return null;
  return {
    entityType: "assignment_submission",
    entityId: evidence.submissionId,
    key: evidence.key,
    type: evidence.type,
    erased: false,
    name: "evidence",
    metadata: { fileId },
  };
}

/** The photo a participant has now: hers, and the admins' while her consent stands. One she replaced or removed is nobody's. */
async function resolvePhoto(actor: Actor, fileId: string): Promise<Resolved | null> {
  const [p] = await db
    .select({ id: ascendParticipants.id, userId: ascendParticipants.userId, active: ascendParticipants.active, key: files.objectKey, type: files.mimeType })
    .from(ascendParticipants)
    .innerJoin(files, eq(files.id, ascendParticipants.photoFileId))
    .where(eq(ascendParticipants.photoFileId, fileId));
  if (!p) return null;
  const mine = p.userId === actor.id && p.active;
  if (!mine && !(hasAnyRole(actor.role, ADMIN_ROLES) && (await currentConsent(db, p.id, false)))) return null;
  return { entityType: "ascend_participant", entityId: p.id, key: p.key, type: p.type, erased: false, name: "photo", metadata: { fileId } };
}

/**
 * An attempt's evidence: its participant, the admins, and the trainers who may review it (AP-E). A workbook draft is
 * hers alone, and staff see what she sent only while her consent stands, as on the submission page.
 */
async function maySeeEvidence(actor: Actor, e: { submissionId: string; status: string; versionId: string | null; participantId: string | null }) {
  if (await ownAttempt(db, actor.id, e.submissionId)) return true;
  if (!hasAnyRole(actor.role, ADMIN_ROLES) && !(await mayReviewSubmission(db, actor.id, e.submissionId))) return false;
  if (!e.versionId) return true;
  return e.status !== "draft" && (await currentConsent(db, e.participantId!, false)) !== null;
}

/**
 * Serve the document `fileId` to `actor`, or say why not. A consent form, an
 * attempt's evidence or a participant's photo; anything else, and anything `actor` may not see, is
 * 404. An erased consent, or one whose original was deleted after retention,
 * is 410 to those who could see it.
 */
export async function openDocument(actor: Actor, fileId: string): Promise<OpenResult> {
  const doc = await resolveDocument(actor, fileId);
  if (!doc) return { status: 404 };
  if (doc.erased) return { status: 410 };

  // Attributable first: a view that cannot be recorded is not served.
  try {
    await recordAuditTx(db, { action: "document.viewed", entityType: doc.entityType, entityId: doc.entityId, userId: actor.id, metadata: doc.metadata });
  } catch (err) {
    console.error("[documents] could not audit a view; refusing it", err);
    return { status: 503 };
  }
  try {
    const stream = await storage.stream(BUCKETS.documents, doc.key);
    const ext = doc.key.slice(doc.key.lastIndexOf(".") + 1);
    return { status: 200, body: stream.body, size: stream.size, type: doc.type, filename: `${doc.name}.${ext}` };
  } catch {
    return { status: 502 };
  }
}

/** The most files one attempt carries. */
export const ATTEMPT_MAX_FILES = 10;

/** Add a file to her own draft attempt (AS-11). The file, its link and the audit row commit together. */
export async function storeAssignmentFile(input: { actor: Actor; submissionId: string; bytes: Uint8Array; filename: string | null }): Promise<
  { ok: true; fileId: string } | { ok: false; error: DocumentRefusal | "not_found" | "not_draft" | "too_many" | "storage" }
> {
  const attempt = await ownAttempt(db, input.actor.id, input.submissionId);
  if (!attempt) return { ok: false, error: "not_found" };
  // A workbook attempt takes its files through its upload box (lib/workbook/files.ts).
  if (attempt.status !== "draft" || !attempt.enrolmentOpen || (await isWorkbookTask(db, attempt.assignmentId))) return { ok: false, error: "not_draft" };
  if (attempt.files >= ATTEMPT_MAX_FILES) return { ok: false, error: "too_many" };
  const sniffed = sniffDocument(input.bytes);
  if ("refused" in sniffed) return { ok: false, error: sniffed.refused };

  const key = `assignment/${input.submissionId}/${objectName(sniffed.type)}`;
  try {
    await storage.put(BUCKETS.documents, key, input.bytes, sniffed.type);
  } catch (err) {
    console.error("[documents] storage refused an assignment file", err);
    return { ok: false, error: "storage" };
  }
  try {
    return await db.transaction(async (tx) => {
      const [file] = await tx.insert(files).values(documentRow(key, sniffed.type, input.bytes, input.filename, input.actor.id)).returning({ id: files.id });
      // _post/021 refuses this unless the attempt is still a draft.
      await tx.insert(assignmentSubmissionFiles).values({ submissionId: input.submissionId, fileId: file!.id });
      await recordAuditTx(tx, {
        action: "assignment.file_added",
        entityType: "assignment_submission",
        entityId: input.submissionId,
        userId: input.actor.id,
        metadata: { fileId: file!.id, type: sniffed.type, bytes: input.bytes.byteLength },
      });
      return { ok: true as const, fileId: file!.id };
    });
  } catch (err) {
    await storage.remove(BUCKETS.documents, [key]).catch(() => undefined);
    if ((err as { code?: string }).code === "23514") return { ok: false, error: "not_draft" };
    throw err;
  }
}

export type ConsentChange = "verified" | "rejected" | "withdrawn" | "erased";
export type ChangeResult = { ok: true } | { ok: false; error: "not_found" | "forbidden" | "state" | "note_required" | "own_request" };

/** From which statuses each change may be made. */
const FROM: Record<ConsentChange, readonly string[]> = {
  verified: ["received"],
  rejected: ["received"],
  withdrawn: ["received", "verified"],
  erased: ["received", "verified", "rejected", "superseded", "withdrawn"],
};

/**
 * An administrator's decision on a consent (AS-05): verify or reject one that
 * was received while its original is still kept (a rejection says why),
 * record that it was withdrawn, or -- a super admin only -- erase it: the
 * stored form is deleted and the row stays as the record that a consent
 * existed and was erased. Each change and its
 * audit row commit together; the object is removed after the commit (a failure
 * there is logged for the erasure runbook in docs/operations.md, and the
 * document already answers 410).
 *
 * No self-review (plan E.8): nobody verifies or rejects the form of the
 * participant whose login is her own (own_request). Recording her own
 * withdrawal or erasing her own form is no review, and stays open to her.
 */
export async function changeConsent(actor: Actor, consentId: string, change: ConsentChange, note: string | null): Promise<ChangeResult> {
  if (!hasAnyRole(actor.role, ADMIN_ROLES) || (change === "erased" && actor.role !== "super_admin")) {
    return { ok: false, error: "forbidden" };
  }
  if (change === "rejected" && !note?.trim()) return { ok: false, error: "note_required" };
  const now = new Date();
  const result = await db.transaction(async (tx) => {
    const [c] = await tx
      .select({
        status: consentDocuments.status,
        originalDeletedAt: consentDocuments.originalDeletedAt,
        fileId: consentDocuments.fileId,
        source: consentDocuments.source,
        participantId: consentDocuments.participantId,
        participantUserId: ascendParticipants.userId,
      })
      .from(consentDocuments)
      .innerJoin(ascendParticipants, eq(ascendParticipants.id, consentDocuments.participantId))
      .where(eq(consentDocuments.id, consentId))
      .for("update", { of: consentDocuments });
    if (!c) return { ok: false as const, error: "not_found" as const };
    const reviewed = change === "verified" || change === "rejected";
    if (reviewed && c.participantUserId === actor.id) return { ok: false as const, error: "own_request" as const };
    // A review needs the form: none once retention deleted its original (lib/consent-retention.ts).
    if (!FROM[change].includes(c.status) || (reviewed && c.originalDeletedAt)) return { ok: false as const, error: "state" as const };
    await tx
      .update(consentDocuments)
      .set({
        status: change,
        updatedAt: now,
        ...(reviewed ? { reviewedAt: now, reviewedByUserId: actor.id, reviewNote: note?.trim().slice(0, 240) || null } : {}),
        // The database's clock, as created_at uses, so "withdrawn after she consented" never compares two machines (lib/mel/consent-rule.ts).
        // Erasing a received or verified consent ends it the same way a withdrawal does; erasing a rejected or superseded form does not.
        ...(change === "withdrawn" || (change === "erased" && ["received", "verified"].includes(c.status)) ? { withdrawnAt: sql`now()` } : {}),
        ...(change === "erased" ? { erasedAt: now, erasedByUserId: actor.id } : {}),
      })
      .where(eq(consentDocuments.id, consentId));
    let key: string | null = null;
    if (change === "erased") {
      // An upload has a stored form to delete. A digital consent has none: its evidence is redacted by the
      // database in this same statement (_post/029 consent_document_digital_rules), personal data never goes to audit.
      if (c.source === "upload" && c.fileId) {
        const [f] = await tx.update(files).set({ deletedAt: now }).where(eq(files.id, c.fileId)).returning({ key: files.objectKey });
        key = f?.key ?? null;
      }
    }
    await recordAuditTx(tx, {
      action: `consent.${change}`,
      entityType: "consent_document",
      entityId: consentId,
      userId: actor.id,
      metadata: { participantId: c.participantId, from: c.status, ...(change === "rejected" ? { hasNote: true } : {}) },
    });
    return { ok: true as const, key };
  });
  if (!result.ok) return result;
  if (result.key) {
    await storage.remove(BUCKETS.documents, [result.key]).catch((err) => {
      console.error(`[documents] consent ${consentId} erased but its object was not removed; see the erasure runbook`, err);
    });
  }
  return { ok: true };
}
