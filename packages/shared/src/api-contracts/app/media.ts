// GET /api/app/v1/media/{id}/download: a link to keep one video on the phone.
//
// Refusals, checked in this order:
//   404 not_found            not in an activity she may read
//   403 not_approved         its rights are not approved (yet)
//   403 withdrawn            its rights have ended: remove the copy
//   403 offline_not_allowed  online only: remove the copy
//   409 not_ready            allowed, but there is no file to download yet

import { z } from "zod";
import { iso, sha256 } from "./common";

export const downloadResponse = z
  .object({
    /** Works for a short time. When it has ended, ask again and go on from where the download stopped. */
    url: z.string().url(),
    expiresAt: iso,
    bytes: z.number().int().positive(),
    /** Must match before the copy counts as downloaded. */
    sha256,
  })
  .strict();
export type DownloadResponse = z.infer<typeof downloadResponse>;

// GET /api/app/v1/media/{id}/play: a video to watch with a network, also one that
// may not be kept. The refusals above without offline_not_allowed; 409 not_ready
// when there is nothing to play yet.
export const playResponse = z
  .object({
    /** The whole playlist, renditions included: the player asks GML nothing more, so it needs no token. */
    url: z.string().startsWith("data:application/vnd.apple.mpegurl;base64,"),
    /** Until then the addresses in it work. */
    expiresAt: iso,
  })
  .strict();
export type PlayResponse = z.infer<typeof playResponse>;
