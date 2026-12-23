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
