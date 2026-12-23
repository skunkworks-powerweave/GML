// A video to watch with a network (plan F11), also one that may not be kept.
// The website's signer (lib/video/storage.ts) and the access rule of the
// download. The website's player asks for each rendition with its cookie; the
// app's player cannot be given her token, which it would send to Storage with
// every piece, so the answer holds every playlist itself.

import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { videoSubmissions } from "@gml/db/schema";
import type { PlayResponse } from "@gml/shared/api-contracts/app/media";
import { apiRateLimit, appError, requireApiSession } from "@/lib/api-guards";
import { isUuid } from "@/lib/ids";
import { buildSignedPlaylist, hlsMasterPlaylistKey, hlsPrefix } from "@/lib/video/storage";
import { answered, snapshot, videoOf } from "../../../shown";

export const dynamic = "force-dynamic";

/** A rendition's playlist name as the transcoder writes it (apps/worker/src/encode.ts). */
const VARIANT_NAME = /^v\d{1,2}\.m3u8$/;

const address = (playlist: string) => `data:application/vnd.apple.mpegurl;base64,${Buffer.from(playlist).toString("base64")}`;

/** The playlist with each rendition written into it; null when something of it is not in Storage. */
async function whole(id: string, key: string, seconds: number | null) {
  const names: string[] = [];
  const master = await buildSignedPlaylist(id, key, seconds, { variantUrl: (name) => (names.push(name), name) });
  // A video transcoded before the renditions has one playlist and no names in it.
  if (!master || !names.length) return master;
  if (key !== hlsMasterPlaylistKey(id) || !names.every((name) => VARIANT_NAME.test(name))) return null;
  const renditions = new Map<string, string>();
  for (const name of names) {
    const one = await buildSignedPlaylist(id, `${hlsPrefix(id)}/${name}`, seconds);
    if (!one) return null;
    renditions.set(name, address(one.body));
  }
  return { ...master, body: master.body.split("\n").map((line) => renditions.get(line.trim()) ?? line).join("\n") };
}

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
