// RTT-content hierarchy (training programme spine): phases → terms → rttSubjects → rttModules → rttLessons.
// Plus rttSessions (cohort training sessions) + rttReadings + rttAttendance,
// and rttProgress (a learner's completed lessons and readings).
//
// v2 rename (2026-06-01, spec 013): the bare names (`subjects`, `lessons`, `sessions`)
// are reserved for curriculum-side concepts (school subjects, classroom sessions)
// shipped in specs 014-019. All RTT-content tables get the `rtt_` prefix here.
//
// Existing FK references within this file are internal — all use the same module's
// renamed exports.

import { sql } from "drizzle-orm";
import { boolean, check, date, foreignKey, index, integer, pgTable, primaryKey, smallint, text, timestamp, unique, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";
import { attendanceStatusEnum } from "./enums";
import { districts, teachers, zones } from "./geography";
import { users } from "./identity";
import { cohorts, programmes, RTT_PROGRAMME_ID } from "./programmes";
import { programmeEnrolments } from "./enrolments";

// Admin-editable since the grid registered phases and terms; migration 0032
// adds the date check and the sequence uniques that a write path needs.
export const phases = pgTable(
  "phases",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    label: varchar("label", { length: 24 }).notNull().unique(), // "Phase 1" / "Phase 2" / "Phase 3"
    sequence: integer("sequence").notNull(),
    // spec 172: phases belong to a programme. The constant default keeps every
    // existing row, the seed and an older image's inserts in RTT.
    programmeId: uuid("programme_id")
      .notNull()
      .default(RTT_PROGRAMME_ID)
      .references(() => programmes.id, { onDelete: "restrict" }),
    startDate: timestamp("start_date", { withTimezone: true, mode: "date" }),
    endDate: timestamp("end_date", { withTimezone: true, mode: "date" }),
  },
  (t) => [
    // Order is per programme (ASCEND's Phase 1 beside RTT's). The label stays
    // globally unique so a CSV lookup by label is never ambiguous (ADR-09).
    uniqueIndex("phases_programme_sequence_uq").on(t.programmeId, t.sequence),
    // Target of composite FKs that keep a child's phase inside its programme.
    unique("phases_id_programme_uq").on(t.id, t.programmeId),
    check(
      "phases_dates_check",
      sql`${t.startDate} IS NULL OR ${t.endDate} IS NULL OR ${t.endDate} >= ${t.startDate}`,
    ),
  ],
);

export const terms = pgTable(
  "terms",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    phaseId: uuid("phase_id").notNull().references(() => phases.id, { onDelete: "restrict" }), // 0031: was cascade
    name: varchar("name", { length: 80 }).notNull(),
    sequence: integer("sequence").notNull(),
  },
  (t) => [
    uniqueIndex("terms_phase_name_uq").on(t.phaseId, t.name),
    uniqueIndex("terms_phase_sequence_uq").on(t.phaseId, t.sequence),
  ],
);

export const rttSubjects = pgTable(
  "rtt_subjects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    termId: uuid("term_id").notNull().references(() => terms.id, { onDelete: "restrict" }), // 0031: was cascade
    name: varchar("name", { length: 160 }).notNull(),
    code: varchar("code", { length: 32 }),
    active: boolean("active").notNull().default(true),
    // WHERE it is taught (migration 0038): neither = the whole programme, a
    // district = all its zones, a zone = that zone only (its district is the
    // zone's, so it is never stored twice). A teacher's own place comes from
    // teachers -> schools -> zones -> districts; lib/rtt/scope.ts reads both.
    districtId: uuid("district_id").references(() => districts.id, { onDelete: "restrict" }),
    zoneId: uuid("zone_id").references(() => zones.id, { onDelete: "restrict" }),
  },
  (t) => [
    uniqueIndex("rtt_subjects_term_name_uq").on(t.termId, t.name),
    check("rtt_subjects_one_place", sql`${t.districtId} IS NULL OR ${t.zoneId} IS NULL`),
    index("rtt_subjects_district_idx").on(t.districtId),
    index("rtt_subjects_zone_idx").on(t.zoneId),
  ],
);

export const rttModules = pgTable(
  "rtt_modules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    rttSubjectId: uuid("rtt_subject_id").notNull().references(() => rttSubjects.id, { onDelete: "restrict" }), // 0031: was cascade
    sequence: integer("sequence").notNull(),
    title: varchar("title", { length: 240 }).notNull(),
    description: text("description"),
    learningObjectives: text("learning_objectives"),
    courseObjectives: text("course_objectives"),
    assuranceOfLearning: text("assurance_of_learning"),
    evaluationCriteria: text("evaluation_criteria"),
    textbookRefs: text("textbook_refs"),
  },
  (t) => [index("rtt_modules_subject_idx").on(t.rttSubjectId, t.sequence)],
);

export const SESSION_TYPES = ["synchronous", "asynchronous", "webinar", "quiz", "in_person"] as const;
export const SESSION_STATUSES = ["scheduled", "held", "cancelled"] as const;

// spec 172 (ADR-12): one training-session table for every programme. RTT rows
// keep their subject; a non-RTT (tracking) session has no subject and belongs
// to a cohort. Cancelled sessions are kept (status), never deleted.
export const rttSessions = pgTable(
  "rtt_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    programmeId: uuid("programme_id")
      .notNull()
      .default(RTT_PROGRAMME_ID)
      .references(() => programmes.id, { onDelete: "restrict" }),
    cohortId: uuid("cohort_id"),
    phaseId: uuid("phase_id"),
    rttSubjectId: uuid("rtt_subject_id").references(() => rttSubjects.id, { onDelete: "restrict" }), // 0031: was cascade; 0047: NULL for non-RTT
    rttModuleId: uuid("rtt_module_id").references(() => rttModules.id, { onDelete: "set null" }),
    sequence: integer("sequence").notNull(), // non-RTT: the order within its cohort
    title: varchar("title", { length: 240 }).notNull(),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true, mode: "date" }),
    durationMin: integer("duration_min"),
    type: varchar("type", { length: 32 }), // SESSION_TYPES
    platform: varchar("platform", { length: 80 }),
    notes: text("notes"),
    linkOrRecording: text("link_or_recording"),
    venue: varchar("venue", { length: 240 }),
    status: varchar("status", { length: 16 }).notNull().default("scheduled"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true, mode: "date" }),
    cancelledByUserId: uuid("cancelled_by_user_id").references(() => users.id, { onDelete: "set null" }),
    cancelReason: varchar("cancel_reason", { length: 240 }),
  },
  (t) => [
    index("rtt_sessions_subject_idx").on(t.rttSubjectId, t.sequence),
    index("rtt_sessions_cohort_idx").on(t.cohortId, t.scheduledAt),
    foreignKey({
      name: "rtt_sessions_cohort_fk",
      columns: [t.cohortId, t.programmeId],
      foreignColumns: [cohorts.id, cohorts.programmeId],
    }).onDelete("restrict"),
    foreignKey({
      name: "rtt_sessions_phase_fk",
      columns: [t.phaseId, t.programmeId],
      foreignColumns: [phases.id, phases.programmeId],
    }).onDelete("restrict"),
    unique("rtt_sessions_id_programme_uq").on(t.id, t.programmeId),
    check(
      "rtt_sessions_programme_shape",
      sql`(${t.programmeId} = '00000000-0000-0000-0000-000000000101' AND ${t.rttSubjectId} IS NOT NULL) OR (${t.programmeId} <> '00000000-0000-0000-0000-000000000101' AND ${t.rttSubjectId} IS NULL AND ${t.cohortId} IS NOT NULL)`,
    ),
    check("rtt_sessions_status_check", sql`${t.status} IN ('scheduled', 'held', 'cancelled')`),
    check("rtt_sessions_cancel_check", sql`(${t.status} = 'cancelled') = (${t.cancelledAt} IS NOT NULL)`),
  ],
);

export const rttLessons = pgTable(
  "rtt_lessons",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    rttModuleId: uuid("rtt_module_id").notNull().references(() => rttModules.id, { onDelete: "restrict" }), // 0031: was cascade
    sequence: integer("sequence").notNull(),
    title: varchar("title", { length: 240 }).notNull(),
    bodyMd: text("body_md"),
    videoId: uuid("video_id"), // FK to video_submissions (lands with spec 036)
  },
  (t) => [index("rtt_lessons_module_idx").on(t.rttModuleId, t.sequence)],
);

export const rttReadings = pgTable(
  "rtt_readings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    rttSubjectId: uuid("rtt_subject_id").notNull().references(() => rttSubjects.id, { onDelete: "restrict" }), // 0031: was cascade
    title: varchar("title", { length: 240 }).notNull(),
    fileKey: text("file_key"), // MinIO object key (lands with spec 037)
    externalUrl: text("external_url"),
    sequence: integer("sequence").notNull().default(0),
  },
  (t) => [index("rtt_readings_subject_idx").on(t.rttSubjectId, t.sequence)],
);

export const rttAttendance = pgTable(
  "rtt_attendance",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    rttSessionId: uuid("rtt_session_id").notNull().references(() => rttSessions.id, { onDelete: "restrict" }), // 0031: was cascade
    // RTT marks are keyed by teacher (unchanged); a non-RTT mark by enrolment (spec 172).
    teacherId: uuid("teacher_id").references(() => teachers.id, { onDelete: "restrict" }), // 0031: was cascade
    enrolmentId: uuid("enrolment_id").references(() => programmeEnrolments.id, { onDelete: "restrict" }),
    status: attendanceStatusEnum("status").notNull().default("absent"),
    markedByUserId: uuid("marked_by_user_id").references(() => users.id, { onDelete: "set null" }),
    markedAt: timestamp("marked_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    note: varchar("note", { length: 240 }),
    minutesAttended: smallint("minutes_attended"),
  },
  (t) => [
    uniqueIndex("rtt_attendance_session_teacher_uq").on(t.rttSessionId, t.teacherId),
    uniqueIndex("rtt_attendance_session_enrolment_uq")
      .on(t.rttSessionId, t.enrolmentId)
      .where(sql`${t.enrolmentId} IS NOT NULL`),
    index("rtt_attendance_teacher_idx").on(t.teacherId, t.markedAt),
    check("rtt_attendance_one_participant", sql`num_nonnulls(${t.teacherId}, ${t.enrolmentId}) = 1`),
    check(
      "rtt_attendance_minutes_check",
      sql`${t.minutesAttended} IS NULL OR ${t.minutesAttended} BETWEEN 0 AND 1440`,
    ),
  ],
);

// Which lessons and readings a learner has marked done (migration 0037).
// Nothing recorded any RTT progress before: "Resume" always went to module 1
// and no one could see what a teacher had worked through. Self-reported --
// the learner ticks an item on the subject page -- so it keeps her place and
// signals to staff; quiz results and attendance remain the recorded outcomes.
//
// Keyed by user, as quiz_submissions is: the learner is whoever is signed in.
// Exactly one of lesson / reading per row. CASCADE from both: a tick on a
// lesson that no longer exists has nothing to mean, and RESTRICT would stop an
// administrator correcting a curriculum once anyone had ticked a lesson of it.
export const rttProgress = pgTable(
  "rtt_progress",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    rttLessonId: uuid("rtt_lesson_id").references(() => rttLessons.id, { onDelete: "cascade" }),
    rttReadingId: uuid("rtt_reading_id").references(() => rttReadings.id, { onDelete: "cascade" }),
    completedAt: timestamp("completed_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    check("rtt_progress_one_item", sql`(${t.rttLessonId} IS NULL) <> (${t.rttReadingId} IS NULL)`),
    uniqueIndex("rtt_progress_user_lesson_uq").on(t.userId, t.rttLessonId).where(sql`${t.rttLessonId} IS NOT NULL`),
    uniqueIndex("rtt_progress_user_reading_uq").on(t.userId, t.rttReadingId).where(sql`${t.rttReadingId} IS NOT NULL`),
  ],
);

// Where she is in a lesson video, on the website and on the phone (WP 7.3): the
// furthest second reached. It is no record of study: it goes with the lesson
// without a delete warning (admin/delete-effects.ts).
export const learningResume = pgTable(
  "learning_resume",
  {
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    rttLessonId: uuid("rtt_lesson_id").notNull().references(() => rttLessons.id, { onDelete: "cascade" }),
    seconds: integer("seconds").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: "learning_resume_pk", columns: [t.userId, t.rttLessonId] }),
    index("learning_resume_lesson_idx").on(t.rttLessonId),
    check("learning_resume_seconds_check", sql`${t.seconds} >= 0`),
  ],
);

export type Phase = typeof phases.$inferSelect;
export type Term = typeof terms.$inferSelect;
export type RttSubject = typeof rttSubjects.$inferSelect;
export type RttModule = typeof rttModules.$inferSelect;
export type RttSession = typeof rttSessions.$inferSelect;
export type RttLesson = typeof rttLessons.$inferSelect;
export type RttReading = typeof rttReadings.$inferSelect;
export type RttAttendance = typeof rttAttendance.$inferSelect;
export type RttProgress = typeof rttProgress.$inferSelect;

export const ENROLMENT_PHASE_STATUSES = ["in_progress", "completed", "incomplete", "exempt"] as const;

// Per-phase participation of one enrolment (spec 172, R2; table from migration 0045).
export const enrolmentPhases = pgTable(
  "enrolment_phases",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    enrolmentId: uuid("enrolment_id").notNull(),
    programmeId: uuid("programme_id").notNull(),
    phaseId: uuid("phase_id").notNull(),
    status: varchar("status", { length: 16 }).notNull(),
    completedOn: date("completed_on", { mode: "string" }),
    recordedByUserId: uuid("recorded_by_user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "enrolment_phases_enrolment_fk",
      columns: [t.enrolmentId, t.programmeId],
      foreignColumns: [programmeEnrolments.id, programmeEnrolments.programmeId],
    }).onDelete("cascade"),
    // The phase must belong to the same programme as the enrolment.
    foreignKey({
      name: "enrolment_phases_phase_fk",
      columns: [t.phaseId, t.programmeId],
      foreignColumns: [phases.id, phases.programmeId],
    }).onDelete("restrict"),
    unique("enrolment_phases_enrolment_phase_uq").on(t.enrolmentId, t.phaseId),
    check(
      "enrolment_phases_status_check",
      sql`${t.status} IN ('in_progress', 'completed', 'incomplete', 'exempt')`,
    ),
    check("enrolment_phases_completed_check", sql`(${t.status} = 'completed') = (${t.completedOn} IS NOT NULL)`),
  ],
);
