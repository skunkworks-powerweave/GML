import { z } from "zod";
import { POSTING_SOURCES, teacherPostings } from "@gml/db/schema";
import type { AdminDb, AdminEntity, AdminMessage } from "../types";

// A teacher's postings over time (migration 0046; spec 172 RT-05, ADR-10): the
// school each stint was at, with years only. A COMPLIANCE RECORD: every grid
// and CSV write is audited inside its own transaction (auditInTransaction).
//
// The grid and the CSV write CLOSED postings only (an end year). The open
// posting -- end year blank -- is the teacher's current school and must equal
// teachers.school_id, so it is made, moved and closed on
// /admin/teachers/[id]/postings (transfer, correction), never here: a blank end
// year is refused on a new row, the open posting's school and end year cannot be
// edited, and it cannot be deleted. The database holds the rest, in words in
// admin/db-errors.ts: postings of one teacher may not overlap
// (teacher_postings_no_overlap -- a CSV that overlaps itself is reported
// against its line), one open posting per teacher, and the years check.
//
// Years are numbers here (1950-2100, the database's range); the postings page
// offers them as a select. Test: tests/behaviour/admin-teacher-postings.test.ts.

const year = z.coerce.number().int().min(1950).max(2100);

/** Refuses what would break "the open posting is the current school". */
async function openPostingRules(
  _db: AdminDb,
  row: Record<string, unknown>,
  before?: Record<string, unknown>,
): Promise<Record<string, AdminMessage> | null> {
  const problems: Record<string, AdminMessage> = {};
  const blankEnd = row.endYear == null;
  if (blankEnd && (!before || before.endYear != null)) {
    // A new open posting, or a closed one re-opened.
    problems.endYear = { key: "validation.postingOpenOnPage" };
  } else if (before && before.endYear == null) {
    // The open posting: its start year and notes can be fixed here; who, where and ending it cannot.
    if (!blankEnd) problems.endYear = { key: "validation.postingCurrentOnPage" };
    if (row.schoolId !== before.schoolId) problems.schoolId = { key: "validation.postingCurrentOnPage" };
    if (row.teacherId !== before.teacherId) problems.teacherId = { key: "validation.postingCurrentOnPage" };
  }
  return Object.keys(problems).length ? problems : null;
}

function noDeletingTheOpenPosting(
  op: "update" | "delete",
  before: Record<string, unknown>,
): AdminMessage | null {
  return op === "delete" && before.endYear == null ? { key: "guard.postingOpen" } : null;
}

export const teacherPostingsEntity: AdminEntity = {
  slug: "teacher-postings",
  // The prefix of its bulk_import / bulk_export audit actions (docs/audit-actions.md).
  auditName: "teacher_postings",
  table: teacherPostings,
  readRoles: ["programme_admin", "super_admin"],
  mutateRoles: ["programme_admin", "super_admin"],
  auditInTransaction: true,
  displayColumns: [
    { key: "teacherId" },
    { key: "schoolId" },
    { key: "startYear" },
    { key: "endYear" },
    { key: "source", choices: POSTING_SOURCES },
    { key: "notes" },
  ],
  formSchema: z
    .object({
      teacherId: z.string().uuid(),
      schoolId: z.string().uuid(),
      // Blank start: "years to be confirmed" (the backfilled postings).
      startYear: year.optional().nullable(),
      // Blank end: the current posting, which this table cannot make (openPostingRules).
      endYear: year.optional().nullable(),
      notes: z.string().trim().max(240).optional().nullable(),
    })
    // Also a CHECK in the database (teacher_postings_years_check); here so the form says which field.
    .refine((v) => v.startYear == null || v.endYear == null || v.endYear >= v.startYear, {
      message: "validation.postingEndsBeforeStart",
      path: ["endYear"],
    }),
  formFields: ["teacherId", "schoolId", "startYear", "endYear", "notes"],
  // Who recorded a posting is the server's, not typed; 'source' keeps the column default ('admin').
  writeStamp: ({ userId, op }) => (op === "create" ? { createdByUserId: userId } : { updatedAt: new Date() }),
  validate: openPostingRules,
  guardMutation: noDeletingTheOpenPosting,
  describeRow: (r) => `posting:${r.teacherId}/${r.startYear ?? "?"}-${r.endYear ?? "now"}`,
};
