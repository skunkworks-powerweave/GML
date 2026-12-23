// A link to keep one video on the phone (spec 174, F3). The refusals and their
// order are in packages/shared/src/api-contracts/app/media.ts.
//
// The file is the 360p MP4 the worker makes (apps/worker/src/transcode.ts); the
// link works for an hour.

import { NextResponse } from "next/server";
import { and, eq, inArray } from "drizzle-orm";
import { learningMedia, workbookVersionMedia } from "@gml/db/schema";
import type { DownloadResponse } from "@gml/shared/api-contracts/app/media";
import { apiRateLimit, appError, requireApiSession } from "@/lib/api-guards";
import { workbookVideoAccess } from "@/lib/authz";
import { isUuid } from "@/lib/ids";
import { BUCKETS, storage } from "@/lib/video/storage";
import { answered, offlineCopies, shownWork, snapshot } from "../../../shown";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireApiSession(request);
  if (gate.response) return gate.response;
  const userId = gate.session.user.id;
  const limited = await apiRateLimit("app-download", userId, 30, 60_000);
  if (limited) return limited;

  const { id } = await params;
  if (!isUuid(id)) return appError("not_found", 404);

  return answered("media download", async () => {
    const found = await snapshot(async (tx) => {
      const versions = (await shownWork(tx, userId)).filter((s) => s.mode !== "own").map((s) => s.work.versionId);
      const [media] = versions.length
        ? await tx
            .select({ rights: learningMedia.rightsStatus, offlineAllowed: learningMedia.offlineAllowed, videoId: learningMedia.videoSubmissionId })
            .from(learningMedia)
            .innerJoin(workbookVersionMedia, eq(workbookVersionMedia.mediaId, learningMedia.id))
            .where(and(eq(learningMedia.id, id), eq(learningMedia.kind, "video"), inArray(workbookVersionMedia.versionId, versions)))
            .limit(1)
        : [];
      if (!media?.videoId) return appError("not_found", 404);
      if (media.rights !== "approved") return appError(media.rights === "withdrawn" ? "withdrawn" : "not_approved", 403);
      if (!media.offlineAllowed) return appError("offline_not_allowed", 403);
      // The rule that plays it on the website has the last word: a video no longer fit to be material is nobody's.
      if (!(await workbookVideoAccess(tx, userId, media.videoId))) return appError("not_found", 404);
      const [copy] = await offlineCopies(tx, [id]);
      return copy ?? appError("not_ready", 409);
    });
    if (found instanceof Response) return found;
    // Signed after the transaction: a wait for Storage holds no database connection.
    const link = await storage.sign(BUCKETS.videosOriginal, found.key, 3600);
    if (!link) return appError("not_ready", 409); // no object under the row's key
    const body: DownloadResponse = { url: link.url, expiresAt: link.expiresAt.toISOString(), bytes: found.bytes!, sha256: found.sha256! };
    return NextResponse.json(body, { headers: { "Cache-Control": "private, no-store" } });
  });
}
