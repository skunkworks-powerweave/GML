import { z } from "zod";
import { and, count, eq, inArray, ne } from "drizzle-orm";
import {
  cohorts,
  ENROLMENT_SOURCES,
  ENROLMENT_STATUSES,
  enrolmentPhases,
  programmeEnrolments,
  programmes,
} from "@gml/db/schema";
import type { AdminDb, AdminEntity, AdminMessage } from "../types";
import { touches } from "../rules";

// Who takes part in which cohort of which programme (migration 0045), and
// their status. A COMPLIANCE RECORD (spec 172): every grid and CSV write is
// audited inside its own transaction (auditInTransaction), and the status
// columns "changed at / changed by" are the server's, set whenever the status
// moves (writeStamp), never typed.
//
// Rules the database also holds, said in words first (a raw foreign-key or
// unique-index error names neither field): the cohort must be one of the
// enrolment's programme (programme_enrolments_cohort_fk), an enrolment is for
// exactly one person, a teacher or an ASCEND participant
// (programme_enrolments_participant_check), that person has at most one open
// (active or paused) enrolment per programme (programme_enrolments_open_*_uq),
// and an open enrolment has no end date while a closed one has one
// (programme_enrolments_open_check). Once an enrolment has attempts, attendance
// marks or phase rows, or is closed, its person is fixed (_post/022, SEC-6;
// db-errors.ts says it). The Status column stays the admin's way to correct an
// outcome, her own included (SEC-7 refuses that only in recordCompletion), as
// the rtt-attendance table is for marks. One rule is this entity's alone: the
// person is of the kind the programme takes, a teacher in RTT and an ASCEND
// participant in a tracking programme (plan D.5).
//
// A CSV may name the teacher, programme and cohort (admin/references.ts).
// Test: tests/behaviour/admin-programme-enrolments.test.ts.

const OPEN: readonly string[] = ["active", "paused"];

async function enrolmentRules(
  db: AdminDb,
  row: Record<string, unknown>,
  before?: Record<string, unknown>,
): Promise<Record<string, AdminMessage> | null> {
  const { programmeId, cohortId, teacherId, ascendParticipantId, status } = row;
  const problems: Record<string, AdminMessage> = {};

  if (typeof programmeId === "string" && typeof cohortId === "string" && touches(["programmeId", "cohortId"], row, before)) {
    const [cohort] = await db
      .select({ programmeId: cohorts.programmeId, programme: programmes.code })
      .from(cohorts)
      .innerJoin(programmes, eq(programmes.id, cohorts.programmeId))
      .where(eq(cohorts.id, cohortId))
      .limit(1);
    // A cohort that is not there is the foreign key's to report.
    if (cohort && cohort.programmeId !== programmeId) {
      problems.cohortId = { key: "validation.cohortOfOtherProgramme", values: { cohortProgramme: cohort.programme } };
    }
  }

  // The roster row is of the programme's kind (plan D.5). The ASCEND pages read
  // participant-keyed enrolments, so a teacher enrolled in ASCEND would never
  // see it; a teacher who leads a school joins through her linked participant profile.
  if (typeof programmeId === "string" && touches(["programmeId", "teacherId", "ascendParticipantId"], row, before)) {
    const [programme] = await db
      .select({ code: programmes.code, workflow: programmes.workflow })
      .from(programmes)
      .where(eq(programmes.id, programmeId))
      .limit(1);
    // A programme that is not there is the foreign key's to report.
    if (programme?.workflow === "rtt" && typeof ascendParticipantId === "string") {
      problems.ascendParticipantId = { key: "validation.enrolmentParticipantInRtt", values: { programme: programme.code } };
    } else if (programme && programme.workflow !== "rtt" && typeof teacherId === "string") {
      problems.teacherId = { key: "validation.enrolmentTeacherInTracking", values: { programme: programme.code } };
    }
  }

  // The person is whichever of the two is set; the form refuses both or neither.
  const [field, column, person] =
    typeof teacherId === "string"
      ? (["teacherId", programmeEnrolments.teacherId, teacherId] as const)
      : (["ascendParticipantId", programmeEnrolments.ascendParticipantId, ascendParticipantId] as const);
  if (
    typeof programmeId === "string" &&
    typeof person === "string" &&
    typeof status === "string" &&
    OPEN.includes(status) &&
    touches(["programmeId", field, "status"], row, before)
  ) {
    const [other] = await db
      .select({ cohort: cohorts.code })
      .from(programmeEnrolments)
      .innerJoin(cohorts, eq(cohorts.id, programmeEnrolments.cohortId))
      .where(
        and(
          eq(programmeEnrolments.programmeId, programmeId),
          eq(column, person),
          inArray(programmeEnrolments.status, [...OPEN]),
          typeof before?.id === "string" ? ne(programmeEnrolments.id, before.id) : undefined,
        ),
      )
      .limit(1);
    if (other) problems[field] ??= { key: "validation.oneOpenEnrolment", values: { cohort: other.cohort } };
  }

  return Object.keys(problems).length ? problems : null;
}

/**
 * Deleting an enrolment deletes its per-phase rows with it (the foreign key
 * cascades), and those would leave no audit row of their own: delete them
 * first, from enrolment-phases, so each removal is recorded.
 */
async function noPhaseRecords(
  op: "update" | "delete",
  before: Record<string, unknown>,
  _next: Record<string, unknown> | undefined,
  db: AdminDb,
): Promise<AdminMessage | null> {
  if (op !== "delete") return null;
  const [found] = await db
    .select({ n: count() })
    .from(enrolmentPhases)
    .where(eq(enrolmentPhases.enrolmentId, String(before.id)));
  return found && found.n > 0 ? { key: "guard.enrolmentHasPhases", values: { count: found.n } } : null;
}

export const programmeEnrolmentsEntity: AdminEntity = {
  slug: "programme-enrolments",
  // The prefix of its bulk_import / bulk_export audit actions (docs/audit-actions.md).
  auditName: "programme_enrolments",
  table: programmeEnrolments,
  readRoles: ["programme_admin", "super_admin"],
  mutateRoles: ["programme_admin", "super_admin"],
  auditInTransaction: true,
  displayColumns: [
    { key: "programmeId" },
    { key: "cohortId" },
    { key: "teacherId" },
    { key: "ascendParticipantId" },
    { key: "status" },
    { key: "enrolledOn" },
    { key: "endedOn" },
    { key: "statusReason" },
    { key: "source" },
    { key: "statusChangedAt" },
    { key: "statusChangedByUserId" },
  ],
  formSchema: z
    .object({
      programmeId: z.string().uuid(),
      cohortId: z.string().uuid(),
      teacherId: z.string().uuid().optional().nullable(),
      ascendParticipantId: z.string().uuid().optional().nullable(),
      status: z.enum(ENROLMENT_STATUSES).default("active"),
      // DATE columns: ISO only (admin/dates.ts). Blank on a new row: today (IST), the column's default.
      enrolledOn: z.string().trim().date("validation.isoDate").optional(),
      endedOn: z.string().trim().date("validation.isoDate").optional().nullable(),
      statusReason: z.string().trim().max(240).optional().nullable(),
      source: z.enum(ENROLMENT_SOURCES).default("manual"),
    })
    // Also a CHECK in the database (programme_enrolments_open_check); here so the form says which field.
    .refine((v) => OPEN.includes(v.status) === !v.endedOn, {
      message: "validation.enrolmentOpenEnded",
      path: ["endedOn"],
    })
    // Also a CHECK in the database (programme_enrolments_participant_check).
    .refine((v) => !v.teacherId !== !v.ascendParticipantId, {
      message: "validation.enrolmentOnePerson",
      path: ["teacherId"],
    }),
  formFields: ["programmeId", "cohortId", "teacherId", "ascendParticipantId", "status", "enrolledOn", "endedOn", "statusReason", "source"],
  // Who moved the status, and when: on a new enrolment, and whenever an edit or an import changes it.
  writeStamp: ({ userId, op, before, after }) => ({
    ...(op === "update" ? { updatedAt: new Date() } : {}),
    ...(op === "create" || after?.status !== before?.status
      ? { statusChangedAt: new Date(), statusChangedByUserId: userId }
      : {}),
  }),
  validate: enrolmentRules,
  guardMutation: noPhaseRecords,
  describeRow: (r) => `enrolment:${r.teacherId ?? r.ascendParticipantId}/${r.cohortId}`,
};
