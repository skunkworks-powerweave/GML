import { z } from "zod";
import { eq } from "drizzle-orm";
import { ENROLMENT_PHASE_STATUSES, enrolmentPhases, phases, programmeEnrolments, programmes } from "@gml/db/schema";
import { isBlank } from "../../lib/learner-placement";
import type { AdminDb, AdminEntity, AdminMessage, RowLookups } from "../types";
import { touches } from "../rules";

// One enrolment's standing in one phase (migration 0045): in progress,
// completed (on a date), incomplete or exempt. Like the enrolment it hangs
// off, a COMPLIANCE RECORD: written inside an audited transaction
// (auditInTransaction), and who recorded it is the server's to set (writeStamp).
//
// The phase must be one of the enrolment's own programme
// (enrolment_phases_phase_fk). The programme is the enrolment's, so a blank
// one is filled from it (fillIn); a different one is refused in words.
// Test: tests/behaviour/admin-programme-enrolments.test.ts.

type Programme = { programmeId: string; code: string };

/** An enrolment's programme, read once per import (`memo`). */
async function enrolmentProgramme(db: AdminDb, id: string, memo?: RowLookups): Promise<Programme | null> {
  const key = `enrolment-programme:${id.toLowerCase()}`;
  if (memo?.has(key)) return memo.get(key) as Programme | null;
  const [found] = await db
    .select({ programmeId: programmeEnrolments.programmeId, code: programmes.code })
    .from(programmeEnrolments)
    .innerJoin(programmes, eq(programmes.id, programmeEnrolments.programmeId))
    .where(eq(programmeEnrolments.id, id))
    .limit(1);
  memo?.set(key, found ?? null);
  return found ?? null;
}

/** A phase's programme, read once per import. */
async function phaseProgramme(db: AdminDb, id: string, memo?: RowLookups): Promise<string | null> {
  const key = `phase-programme:${id.toLowerCase()}`;
  if (memo?.has(key)) return memo.get(key) as string | null;
  const [found] = await db.select({ programmeId: phases.programmeId }).from(phases).where(eq(phases.id, id)).limit(1);
  memo?.set(key, found?.programmeId ?? null);
  return found?.programmeId ?? null;
}

async function programmeFromEnrolment(
  db: AdminDb,
  row: Record<string, unknown>,
  memo?: RowLookups,
): Promise<Record<string, unknown>> {
  if (!isBlank(row.programmeId) || typeof row.enrolmentId !== "string") return {};
  const enrolment = await enrolmentProgramme(db, row.enrolmentId, memo);
  return enrolment ? { programmeId: enrolment.programmeId } : {};
}

async function phaseOfEnrolmentProgramme(
  db: AdminDb,
  row: Record<string, unknown>,
  before?: Record<string, unknown>,
  memo?: RowLookups,
): Promise<Record<string, AdminMessage> | null> {
  const { enrolmentId, programmeId, phaseId } = row;
  if (typeof enrolmentId !== "string" || !touches(["enrolmentId", "programmeId", "phaseId"], row, before)) return null;
  const enrolment = await enrolmentProgramme(db, enrolmentId, memo);
  // The foreign key would report it, but only as "enrolmentId, programmeId"; a blank programme has nothing to fail on.
  if (!enrolment) return { enrolmentId: { key: "dbError.missingRef" } };
  const problems: Record<string, AdminMessage> = {};
  if (typeof programmeId === "string" && programmeId.toLowerCase() !== enrolment.programmeId) {
    problems.programmeId = { key: "validation.phaseRecordProgramme", values: { programme: enrolment.code } };
  }
  if (typeof phaseId === "string") {
    const phaseOf = await phaseProgramme(db, phaseId, memo);
    // A phase that is not there is the foreign key's to report.
    if (phaseOf && phaseOf !== enrolment.programmeId) {
      problems.phaseId = { key: "validation.phaseOfOtherProgramme", values: { programme: enrolment.code } };
    }
  }
  return Object.keys(problems).length ? problems : null;
}

export const enrolmentPhasesEntity: AdminEntity = {
  slug: "enrolment-phases",
  // The prefix of its bulk_import / bulk_export audit actions (docs/audit-actions.md).
  auditName: "enrolment_phases",
  table: enrolmentPhases,
  readRoles: ["programme_admin", "super_admin"],
  mutateRoles: ["programme_admin", "super_admin"],
  auditInTransaction: true,
  displayColumns: [
    { key: "enrolmentId" },
    { key: "programmeId" },
    { key: "phaseId" },
    { key: "status" },
    { key: "completedOn" },
    { key: "recordedByUserId" },
  ],
  formSchema: z
    .object({
      enrolmentId: z.string().uuid(),
      // Blank: the enrolment's programme (fillIn).
      programmeId: z.string().uuid().optional().nullable(),
      phaseId: z.string().uuid(),
      status: z.enum(ENROLMENT_PHASE_STATUSES).default("in_progress"),
      // A DATE column: ISO only (admin/dates.ts).
      completedOn: z.string().trim().date("validation.isoDate").optional().nullable(),
    })
    // Also a CHECK in the database (enrolment_phases_completed_check); here so the form says which field.
    .refine((v) => (v.status === "completed") === Boolean(v.completedOn), {
      message: "validation.phaseCompletedOn",
      path: ["completedOn"],
    }),
  formFields: ["enrolmentId", "programmeId", "phaseId", "status", "completedOn"],
  writeStamp: ({ userId, op }) => ({ recordedByUserId: userId, ...(op === "update" ? { updatedAt: new Date() } : {}) }),
  fillIn: programmeFromEnrolment,
  validate: phaseOfEnrolmentProgramme,
  describeRow: (r) => `enrolment-phase:${r.enrolmentId}/${r.phaseId}`,
};
