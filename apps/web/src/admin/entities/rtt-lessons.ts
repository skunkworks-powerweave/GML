import { eq } from "drizzle-orm";
import { z } from "zod";
import { rttLessons, videoSubmissions } from "@gml/db/schema";
import type { AdminDb, AdminEntity, AdminMessage } from "../types";
import { neverDeletedWithProgress } from "./rtt-progress-guard";

// RTT lessons — the steps inside a module.
//
// WHY THIS ENTITY EXISTS. rtt_lessons was in the schema and nothing in the
// application read or wrote it, while /rtt/subject/[id] told teachers to "click
// a module to expand its lessons". The subject page now lists each module's
// lessons (a native <details> disclosure, no client JavaScript), and this is
// the table they are authored in.
//
// `videoId` is the lesson's video: the id of a `generic` video an administrator uploaded through the
// existing pipeline (/uploads, context "general"). It has no foreign key, so `validate` checks that it
// names a generic video -- never a mentorship recording, an observation clip or a teach-back, which
// every teacher would otherwise be shown. Teachers play it on the lesson page and nowhere else
// (lib/rtt/lesson-video.ts); the playlist route re-checks every request.
//
// Test: tests/behaviour/admin-entities.test.ts.
async function lessonVideoRule(
  db: AdminDb,
  row: Record<string, unknown>,
  before?: Record<string, unknown>,
): Promise<Record<string, AdminMessage> | null> {
  const id = typeof row.videoId === "string" ? row.videoId : null;
  // Judge only a video being attached or changed: one stored long ago must not block an unrelated edit.
  if (!id || id === (before?.videoId ?? null)) return null;
  const [video] = await db.select({ contextType: videoSubmissions.contextType }).from(videoSubmissions).where(eq(videoSubmissions.id, id)).limit(1);
  return video?.contextType === "generic" ? null : { videoId: { key: "validation.lessonVideo" } };
}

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
    videoId: z.string().uuid().optional().nullable(),
  }),
  formFields: ["rttModuleId", "sequence", "title", "bodyMd", "videoId"],
  validate: lessonVideoRule,
  // A module's lessons re-uploaded after a partial import (csv.ts): the same title at the same
  // position under the same parent is the same row. The title leads because it is
  // what tells the rows of one parent apart, so a file of thousands is not
  // compared against itself in one lump.
  duplicateKey: ["title", "rttModuleId", "sequence"],
  // A lesson any teacher has marked done is never deleted (rtt-progress-guard.ts).
  guardMutation: neverDeletedWithProgress("lesson"),
  describeRow: (r) => `rtt-lesson:${r.title ?? r.id}`,
};
