// GET /api/app/v1/versions/{id}?enrolment={id}: one activity as she is shown it.
//
// `hash` is the ETag, and the same value as in bootstrap. It stands for the whole
// answer, not only for the published text: rights that end, new captions or an
// enrolment that ends give a new hash, and the phone fetches the activity again.

import { z } from "zod";
import { parseActivity, type Activity } from "../../workbook";
import { day, sha256, text } from "./common";

const byLanguage = <T extends z.ZodTypeAny>(value: T) => z.object({ en: value.optional(), hi: value.optional(), bo: value.optional() }).strict();
const cue = z.object({ start: z.number(), end: z.number(), text: z.string() }).strict();
const head = { id: z.string().uuid(), kind: z.string(), title: z.string(), attribution: z.string().nullable() };

const media = z.discriminatedUnion("available", [
  z
    .object({
      ...head,
      available: z.literal(true),
      licence: z.string().nullable(),
      offlineAllowed: z.boolean(),
      captions: byLanguage(z.array(cue)).nullable(),
      chapters: z.array(z.object({ start: z.number(), title: text }).strict()).nullable(),
      transcript: byLanguage(z.string()).nullable(),
    })
    .strict(),
  /** Not shown any more; the page still says what was there. */
  z.object({ ...head, available: z.literal(false), withdrawnOn: day.nullable() }).strict(),
]);

export const versionResponse = z
  .object({
    id: z.string().uuid(),
    hash: sha256,
    /** The definition of the workbook contract (schema 1); without the content when only her own work is left to her. */
    definition: z.custom<Activity>((v) => parseActivity(v).ok, "not_an_activity"),
    media: z.array(media),
  })
  .strict();
export type VersionResponse = z.infer<typeof versionResponse>;
