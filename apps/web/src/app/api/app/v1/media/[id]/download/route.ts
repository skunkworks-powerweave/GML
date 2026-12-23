// A link to keep one video on the phone (spec 174, F3). The refusals and their
// order are in packages/shared/src/api-contracts/app/media.ts.
//
// The file is the 360p MP4 the worker makes (apps/worker/src/transcode.ts); the
// link works for an hour.

import { NextResponse } from "next/server";
import type { DownloadResponse } from "@gml/shared/api-contracts/app/media";
import { apiRateLimit, appError, requireApiSession } from "@/lib/api-guards";
import { isUuid } from "@/lib/ids";
import { BUCKETS, storage } from "@/lib/video/storage";
import { answered, offlineCopies, snapshot, videoOf } from "../../../shown";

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
      const video = await videoOf(tx, userId, id, true);
      if (video instanceof Response) return video;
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
