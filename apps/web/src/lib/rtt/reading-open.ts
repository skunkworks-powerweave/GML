// A reading's PDF (rtt_readings.file_key), for someone who may see the reading's subject: the rule and the audit row of
// GET /api/media/reading/[id], written once for the website and the phone app's route.
//
// Who may: the same predicate as every other RTT surface (lib/rtt/scope.ts rttScope). A teacher is shown the subjects of
// her own place and every subject she has started; staff, the whole programme; only an administrator, an inactive
// subject. So this is not programme-wide like /api/media/pdf/[id] (the resources library): a reading of a subject taught
// in another zone, or a retired one, is not found, the same as a reading that does not exist or has no PDF.
//
// The bytes are proxied, not redirected to a signed URL, for the reasons given in /api/media/pdf/[id]: nothing in the
// address bar or the history works without a session. The key is checked against the shape the upload route mints
// before it is read from the bucket, so a key written some other way cannot be used to read another object. Every read
// is audited before the bytes move (SM-9).
//
// Test: tests/behaviour/rtt-reading-pdf.test.ts.

import { NextResponse } from "next/server";
import { and, eq, isNotNull } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { rttReadings, rttSubjects } from "@gml/db/schema";
import { recordAudit } from "@/lib/audit";
import { isReadingFileKey } from "@/lib/rtt/reading-file";
import { rttScope } from "@/lib/rtt/scope";
import type { Actor } from "@/lib/visibility";
import { storage, BUCKETS } from "@/lib/video/storage";

type Db = NodePgDatabase<Record<string, unknown>>;
export type ShownReading = { title: string; fileKey: string; subjectId: string };

/** The reading with its PDF, if `actor` is shown it. `id` is a UUID. */
export async function shownReading(db: Db, actor: Actor, id: string): Promise<ShownReading | null> {
  const scope = await rttScope(db, actor);
  const [row] = await db
    .select({ title: rttReadings.title, fileKey: rttReadings.fileKey, subjectId: rttReadings.rttSubjectId })
    .from(rttReadings)
    .innerJoin(rttSubjects, eq(rttSubjects.id, rttReadings.rttSubjectId))
    .where(and(eq(rttReadings.id, id), isNotNull(rttReadings.fileKey), scope.subjectWhere))
    .limit(1);
  return row && isReadingFileKey(row.fileKey) ? { ...row, fileKey: row.fileKey } : null;
}

/** The audit row, then the bytes. `userId`: the reader, where the request has no cookie session to take it from. */
export async function sendReading(id: string, row: ShownReading, userId?: string): Promise<NextResponse> {
  await recordAudit({ action: "reading.pdf.view", entityType: "rtt_reading", entityId: id, userId, metadata: { subjectId: row.subjectId } });

  let stream;
  try {
    stream = await storage.stream(BUCKETS.pdfs, row.fileKey);
  } catch {
    return NextResponse.json({ error: "object_unavailable" }, { status: 502 });
  }
  return new NextResponse(stream.body, {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Length": String(stream.size),
      // An ASCII fallback, and the real title (Hindi, Bhoti) as filename* (RFC 5987); neither can carry a quote or a line break.
      "Content-Disposition": `inline; filename="reading.pdf"; filename*=UTF-8''${encodeURIComponent(row.title)}.pdf`,
      "Cache-Control": "private, max-age=60",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
