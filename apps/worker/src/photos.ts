// Photos of ASCEND participants that must go (spec 175; apps/web/src/lib/ascend/photo.ts).

import { and, eq, inArray, notExists, sql } from "drizzle-orm";
import { db } from "@gml/db";
import { ascendParticipants, files } from "@gml/db/schema";
import { BUCKETS } from "@gml/shared/storage/buckets";
import { removeObjects } from "@gml/shared/storage/client";
import { supabase } from "./transcode.js";

/**
 * Lets go the photo of whoever's last enrolment ended 90 days ago, as apps/web/src/lib/consent-retention.ts counts it for
 * consent papers. Off unless ASCEND_PHOTO_RETENTION=enabled, which waits for GML's approval of the notice.
 */
export async function letGoEndedPhotos(): Promise<number> {
  if (process.env.ASCEND_PHOTO_RETENTION !== "enabled") return 0;
  const { rowCount } = await db.execute(sql`
    WITH gone AS (
      UPDATE ascend_participants p SET photo_file_id = NULL, updated_at = now()
       WHERE p.photo_file_id IS NOT NULL
         AND (SELECT bool_and(e.status NOT IN ('active', 'paused')) AND max(e.ended_on) + 90 <= (now() AT TIME ZONE 'Asia/Kolkata')::date
                FROM programme_enrolments e WHERE e.ascend_participant_id = p.id)
      RETURNING p.id)
    INSERT INTO audit_log (action, entity_type, entity_id, metadata)
    SELECT 'ascend_photo.removed', 'ascend_participant', id::text, '{"by":"retention"}'::jsonb FROM gone`);
  return rowCount ?? 0;
}

/**
 * Photos that no participant points at: replaced or removed when the storage did not answer, or an upload that broke off.
 * Only rows older than a day: a younger one may be on its way to its participant. The object goes before the row, so that
 * a removal that failed is tried again.
 */
export async function removeUnusedPhotos(): Promise<number> {
  const unused = await db
    .select({ id: files.id, key: files.objectKey })
    .from(files)
    .where(
      and(
        eq(files.bucket, BUCKETS.documents),
        sql`${files.objectKey} LIKE 'photo/%'`,
        sql`${files.createdAt} < now() - interval '1 day'`,
        notExists(db.select({ id: ascendParticipants.id }).from(ascendParticipants).where(eq(ascendParticipants.photoFileId, files.id))),
      ),
    )
    .limit(100);
  if (!unused.length) return 0;
  await removeObjects(supabase(), BUCKETS.documents, unused.map((f) => f.key));
  await db.delete(files).where(inArray(files.id, unused.map((f) => f.id)));
  return unused.length;
}
