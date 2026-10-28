import { z } from "zod";
import { courseOutlines, RECORD_APPROVAL_STATES, sharedOutline } from "@gml/db/schema";
import type { AdminDb, AdminEntity, AdminMessage } from "../types";

/**
 * The grid and its CSV write the programme's outlines only (spec 172, security
 * review gate 9, rowscope#2). A teacher's lesson plan is written on her own
 * Teaching pages and moved by the approvals queue; her unsent drafts are not
 * in this table's rows at all (rowScope). An owner set here collided with her
 * hidden draft's (owner, subject, grade, term) key, and the duplicate message
 * named those columns: a yes-or-no answer to "has she an unsent plan for this
 * subject, grade and term?", for every combination an administrator tried.
 *
 * So any write that would name a teacher -- a new outline with an owner, an
 * owner added to a programme outline, or any change to a plan she has sent,
 * its owner removed included -- is refused in one sentence, judged from the
 * submitted and the stored row alone, before the database is asked: the same
 * answer whether or not a hidden draft holds that subject, grade and term.
 * Her sent plan written back exactly as stored changes nothing and is let
 * through, so a whole export imports again without one refused line per
 * teacher plan (SX-SCOPE review); it is a visible row, and its own key, so
 * nothing hidden can collide with it. Deleting her sent plan is unchanged.
 * Test: tests/behaviour/admin-draft-plans-grid.test.ts.
 */
async function programmeOutlinesOnly(
  _db: AdminDb,
  row: Record<string, unknown>,
  before?: Record<string, unknown>,
): Promise<Record<string, AdminMessage> | null> {
  const named = (v: unknown) => v !== null && v !== undefined && v !== "";
  const refused = { ownerTeacherId: { key: "validation.outlineProgrammeOnly" } };
  if (before && named(before.ownerTeacherId)) {
    return FORM_FIELDS.some((k) => comparable(k, row[k]) !== comparable(k, before[k])) ? refused : null;
  }
  return named(row.ownerTeacherId) ? refused : null;
}

/** The fields the grid's form and the CSV write. */
const FORM_FIELDS: string[] = ["subjectId", "grade", "term", "name", "weeks", "sessionsCount", "ownerTeacherId", "status", "learningOutcomes"];

/** A field's value as the write and the stored row both give it: empty as null, a list as JSON, an id in lower case. */
function comparable(field: string, v: unknown): unknown {
  if (v === undefined || v === null || v === "") return null;
  if (typeof v === "object") return JSON.stringify(v);
  if (typeof v === "string" && field.endsWith("Id")) return v.toLowerCase();
  return v;
}

export const courseOutlinesEntity: AdminEntity = {
  slug: "course-outlines",
  table: courseOutlines,
  // A teacher's unsent plan is hers alone, administrators included (spec 172 AP-M).
  rowScope: sharedOutline,
  readRoles: ["teacher", "observer", "mentor", "programme_admin", "super_admin"],
  mutateRoles: ["programme_admin", "super_admin"],
  displayColumns: [
    { key: "name" },
    { key: "subjectId" },
    { key: "grade" },
    { key: "term" },
    { key: "weeks" },
    { key: "status" },
    // Migration 0043: whose plan it is (empty = the programme's outline), and
    // its approval state -- shown, and moved only by the approvals queue.
    { key: "ownerTeacherId" },
    { key: "approvalStatus", choices: RECORD_APPROVAL_STATES },
  ],
  formSchema: z.object({
    subjectId: z.string().uuid(),
    grade: z.coerce.number().int().min(1).max(12),
    term: z.coerce.number().int().min(1).max(6),
    name: z.string().min(2).max(200),
    weeks: z.coerce.number().int().min(1).optional().nullable(),
    sessionsCount: z.coerce.number().int().min(0).default(0),
    // A form and CSV field so that an owner typed in is refused in words
    // (programmeOutlinesOnly), not dropped: dropped, a CSV line meant as a
    // teacher's plan would be added as the programme's outline instead.
    ownerTeacherId: z.string().uuid().optional().nullable(),
    status: z.enum(["planned", "in_progress", "complete", "archived"]).default("planned"),
    learningOutcomes: z.array(z.string()).default([]),
  }),
  formFields: FORM_FIELDS,
  validate: programmeOutlinesOnly,
  describeRow: (r) => `outline:${r.name ?? r.id}`,
};
