import { z } from "zod";
import { count, eq } from "drizzle-orm";
import { ASSIGNMENT_KINDS, assignmentSubmissions, assignments, cohorts, phases, programmes, workbookReleases } from "@gml/db/schema";
import type { AdminDb, AdminEntity, AdminMessage } from "../types";
import { touches } from "../rules";
import { cohortHeldByOnRule } from "./completion-rule-items";

// A task set for a programme, or one of its cohorts (spec 172, AS-10/AS-11):
// an assignment, a reflection, evidence of practice, a capstone. Participants
// attempt it on /programmes/assignments; one that needs review goes to the
// approvals queue. Required-for-completion tasks feed the completion
// indicators (AR-01). The cohort and phase must be the programme's own -- the
// composite foreign keys hold that, and this says it in words first. Once a task
// has an attempt its review rule, cohort and programme are fixed (_post/022,
// DB-9; db-errors.ts says it): close the task and set a new one. While an ON
// completion rule lists it, its cohort is fixed too (completion-rule-items.ts).
// A workbook task (spec 174) is read-only here and in the CSV import: the
// workbook changes it together with its release.
// Test: tests/behaviour/admin-assignments.test.ts, workbook-old-routes.test.ts.

async function assignmentRules(
  db: AdminDb,
  row: Record<string, unknown>,
  before?: Record<string, unknown>,
): Promise<Record<string, AdminMessage> | null> {
  const programmeId = typeof row.programmeId === "string" ? row.programmeId : null;
  if (!programmeId) return null;
  const problems: Record<string, AdminMessage> = {};
  if (typeof row.cohortId === "string" && touches(["programmeId", "cohortId"], row, before)) {
    const [cohort] = await db
      .select({ programmeId: cohorts.programmeId, programme: programmes.code })
      .from(cohorts)
      .innerJoin(programmes, eq(programmes.id, cohorts.programmeId))
      .where(eq(cohorts.id, row.cohortId))
      .limit(1);
    if (cohort && cohort.programmeId !== programmeId) {
      problems.cohortId = { key: "validation.cohortOfOtherProgramme", values: { cohortProgramme: cohort.programme } };
    }
  }
  if (typeof row.phaseId === "string" && touches(["programmeId", "phaseId"], row, before)) {
    const [phase] = await db.select({ programmeId: phases.programmeId }).from(phases).where(eq(phases.id, row.phaseId)).limit(1);
    if (phase && phase.programmeId !== programmeId) problems.phaseId = { key: "validation.assignmentPhaseOfOtherProgramme" };
  }
  return Object.keys(problems).length ? problems : null;
}

/** A workbook task is one a release owns (_post/030): only the workbook writes it and its attempts. */
export async function isWorkbookTask(db: Pick<AdminDb, "select">, assignmentId: string): Promise<boolean> {
  const [release] = await db.select({ id: workbookReleases.id }).from(workbookReleases).where(eq(workbookReleases.assignmentId, assignmentId)).limit(1);
  return !!release;
}

/**
 * A task someone has attempted keeps its record: close it (active off) instead. One an ON
 * completion rule lists keeps its cohort, judged here in the write's transaction, so a CSV line
 * meets a rule turned on since the file was read.
 */
async function heldTask(
  op: "update" | "delete",
  before: Record<string, unknown>,
  next: Record<string, unknown> | undefined,
  db: AdminDb,
): Promise<AdminMessage | null> {
  if (await isWorkbookTask(db, String(before.id))) return { key: "dbError.workbookTask" };
  if (op !== "delete") return cohortHeldByOnRule(db, "assignmentId", before, next!);
  const [found] = await db.select({ n: count() }).from(assignmentSubmissions).where(eq(assignmentSubmissions.assignmentId, String(before.id)));
  return found && found.n > 0 ? { key: "guard.assignmentHasAttempts", values: { count: found.n } } : null;
}

export const assignmentsEntity: AdminEntity = {
  slug: "assignments",
  table: assignments,
  readRoles: ["programme_admin", "super_admin"],
  mutateRoles: ["programme_admin", "super_admin"],
  displayColumns: [
    { key: "programmeId" },
    { key: "cohortId" },
    { key: "kind" },
    { key: "title" },
    { key: "dueOn" },
    { key: "requiresReview" },
    { key: "requiredForCompletion" },
    { key: "active" },
  ],
  formSchema: z.object({
    programmeId: z.string().uuid(),
    cohortId: z.string().uuid().optional().nullable(),
    phaseId: z.string().uuid().optional().nullable(),
    kind: z.enum(ASSIGNMENT_KINDS).default("assignment"),
    title: z.string().trim().min(1).max(200),
    instructions: z.string().trim().max(20_000).optional().nullable(),
    // DATE columns: ISO only (admin/dates.ts).
    dueOn: z.string().trim().date("validation.isoDate").optional().nullable(),
    requiresReview: z.boolean().default(true),
    requiredForCompletion: z.boolean().default(false),
    active: z.boolean().default(true),
  }),
  formFields: ["programmeId", "cohortId", "phaseId", "kind", "title", "instructions", "dueOn", "requiresReview", "requiredForCompletion", "active"],
  writeStamp: ({ userId, op }) => (op === "create" ? { createdByUserId: userId } : { updatedAt: new Date() }),
  validate: assignmentRules,
  guardMutation: heldTask,
  describeRow: (r) => `assignment:${r.title ?? r.id}`,
};
