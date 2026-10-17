// Documents people hand in (spec 172, AS-03/AS-05; ADR-16): an ASCEND
// participant's consent form, kept in the private `documents` bucket
// (_post/020) and only ever served by /api/documents/[id].
//
//   who        a consent is handed in and seen by the participant's own login
//              and by programme admins; nobody else (BQ-24's proposed viewers --
//              a trainer sees at most that one exists). Anyone else gets the
//              same answer as for a document that does not exist.
//   what       the type is SNIFFED from the bytes (PDF, JPEG, PNG) and stored
//              as sniffed; a body cut short by the proxy's 10 MiB buffer is
//              caught by each format's end marker. An HTML page renamed .pdf
//              is refused.
//   record     the file row, the consent row (superseding the current one) and
//              the audit row commit together; a view is audited BEFORE a byte
//              moves, and a view that cannot be audited is not served.

import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { db } from "@gml/db";
import { ascendParticipants, consentDocuments, files } from "@gml/db/schema";
import { ADMIN_ROLES, hasAnyRole, type RoleName } from "@gml/shared/auth/roles";
import { recordAuditTx } from "@/lib/audit";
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

export type Actor = { id: string; role: RoleName };

/** The participant, if `actor` may hand in or see her consent: an admin, or her own login. */
async function consentSubject(actor: Actor, participantId: string) {
  const [p] = await db
    .select({ id: ascendParticipants.id, userId: ascendParticipants.userId })
    .from(ascendParticipants)
    .where(eq(ascendParticipants.id, participantId))
    .limit(1);
  if (!p) return null;
  return hasAnyRole(actor.role, ADMIN_ROLES) || p.userId === actor.id ? p : null;
}

export type StoreResult =
  | { ok: true; consentId: string; fileId: string }
  | { ok: false; error: DocumentRefusal | "not_found" | "conflict" | "storage" };

/**
 * Hand in a consent form for `participantId` (and `programmeId`, or none). It
 * becomes the current consent; the one it replaces is marked superseded and
 * kept. Admins verify it later (AS-05).
 */
export async function storeConsent(input: {
  actor: Actor;
  participantId: string;
  programmeId: string | null;
  bytes: Uint8Array;
  filename: string | null;
}): Promise<StoreResult> {
  if (!(await consentSubject(input.actor, input.participantId))) return { ok: false, error: "not_found" };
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
    return await db.transaction(async (tx) => {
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
      const [current] = await tx
        .select({ id: consentDocuments.id })
        .from(consentDocuments)
        .where(
          and(
            eq(consentDocuments.participantId, input.participantId),
            // the same programme's, or for a general consent the one with none
            input.programmeId ? eq(consentDocuments.programmeId, input.programmeId) : isNull(consentDocuments.programmeId),
            inArray(consentDocuments.status, ["received", "verified"]),
          ),
        )
        .for("update");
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

/**
 * Serve the document `fileId` to `actor`, or say why not. Only a consent form
 * is a document today; anything else, and anything `actor` may not see, is
 * 404. An erased consent is 410 to those who could see it.
 */
export async function openDocument(actor: Actor, fileId: string): Promise<OpenResult> {
  const [doc] = await db
    .select({
      consentId: consentDocuments.id,
      participantId: consentDocuments.participantId,
      status: consentDocuments.status,
      key: files.objectKey,
      type: files.mimeType,
    })
    .from(consentDocuments)
    .innerJoin(files, eq(files.id, consentDocuments.fileId))
    .where(and(eq(consentDocuments.fileId, fileId), eq(files.bucket, BUCKETS.documents)))
    .limit(1);
  if (!doc || !(await consentSubject(actor, doc.participantId))) return { status: 404 };
  if (doc.status === "erased") return { status: 410 };

  // Attributable first: a view that cannot be recorded is not served.
  try {
    await recordAuditTx(db, {
      action: "document.viewed",
      entityType: "consent_document",
      entityId: doc.consentId,
      userId: actor.id,
      metadata: { fileId, participantId: doc.participantId },
    });
  } catch (err) {
    console.error("[documents] could not audit a view; refusing it", err);
    return { status: 503 };
  }
  try {
    const stream = await storage.stream(BUCKETS.documents, doc.key);
    const ext = doc.key.slice(doc.key.lastIndexOf(".") + 1);
    return { status: 200, body: stream.body, size: stream.size, type: doc.type, filename: `consent.${ext}` };
  } catch {
    return { status: 502 };
  }
}
