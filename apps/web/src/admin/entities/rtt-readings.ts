import { z } from "zod";
import { rttReadings } from "@gml/db/schema";
import type { AdminEntity } from "../types";
import { READING_FILE_KEY } from "../../lib/rtt/reading-file";
import { neverDeletedWithProgress } from "./rtt-progress-guard";

// RTT required readings — the reading list on an RTT subject page.
//
// WHY THIS ENTITY EXISTS. /rtt/subject/[id] reads rtt_readings on every render
// and nothing wrote it, so "Required readings (0) -- No readings linked." was
// permanent. Same gap, same fix, as entities/rtt-sessions.ts.
//
// A READING IS A PDF OR A LINK. `fileKey` is the Storage key of a PDF uploaded
// from the form (fields.fileKey.upload, the same picker and route as
// resources: /api/admin/data/rtt-readings/upload, which checks it is a PDF and
// stores it in the `pdfs` bucket). It is served only to someone who may see the
// reading's subject, by /api/media/reading/[id] (rttScope), and shown in the
// watermarked viewer at /rtt/subject/[id]/reading/[readingId]. The key must be
// one this upload route minted, so a form cannot point a reading at any other
// object in the bucket. A reading may also be an external link; one of the two
// is required, and when both are given the PDF is what a teacher opens.
//
// Test: tests/behaviour/admin-entities.test.ts.
export const rttReadingsEntity: AdminEntity = {
  slug: "rtt-readings",
  table: rttReadings,
  readRoles: ["programme_admin", "super_admin"],
  mutateRoles: ["programme_admin", "super_admin"],
  displayColumns: [
    { key: "rttSubjectId" },
    { key: "sequence" },
    { key: "title" },
    { key: "fileKey" },
    { key: "externalUrl" },
  ],
  formSchema: z
    .object({
      rttSubjectId: z.string().uuid(),
      sequence: z.coerce.number().int().min(0).max(999),
      title: z.string().trim().min(2).max(240),
      // Only a key the upload route minted for this entity (storePdf: `<slug>/<uuid>.pdf`).
      fileKey: z
        .string()
        .trim()
        .regex(READING_FILE_KEY, "validation.readingFileKey")
        .optional()
        .nullable(),
      // http(s) only. The value becomes an <a href> on a page every teacher
      // opens, and zod's .url() on its own accepts `javascript:`.
      externalUrl: z
        .string()
        .trim()
        .max(2000)
        .url()
        .regex(/^https?:\/\//i, "validation.httpLink")
        .optional()
        .nullable(),
    })
    .refine((v) => Boolean(v.fileKey) || Boolean(v.externalUrl), {
      message: "validation.resourceSource",
      path: ["fileKey"],
    }),
  formFields: ["rttSubjectId", "sequence", "title", "fileKey", "externalUrl"],
  fields: {
    fileKey: { upload: "pdf" },
  },
  // A training subject's reading list re-uploaded after a partial import (csv.ts): the same title at the same
  // position under the same parent is the same row. The title leads because it is
  // what tells the rows of one parent apart, so a file of thousands is not
  // compared against itself in one lump.
  duplicateKey: ["title", "rttSubjectId", "sequence"],
  // A reading any teacher has marked done is never deleted (rtt-progress-guard.ts).
  guardMutation: neverDeletedWithProgress("reading"),
  describeRow: (r) => `rtt-reading:${r.title ?? r.id}`,
};
