// A lesson's video to watch with a network (plan F11): a lesson she is shown (lib/rtt/lesson-view.ts, the website's), the
// playlist made by the website's signer, her place, and the captions of an approved record. Withdrawn rights refuse it.

import { NextResponse } from "next/server";
import { LEGACY_ROLES } from "@gml/shared/auth/roles";
import type { RttPlayResponse } from "@gml/shared/api-contracts/app/rtt-media";
import { apiRateLimit, appError, requireApiRole } from "@/lib/api-guards";
import { isUuid } from "@/lib/ids";
import { address, whole } from "../../../../playlist";
import { lessonVideo, refusal, videoRights, wordsOf } from "../../../../rtt-shown";
import { answered, snapshot } from "../../../../shown";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireApiRole(LEGACY_ROLES, request);
  if (gate.response) return gate.response;
  const { id: userId, role } = gate.session.user;
  const limited = await apiRateLimit("app-play", userId, 30, 60_000);
  if (limited) return limited;
  const { id } = await params;
  if (!isUuid(id)) return appError("not_found", 404);

  return answered("rtt play", async () => {
    const found = await snapshot(async (tx) => {
      const lesson = await lessonVideo(tx, { id: userId, role }, id);
      if (lesson instanceof Response) return lesson;
      const rights = await videoRights(tx, lesson.videoId);
      const no = refusal(rights, false);
      if (no) return no;
      return lesson.status === "ready" && lesson.key ? { ...lesson, key: lesson.key, rights } : appError("not_ready", 409);
    });
    if (found instanceof Response) return found;
    // Signed after the transaction: a wait for Storage holds no database connection.
    const playlist = await whole(found.videoId, found.key, found.duration);
    if (!playlist) return appError("not_ready", 409);
    const body: RttPlayResponse = { url: address(playlist.body), expiresAt: playlist.expiresAt.toISOString(), ...wordsOf(found.rights), seconds: found.seconds, duration: found.duration };
    return NextResponse.json(body, { headers: { "Cache-Control": "private, no-store" } });
  });
}
