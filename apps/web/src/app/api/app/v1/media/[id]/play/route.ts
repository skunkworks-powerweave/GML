// A video to watch with a network (plan F11), also one that may not be kept.
// The access rule of the download, and the answer of ../../../playlist.ts, which
// holds every playlist itself.

import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { videoSubmissions } from "@gml/db/schema";
import type { PlayResponse } from "@gml/shared/api-contracts/app/media";
import { apiRateLimit, appError, requireApiSession } from "@/lib/api-guards";
import { isUuid } from "@/lib/ids";
import { address, whole } from "../../../playlist";
import { answered, snapshot, videoOf } from "../../../shown";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireApiSession(request);
  if (gate.response) return gate.response;
  const userId = gate.session.user.id;
  const limited = await apiRateLimit("app-play", userId, 30, 60_000);
  if (limited) return limited;

  const { id } = await params;
  if (!isUuid(id)) return appError("not_found", 404);

  return answered("media play", async () => {
    const found = await snapshot(async (tx) => {
      const video = await videoOf(tx, userId, id, false);
      if (video instanceof Response) return video;
      const [row] = await tx
        .select({ status: videoSubmissions.status, key: videoSubmissions.hlsMasterKey, seconds: videoSubmissions.durationSec })
        .from(videoSubmissions)
        .where(eq(videoSubmissions.id, video));
      return row?.status === "ready" && row.key ? { video, key: row.key, seconds: row.seconds } : appError("not_ready", 409);
    });
    if (found instanceof Response) return found;
    // Signed after the transaction: a wait for Storage holds no database connection.
    const playlist = await whole(found.video, found.key, found.seconds);
    if (!playlist) return appError("not_ready", 409);
    const body: PlayResponse = { url: address(playlist.body), expiresAt: playlist.expiresAt.toISOString() };
    return NextResponse.json(body, { headers: { "Cache-Control": "private, no-store" } });
  });
}
