import { z } from "zod";
import { rttLessons } from "@gml/db/schema";
import type { AdminEntity } from "../types";
import { neverDeletedWithProgress } from "./rtt-progress-guard";

// RTT lessons — the steps inside a module.
//
// WHY THIS ENTITY EXISTS. rtt_lessons was in the schema and nothing in the
// application read or wrote it, while /rtt/subject/[id] told teachers to "click
// a module to expand its lessons". The subject page now lists each module's
// lessons (a native <details> disclosure, no client JavaScript), and this is
// the table they are authored in.
//
// `videoId` is left out: it "lands with spec 036" and carries no foreign key
// today, so a free-text box would store ids that point at nothing.
//
// Test: tests/behaviour/admin-entities.test.ts.
export const rttLessonsEntity: AdminEntity = {
  slug: "rtt-lessons",
  table: rttLessons,
  readRoles: ["programme_admin", "super_admin"],
  mutateRoles: ["programme_admin", "super_admin"],
  displayColumns: [
    { key: "rttModuleId" },
    { key: "sequence" },
    { key: "title" },
  ],
  formSchema: z.object({
    rttModuleId: z.string().uuid(),
    sequence: z.coerce.number().int().min(1).max(999),
    title: z.string().trim().min(2).max(240),
    // Shown to teachers as plain text (whitespace preserved), never as markup.
    bodyMd: z.string().max(20000).optional().nullable(),
  }),
  formFields: ["rttModuleId", "sequence", "title", "bodyMd"],
  // A module's lessons re-uploaded after a partial import (csv.ts): the same title at the same
  // position under the same parent is the same row. The title leads because it is
  // what tells the rows of one parent apart, so a file of thousands is not
  // compared against itself in one lump.
  duplicateKey: ["title", "rttModuleId", "sequence"],
  // A lesson any teacher has marked done is never deleted (rtt-progress-guard.ts).
  guardMutation: neverDeletedWithProgress("lesson"),
  describeRow: (r) => `rtt-lesson:${r.title ?? r.id}`,
};
