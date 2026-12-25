import { z } from "zod";
import { and, count, eq, inArray, ne } from "drizzle-orm";
import {
  ASCEND_PROGRAMME_ID,
  ascendParticipants,
  cohorts,
  ENROLMENT_SOURCES,
  ENROLMENT_STATUSES,
  enrolmentPhases,
  programmeEnrolments,
  programmes,
  RTT_PROGRAMME_ID,
  teachers,
} from "@gml/db/schema";
import type { AdminDb, AdminEntity, AdminMessage, RowLookups } from "../types";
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
// outcome, as the rtt-attendance table is for marks, but never her own (AP-J,
// SEC-7, as recordCompletion): another administrator sets the status of her
// enrolment, and moves or deletes it once closed. A recorded outcome, or a
// correction of one, carries a reason typed for that change. Rules that are
// this entity's alone: the person is of the kind the programme takes, a
// teacher in RTT and an ASCEND participant in a tracking programme (plan
// D.5), and an inactive teacher has no open RTT
// enrolment (spec 172 A.9: her record's deactivation closed it, and its
// reactivation reopens it). An active teacher always has an RTT enrolment
// (_post/024 makes it; the catalog check's first invariant): one stays in RTT
// and with its teacher, and an active teacher's open one is not deleted, nor a
// closed one unless she has an open one (PLAN L-9).
//
// Into ASCEND, back into it, or to another cohort of it: Super Admin only (spec 175, D2). Pausing, ending and
// withdrawing stay with both administrators.
//
// A CSV may name the teacher, programme and cohort (admin/references.ts).
// Tests: tests/behaviour/admin-programme-enrolments.test.ts, and
// admin-enrolment-rules.test.ts for who moves a status and why.

const OPEN: readonly string[] = ["active", "paused"];
const OUTCOMES: readonly string[] = ["completed", "not_completed"];
/** The statuses in which a participant sees released content (lib/workbook/access.ts). */
const ADMITTED: readonly string[] = [...OPEN, "completed"];

/** The logins of the people (teacher or ASCEND participant) the given rows enrol. */
async function personLogins(db: AdminDb, rows: Array<Record<string, unknown> | undefined>): Promise<string[]> {
  const ids = (key: string) => rows.map((r) => r?.[key]).filter((v): v is string => typeof v === "string");
  const [teacherIds, participantIds] = [ids("teacherId"), ids("ascendParticipantId")];
  const found = [
    ...(teacherIds.length
      ? await db.select({ userId: teachers.userId }).from(teachers).where(inArray(teachers.id, teacherIds))
      : []),
    ...(participantIds.length
      ? await db
          .select({ userId: ascendParticipants.userId })
          .from(ascendParticipants)
          .where(inArray(ascendParticipants.id, participantIds))
      : []),
  ];
  return found.flatMap((f) => (f.userId ? [f.userId] : []));
}

/** Into ASCEND, back into it, or to another cohort of it (spec 175, D2). Pausing, ending and withdrawing are not here. */
function opensAscend(row: Record<string, unknown>, before?: Record<string, unknown>): Record<string, string> {
  if (![row.programmeId, before?.programmeId].includes(ASCEND_PROGRAMME_ID)) return {};
  if (!before) return { cohortId: "enrolment_create" };
  if (touches(["programmeId", "cohortId", "ascendParticipantId"], row, before)) return { cohortId: "enrolment_move" };
  const back = row.status !== before.status && !OPEN.includes(String(before.status)) && ADMITTED.includes(String(row.status));
  return back ? { status: "enrolment_reopen" } : {};
}

async function enrolmentRules(
  db: AdminDb,
  row: Record<string, unknown>,
  before?: Record<string, unknown>,
  _memo?: RowLookups,
  actor?: { id: string },
): Promise<Record<string, AdminMessage> | null> {
  const { programmeId, cohortId, teacherId, ascendParticipantId, status } = row;
  const problems: Record<string, AdminMessage> = {};
  // An RTT enrolment is not taken to another programme or person, which would
  // leave its teacher without one (L-9): it is withdrawn instead, and a new one
  // added. Its person is fixed anyway once it is closed (_post/022), and only
  // an active teacher has an open one.
  if (before?.programmeId === RTT_PROGRAMME_ID && touches(["programmeId", "teacherId"], row, before)) {
    problems[touches(["programmeId"], row, before) ? "programmeId" : "teacherId"] = { key: "validation.enrolmentRttStays" };
  }
  const moves = !before || before.status !== status;
  // A closed enrolment taken to another programme or cohort is an outcome
  // recorded there.
  const relocates = Boolean(before) && !OPEN.includes(String(status)) && touches(["programmeId", "cohortId"], row, before);

  // AP-J / SEC-7: nobody sets the status of her own enrolment, nor moves a
  // closed one; another admin does. Enrolling herself as active or paused stays allowed.
  if ((moves || relocates) && actor && (before || !OPEN.includes(String(status)))) {
    if ((await personLogins(db, [row, before])).includes(actor.id)) problems.status = { key: "validation.enrolmentOwnStatus" };
  }
  // A recorded outcome, or a correction of one, says why: a reason typed for this change.
  if (moves && (OUTCOMES.includes(String(status)) || OUTCOMES.includes(String(before?.status)))) {
    const reason = typeof row.statusReason === "string" ? row.statusReason.trim() : "";
    if (!reason || reason === (before?.statusReason ?? "")) problems.statusReason = { key: "validation.enrolmentOutcomeReason" };
  }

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

  // An inactive teacher has no open RTT enrolment (A.9): reactivating her
  // record reopens the one its deactivation closed. The teacher row is read
  // FOR SHARE, so a deactivation under way commits first and is seen.
  if (
    typeof programmeId === "string" &&
    typeof teacherId === "string" &&
    OPEN.includes(String(status)) &&
    touches(["programmeId", "teacherId", "status"], row, before)
  ) {
    const [teacher] = await db
      .select({ active: teachers.active, workflow: programmes.workflow })
      .from(teachers)
      .innerJoin(programmes, eq(programmes.id, programmeId))
      .where(eq(teachers.id, teacherId))
      .limit(1)
      .for("share", { of: teachers });
    if (teacher?.workflow === "rtt" && !teacher.active) problems.teacherId = { key: "validation.enrolmentTeacherInactive" };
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
 * first, from enrolment-phases, so each removal is recorded. A closed
 * enrolment of her own is not hers to delete (AP-J): that would erase the
 * outcome another administrator recorded. An active teacher keeps an RTT
 * enrolment (L-9): her open one is not deleted (it is withdrawn instead), and a
 * closed one only while she has an open one. That one stays, so not even a bulk
 * delete, which judges every row before deleting any, takes all of hers (a
 * rule "while she has another" would pass two closed ones together). The
 * teacher row is read FOR SHARE, so a deactivation or reactivation under way
 * commits first and is seen.
 */
async function deleteRules(
  op: "update" | "delete",
  before: Record<string, unknown>,
  _next: Record<string, unknown> | undefined,
  db: AdminDb,
  actor?: { id: string },
): Promise<AdminMessage | null> {
  if (op !== "delete") return null;
  if (actor && !OPEN.includes(String(before.status)) && (await personLogins(db, [before])).includes(actor.id)) {
    return { key: "validation.enrolmentOwnStatus" };
  }
  if (before.programmeId === RTT_PROGRAMME_ID && typeof before.teacherId === "string") {
    const [teacher] = await db
      .select({ active: teachers.active })
      .from(teachers)
      .where(eq(teachers.id, before.teacherId))
      .limit(1)
      .for("share");
    if (teacher?.active) {
      if (OPEN.includes(String(before.status))) return { key: "guard.enrolmentRttActiveTeacher" };
      const [open] = await db
        .select({ id: programmeEnrolments.id })
        .from(programmeEnrolments)
        .where(
          and(
            eq(programmeEnrolments.teacherId, before.teacherId),
            eq(programmeEnrolments.programmeId, RTT_PROGRAMME_ID),
            inArray(programmeEnrolments.status, [...OPEN]),
          ),
        )
        .limit(1);
      if (!open) return { key: "guard.enrolmentRttClosedKept" };
    }
  }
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
  superAdminOnly: opensAscend,
  guardMutation: deleteRules,
  describeRow: (r) => `enrolment:${r.teacherId ?? r.ascendParticipantId}/${r.cohortId}`,
};
