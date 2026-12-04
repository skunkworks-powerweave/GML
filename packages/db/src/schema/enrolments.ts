// Programme membership (spec 172, ADR-04, ADR-15): who takes part in which
// cohort, their status and their per-phase participation.
//
// An enrolment points at a roster row, not a login: RTT teachers without a
// login must be enrollable: an RTT teacher (teacher_id) or an ASCEND leader
// (ascend_participant_id, R5), exactly one of the two.
// Per-phase participation (enrolment_phases) lives beside phases in rtt.ts.
// Completion is the status column, recorded by an admin (BQ-25).

import { sql } from "drizzle-orm";
import { check, date, foreignKey, index, pgTable, timestamp, unique, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";
import { teachers } from "./geography";
import { users } from "./identity";
import { cohorts } from "./programmes";
import { ascendParticipants } from "./ascend";

export const ENROLMENT_STATUSES = ["active", "paused", "withdrawn", "completed", "not_completed"] as const;
export const ENROLMENT_SOURCES = ["manual", "import", "backfill", "auto"] as const;

export const programmeEnrolments = pgTable(
  "programme_enrolments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    programmeId: uuid("programme_id").notNull(),
    cohortId: uuid("cohort_id").notNull(),
    teacherId: uuid("teacher_id").references(() => teachers.id, { onDelete: "restrict" }),
    ascendParticipantId: uuid("ascend_participant_id").references(() => ascendParticipants.id, { onDelete: "restrict" }),
    status: varchar("status", { length: 16 }).notNull().default("active"),
    enrolledOn: date("enrolled_on", { mode: "string" })
      .notNull()
      .default(sql`(now() AT TIME ZONE 'Asia/Kolkata')::date`),
    endedOn: date("ended_on", { mode: "string" }),
    statusReason: varchar("status_reason", { length: 240 }),
    statusChangedAt: timestamp("status_changed_at", { withTimezone: true, mode: "date" }),
    statusChangedByUserId: uuid("status_changed_by_user_id").references(() => users.id, { onDelete: "set null" }),
    source: varchar("source", { length: 16 }).notNull().default("manual"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    // The cohort must belong to the enrolment's programme.
    foreignKey({
      name: "programme_enrolments_cohort_fk",
      columns: [t.cohortId, t.programmeId],
      foreignColumns: [cohorts.id, cohorts.programmeId],
    }).onDelete("restrict"),
    unique("programme_enrolments_id_programme_uq").on(t.id, t.programmeId),
    check(
      "programme_enrolments_status_check",
      sql`${t.status} IN ('active', 'paused', 'withdrawn', 'completed', 'not_completed')`,
    ),
    // 'auto' (AP-A): the rows _post/024's teacher trigger makes; 'backfill': its one-time backfill.
    check("programme_enrolments_source_check", sql`${t.source} IN ('manual', 'import', 'backfill', 'auto')`),
    check("programme_enrolments_participant_check", sql`num_nonnulls(${t.teacherId}, ${t.ascendParticipantId}) = 1`),
    // An open enrolment has no end date; a closed one has one.
    check("programme_enrolments_open_check", sql`(${t.status} IN ('active', 'paused')) = (${t.endedOn} IS NULL)`),
    uniqueIndex("programme_enrolments_cohort_teacher_uq")
      .on(t.cohortId, t.teacherId)
      .where(sql`${t.teacherId} IS NOT NULL`),
    // At most one open enrolment per person per programme.
    uniqueIndex("programme_enrolments_open_teacher_uq")
      .on(t.programmeId, t.teacherId)
      .where(sql`${t.teacherId} IS NOT NULL AND ${t.status} IN ('active', 'paused')`),
    index("programme_enrolments_teacher_idx").on(t.teacherId),
    uniqueIndex("programme_enrolments_cohort_participant_uq")
      .on(t.cohortId, t.ascendParticipantId)
      .where(sql`${t.ascendParticipantId} IS NOT NULL`),
    uniqueIndex("programme_enrolments_open_participant_uq")
      .on(t.programmeId, t.ascendParticipantId)
      .where(sql`${t.ascendParticipantId} IS NOT NULL AND ${t.status} IN ('active', 'paused')`),
  ],
);
