// A video's playlist as the app's player is given it (plan F11): the website's signer (lib/video/storage.ts), and every
// rendition written into the answer. The website's player asks for each with its cookie; the app's player cannot be given
// her token, which it would send to Storage with every piece.

import "server-only";
import { buildSignedPlaylist, hlsMasterPlaylistKey, hlsPrefix } from "@/lib/video/storage";

/** A rendition's playlist name as the transcoder writes it (apps/worker/src/encode.ts). */
const VARIANT_NAME = /^v\d{1,2}\.m3u8$/;

export const address = (playlist: string) => `data:application/vnd.apple.mpegurl;base64,${Buffer.from(playlist).toString("base64")}`;

/** The playlist with each rendition written into it; null when something of it is not in Storage. */
export async function whole(id: string, key: string, seconds: number | null) {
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
