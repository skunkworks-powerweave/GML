// A reading's PDF (rtt_readings.file_key), streamed to someone who may see the reading's subject.
//
// Who may: the same predicate as every other RTT surface (lib/rtt/scope.ts rttScope). A teacher is
// shown the subjects of her own place and every subject she has started; staff, the whole programme;
// only an administrator, an inactive subject. So this is not programme-wide like /api/media/pdf/[id]
// (the resources library): a reading of a subject taught in another zone, or a retired one, is a 404
// here, the same answer as a reading that does not exist or has no PDF.
//
// The bytes are proxied, not redirected to a signed URL, for the reasons given in /api/media/pdf/[id]:
// nothing in the address bar or the history works without a session. The key is checked against the
// shape the upload route mints before it is read from the bucket, so a key written some other way
// cannot be used to read another object. Every read is audited before the bytes move (SM-9).
//
// Test: tests/behaviour/rtt-reading-pdf.test.ts.

import { NextResponse } from "next/server";
import { and, eq, isNotNull } from "drizzle-orm";
import { db } from "@gml/db";
import { rttReadings, rttSubjects } from "@gml/db/schema";
import { LEGACY_ROLES } from "@gml/shared/auth/roles";
import { requireApiRole } from "@/lib/api-guards";
import { recordAudit } from "@/lib/audit";
import { isUuid } from "@/lib/ids";
import { isReadingFileKey } from "@/lib/rtt/reading-file";
import { rttScope } from "@/lib/rtt/scope";
import { actorFrom } from "@/lib/visibility";
import { storage, BUCKETS } from "@/lib/video/storage";

export const dynamic = "force-dynamic";

const notFound = () => NextResponse.json({ error: "not_found" }, { status: 404 });

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const gate = await requireApiRole(LEGACY_ROLES);
  if (gate.response) return gate.response;
  const actor = actorFrom(gate.session);
  if (!actor || !isUuid(id)) return notFound();

  const scope = await rttScope(db, actor);
  const [row] = await db
    .select({ title: rttReadings.title, fileKey: rttReadings.fileKey, subjectId: rttReadings.rttSubjectId })
    .from(rttReadings)
    .innerJoin(rttSubjects, eq(rttSubjects.id, rttReadings.rttSubjectId))
    .where(and(eq(rttReadings.id, id), isNotNull(rttReadings.fileKey), scope.subjectWhere))
    .limit(1);
  if (!row || !isReadingFileKey(row.fileKey)) return notFound();

  await recordAudit({ action: "reading.pdf.view", entityType: "rtt_reading", entityId: id, metadata: { subjectId: row.subjectId } });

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
