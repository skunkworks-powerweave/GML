// A link to keep one lesson video on the phone (plan F11): the worker's 360p MP4 of a record that says it may be kept,
// for a lesson she is shown; the link works for an hour. With it, the words to watch it without a network.

import { NextResponse } from "next/server";
import { LEGACY_ROLES } from "@gml/shared/auth/roles";
import type { RttDownloadResponse } from "@gml/shared/api-contracts/app/rtt-media";
import { apiRateLimit, appError, requireApiRole } from "@/lib/api-guards";
import { isUuid } from "@/lib/ids";
import { BUCKETS, storage } from "@/lib/video/storage";
import { lessonVideo, refusal, videoRights, wordsOf } from "../../../../rtt-shown";
import { answered, offlineCopies, snapshot } from "../../../../shown";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireApiRole(LEGACY_ROLES, request);
  if (gate.response) return gate.response;
  const { id: userId, role } = gate.session.user;
  const limited = await apiRateLimit("app-download", userId, 30, 60_000);
  if (limited) return limited;
  const { id } = await params;
  if (!isUuid(id)) return appError("not_found", 404);

  return answered("rtt download", async () => {
    const found = await snapshot(async (tx) => {
      const lesson = await lessonVideo(tx, { id: userId, role }, id);
      if (lesson instanceof Response) return lesson;
      const rights = await videoRights(tx, lesson.videoId);
      const no = refusal(rights, true);
      if (no) return no;
      const [copy] = await offlineCopies(tx, [rights!.id]);
      return copy ? { copy, rights: rights! } : appError("not_ready", 409);
    });
    if (found instanceof Response) return found;
    const { copy, rights } = found;
    // Signed after the transaction: a wait for Storage holds no database connection.
    const link = await storage.sign(BUCKETS.videosOriginal, copy.key, 3600);
    if (!link) return appError("not_ready", 409); // no object under the row's key
    const body: RttDownloadResponse = { url: link.url, expiresAt: link.expiresAt.toISOString(), bytes: copy.bytes!, sha256: copy.sha256!, ...wordsOf(rights), revision: rights.updatedAt.toISOString() };
    return NextResponse.json(body, { headers: { "Cache-Control": "private, no-store" } });
  });
}
