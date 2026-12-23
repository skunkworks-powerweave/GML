// RTT's material on the phone (plan F6, F11; the website's reading viewer and lesson player):
//   GET /api/app/v1/rtt/media                            what she may keep, in the subjects she is shown
//   GET /api/app/v1/rtt/readings/{id}/file               a reading's PDF, to read now
//   GET /api/app/v1/rtt/readings/{id}/file?keep=1        the same, to keep
//   GET /api/app/v1/rtt/lessons/{id}/play                a lesson's video with a network
//   GET /api/app/v1/rtt/lessons/{id}/download            a link to keep it
//
// Who is shown what is decided as for /rtt: a subject, reading or lesson that is not hers answers as one that does
// not exist. Only the rights record (learning_media) says "may be kept". Refusals, checked in this order:
//   403 forbidden            this login has no RTT
//   404 not_found            not there for her
//   403 not_approved         to keep: no rights record, or not approved yet
//   403 withdrawn            the rights have ended: not to keep, and not to read or watch now either
//   403 offline_not_allowed  to keep: online only
//   409 not_ready            nothing to play or to fetch yet

import { z } from "zod";
import { iso, sha256 } from "./common";
import { downloadResponse, playResponse } from "./media";

const id = z.string().uuid();
const seconds = z.number().int().nonnegative();
const byLanguage = <T extends z.ZodTypeAny>(value: T) => z.object({ en: value.optional(), hi: value.optional(), bo: value.optional() }).strict();
const words = {
  captions: byLanguage(z.array(z.object({ start: z.number(), end: z.number(), text: z.string() }).strict())).nullable(),
  transcript: byLanguage(z.string()).nullable(),
};

export const rttMediaResponse = z
  .object({
    /** One row for each reading or lesson; the same file in two places has one `id`. */
    items: z.array(
      z
        .object({
          /** The rights record. */
          id,
          kind: z.enum(["video", "file"]),
          offlineAllowed: z.literal(true),
          /** null: the phone's copy of the video is not made yet. */
          download: z.object({ bytes: z.number().int().positive(), sha256 }).strict().nullable(),
          item: z.enum(["reading", "lesson"]),
          itemId: id,
          title: z.string(),
          subjectId: id,
          subjectName: z.string(),
          /** Of a video: where she is, and how long it is. */
          seconds: seconds.nullable(),
          duration: seconds.nullable(),
          /** When the record last changed: its captions may have. */
          revision: iso,
        })
        .strict(),
    ),
  })
  .strict();
export type RttMediaResponse = z.infer<typeof rttMediaResponse>;
export type RttMedia = RttMediaResponse["items"][number];

export const rttPlayResponse = playResponse.extend({ ...words, seconds: seconds.nullable(), duration: seconds.nullable() });
export type RttPlayResponse = z.infer<typeof rttPlayResponse>;

export const rttDownloadResponse = downloadResponse.extend({ ...words, revision: iso });
export type RttDownloadResponse = z.infer<typeof rttDownloadResponse>;
