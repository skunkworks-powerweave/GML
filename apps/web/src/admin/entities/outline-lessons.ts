import { z } from "zod";
import { sql } from "drizzle-orm";
import { courseOutlines, outlineLessons, sharedOutline } from "@gml/db/schema";
import type { AdminEntity } from "../types";

/**
 * Lessons anyone but their plan's author may read: those of a shared outline
 * (sharedOutline). A subquery, not a join, so it can narrow any read of this
 * table, and not the db client, which this client-bundled file cannot import.
 */
export const sharedLessons = sql`${outlineLessons.outlineId} IN (SELECT ${courseOutlines.id} FROM ${courseOutlines} WHERE ${sharedOutline})`;

export const outlineLessonsEntity: AdminEntity = {
  slug: "outline-lessons",
  table: outlineLessons,
  // The lessons of a teacher's unsent plan are hers alone, as the plan is (spec 172 AP-M).
  rowScope: sharedLessons,
  readRoles: ["teacher", "observer", "mentor", "programme_admin", "super_admin"],
  mutateRoles: ["programme_admin", "super_admin"],
  displayColumns: [
    { key: "outlineId" },
    { key: "sequence" },
    { key: "title" },
    { key: "week" },
  ],
  formSchema: z.object({
    outlineId: z.string().uuid(),
    sequence: z.coerce.number().int().min(1),
    title: z.string().min(2).max(240),
    week: z.coerce.number().int().min(1).optional().nullable(),
    // Migration 0043: the lesson plan itself.
    objectives: z.string().max(8000).optional().nullable(),
    activities: z.string().max(8000).optional().nullable(),
    materials: z.string().max(8000).optional().nullable(),
  }),
  formFields: ["outlineId", "sequence", "title", "week", "objectives", "activities", "materials"],
  describeRow: (r) => `outline-lesson:${r.outlineId}/#${r.sequence}`,
};
