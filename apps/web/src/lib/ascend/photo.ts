// The optional photo of an ASCEND participant (spec 175, P6). Off unless ASCEND_PHOTO=on: GML has to approve the notice first.
//
//   who      she adds and replaces her own while she takes part and her consent stands, and removes it at any time; an administrator may remove it. She and the administrators see it, the
//            administrators only while her consent stands (lib/documents.ts, /api/documents/[id]). Nobody else, in no list,
//            report or download.
//   what     the browser sends a small JPEG. The server does not trust it: it decodes the picture and draws it again, so
//            nothing but the picture is left (no place, time or camera, and nothing that hides behind it).
//   storage  the row in `files` comes before the object, and a new picture is a new address. A photo that no participant
//            points at is rubbish: it is removed here at once and, where that failed, by the worker
//            (apps/worker/src/photos.ts). The backup keeps deleted files for a time: the notice says so.

import "server-only";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db } from "@gml/db";
import { ascendParticipants, files } from "@gml/db/schema";
import { ADMIN_ROLES, hasAnyRole } from "@gml/shared/auth/roles";
import { recordAuditTx } from "@/lib/audit";
import { documentRow, mayAddPhoto, photoOn, sniffDocument, type Actor } from "@/lib/documents";
import { rateLimit } from "@/lib/rate-limit";
import { BUCKETS, storage } from "@/lib/video/storage";

/** What the browser makes (components/ascend/PhotoEditor.tsx) and what is stored at most. */
export const PHOTO = { width: 480, height: 600, maxBytes: 900 * 1024, maxPixels: 4_000_000 };

export type PhotoError = "off" | "not_found" | "not_a_photo" | "too_large" | "too_many" | "storage";

/** The picture drawn again as a JPEG of at most 480 x 600, or null when it is none. */
export async function redrawn(bytes: Uint8Array): Promise<Buffer | null> {
  const sniffed = sniffDocument(bytes);
  if ("refused" in sniffed || sniffed.type !== "image/jpeg") return null;
  const { default: sharp } = await import("sharp"); // loaded only when somebody sends a photo
  try {
    return await sharp(bytes, { limitInputPixels: PHOTO.maxPixels })
      .rotate() // as the camera was held; written into the picture, because the note about it goes
      .resize({ width: PHOTO.width, height: PHOTO.height, fit: "inside", withoutEnlargement: true })
      .toColourspace("srgb")
      .jpeg({ quality: 82 })
      .toBuffer();
  } catch {
    return null; // broken, cut short or too many pixels
  }
}

/** Takes a photo that nobody points at out of the storage, then its row. A failure is left for the worker. */
async function forget(fileId: string): Promise<void> {
  try {
    const [f] = await db.select({ key: files.objectKey }).from(files).where(eq(files.id, fileId));
    if (!f) return;
    await storage.remove(BUCKETS.documents, [f.key]);
    await db.delete(files).where(eq(files.id, fileId));
  } catch (err) {
    console.error(`[ascend] photo ${fileId} is not removed yet, the worker tries again`, err);
  }
}

/** Points the participant at another photo, or at none. The file that was there before, or null when there is no such participant. */
const point = (actor: Actor, who: { userId: string } | { participantId: string }, fileId: string | null) =>
  db.transaction(async (tx) => {
    const [p] = await tx
      .select({ id: ascendParticipants.id, was: ascendParticipants.photoFileId })
      .from(ascendParticipants)
      .where("userId" in who ? and(eq(ascendParticipants.userId, who.userId), eq(ascendParticipants.active, true)) : eq(ascendParticipants.id, who.participantId))
      .for("update");
    if (!p) return null;
    if (p.was !== fileId) {
      await tx.update(ascendParticipants).set({ photoFileId: fileId, updatedAt: new Date() }).where(eq(ascendParticipants.id, p.id));
      await recordAuditTx(tx, { action: fileId ? "ascend_photo.saved" : "ascend_photo.removed", entityType: "ascend_participant", entityId: p.id, userId: actor.id, metadata: {} });
    }
    return { was: p.was };
  });

/** Her own photo, new or in place of the one before. */
export async function savePhoto(actor: Actor, bytes: Uint8Array): Promise<{ ok: true; fileId: string } | { ok: false; error: PhotoError }> {
  if (!photoOn()) return { ok: false, error: "off" };
  const [mine] = await db.select({ id: ascendParticipants.id }).from(ascendParticipants).where(and(eq(ascendParticipants.userId, actor.id), eq(ascendParticipants.active, true)));
  if (!mine || !(await mayAddPhoto(mine.id))) return { ok: false, error: "not_found" };
  if (bytes.byteLength > PHOTO.maxBytes) return { ok: false, error: "too_large" };
  if (!(await rateLimit({ bucket: "ascend-photo", id: actor.id, limit: 20, windowMs: 60 * 60_000 })).ok) return { ok: false, error: "too_many" };
  const picture = await redrawn(bytes);
  if (!picture) return { ok: false, error: "not_a_photo" };

  const [file] = await db.insert(files).values(documentRow(`photo/${randomUUID()}.jpg`, "image/jpeg", picture, null, actor.id)).returning({ id: files.id, key: files.objectKey });
  try {
    await storage.put(BUCKETS.documents, file!.key, picture, "image/jpeg");
  } catch (err) {
    console.error("[ascend] storage refused a photo", err);
    await forget(file!.id);
    return { ok: false, error: "storage" };
  }
  const done = await point(actor, { userId: actor.id }, file!.id);
  if (!done) {
    await forget(file!.id);
    return { ok: false, error: "not_found" };
  }
  if (done.was) await forget(done.was);
  return { ok: true, fileId: file!.id };
}

/** Her own photo away; or, for an administrator, that of `participantId`. Works also while the switch is off: nobody is kept from removing it. */
export async function removePhoto(actor: Actor, participantId?: string): Promise<boolean> {
  if (participantId && !hasAnyRole(actor.role, ADMIN_ROLES)) return false;
  const done = await point(actor, participantId ? { participantId } : { userId: actor.id }, null);
  if (done?.was) await forget(done.was);
  return done !== null;
}
