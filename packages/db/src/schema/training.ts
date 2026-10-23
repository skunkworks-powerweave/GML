// Training delivery (spec 172, R4; ADR-05, ADR-06, ADR-13).
//
//   certifications         a person's certification, e.g. indigenous trainer,
//                          recorded and required before that role (BD-4)
//   programme_staff        a programme-specific role: who serves as trainer,
//                          assistant, indigenous trainer, training observer or
//                          support, in a programme or one cohort, over dates
//   session_staff          a session responsibility, always under a live
//                          programme_staff row of the same person
//   training_observations  an observer's feedback on a trainer's delivery
//
// Composite FKs make two rules declarative: the certification belongs to the
// same person as the staff row (certification_id, user_id), and both observation
// rows belong to the observed session (session_staff_id, rtt_session_id). The
// rest -- live dates, compatible roles, certification live on the session date --
// is enforced by _post/019's triggers for every writer. Volunteers are an
// engagement, not a role: authorization reads the role only.

import { sql } from "drizzle-orm";
import { boolean, check, date, foreignKey, index, pgTable, text, timestamp, unique, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";
import { teachers } from "./geography";
import { users } from "./identity";
import { programmeEnrolments } from "./enrolments";
import { cohorts, programmes } from "./programmes";
import { rttSessions } from "./rtt";
import { files } from "./videos";

export const CERTIFICATION_KINDS = ["indigenous_trainer"] as const;
export const STAFF_ROLES_IN_PROGRAMME = ["trainer", "assistant_trainer", "indigenous_trainer", "training_observer", "support"] as const;
export const STAFF_ENGAGEMENTS = ["staff", "volunteer"] as const;
export const SESSION_RESPONSIBILITIES = ["trainer", "assistant_trainer", "training_observer", "support"] as const;
export const OBSERVATION_STATUSES = ["draft", "submitted"] as const;

export const certifications = pgTable(
  "certifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
    // Certified through RTT: the teacher record she earned it as (indigenous trainers).
    teacherId: uuid("teacher_id").references(() => teachers.id, { onDelete: "restrict" }),
    kind: varchar("kind", { length: 32 }).notNull(),
    certifiedOn: date("certified_on", { mode: "string" }).notNull(),
    validUntil: date("valid_until", { mode: "string" }),
    certifiedByUserId: uuid("certified_by_user_id").references(() => users.id, { onDelete: "set null" }),
    sourceEnrolmentId: uuid("source_enrolment_id").references(() => programmeEnrolments.id, { onDelete: "set null" }),
    certificateNumber: varchar("certificate_number", { length: 64 }).unique(),
    evidenceFileId: uuid("evidence_file_id").references(() => files.id, { onDelete: "restrict" }),
    notes: varchar("notes", { length: 240 }),
    revokedAt: timestamp("revoked_at", { withTimezone: true, mode: "date" }),
    revokedByUserId: uuid("revoked_by_user_id").references(() => users.id, { onDelete: "set null" }),
    revokeReason: varchar("revoke_reason", { length: 240 }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    unique("certifications_id_user_uq").on(t.id, t.userId),
    uniqueIndex("certifications_live_uq").on(t.userId, t.kind).where(sql`${t.revokedAt} IS NULL`),
    check("certifications_kind_check", sql`${t.kind} IN ('indigenous_trainer')`),
    check("certifications_teacher_check", sql`${t.kind} <> 'indigenous_trainer' OR ${t.teacherId} IS NOT NULL`),
    check("certifications_dates_check", sql`${t.validUntil} IS NULL OR ${t.validUntil} >= ${t.certifiedOn}`),
    check("certifications_revoke_check", sql`${t.revokedAt} IS NULL OR ${t.revokeReason} IS NOT NULL`),
  ],
);

export const programmeStaff = pgTable(
  "programme_staff",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
    programmeId: uuid("programme_id").notNull().references(() => programmes.id, { onDelete: "restrict" }),
    // NULL = every cohort of the programme.
    cohortId: uuid("cohort_id"),
    staffRole: varchar("staff_role", { length: 24 }).notNull(),
    engagement: varchar("engagement", { length: 16 }).notNull().default("staff"),
    certificationId: uuid("certification_id"),
    validFrom: date("valid_from", { mode: "string" })
      .notNull()
      .default(sql`(now() AT TIME ZONE 'Asia/Kolkata')::date`),
    validTo: date("valid_to", { mode: "string" }),
    assignedByUserId: uuid("assigned_by_user_id").references(() => users.id, { onDelete: "set null" }),
    revokedAt: timestamp("revoked_at", { withTimezone: true, mode: "date" }),
    revokedByUserId: uuid("revoked_by_user_id").references(() => users.id, { onDelete: "set null" }),
    revokeReason: varchar("revoke_reason", { length: 240 }),
    // AP-E: a trainer reviews her programme's (or cohort's) attempts only once an admin ticks this.
    reviewsSubmissions: boolean("reviews_submissions").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "programme_staff_cohort_fk",
      columns: [t.cohortId, t.programmeId],
      foreignColumns: [cohorts.id, cohorts.programmeId],
    }).onDelete("restrict"),
    // The certification is the same person's.
    foreignKey({
      name: "programme_staff_certification_fk",
      columns: [t.certificationId, t.userId],
      foreignColumns: [certifications.id, certifications.userId],
    }).onDelete("restrict"),
    unique("programme_staff_id_user_uq").on(t.id, t.userId),
    index("programme_staff_user_idx").on(t.userId).where(sql`${t.revokedAt} IS NULL`),
    check(
      "programme_staff_role_check",
      sql`${t.staffRole} IN ('trainer', 'assistant_trainer', 'indigenous_trainer', 'training_observer', 'support')`,
    ),
    check("programme_staff_engagement_check", sql`${t.engagement} IN ('staff', 'volunteer')`),
    check("programme_staff_certified_check", sql`${t.staffRole} <> 'indigenous_trainer' OR ${t.certificationId} IS NOT NULL`),
    check("programme_staff_dates_check", sql`${t.validTo} IS NULL OR ${t.validTo} >= ${t.validFrom}`),
    check("programme_staff_revoke_check", sql`${t.revokedAt} IS NULL OR ${t.revokeReason} IS NOT NULL`),
    check("programme_staff_reviews_check", sql`${t.reviewsSubmissions} = false OR ${t.staffRole} IN ('trainer', 'indigenous_trainer')`),
  ],
);

export const sessionStaff = pgTable(
  "session_staff",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    rttSessionId: uuid("rtt_session_id").notNull().references(() => rttSessions.id, { onDelete: "restrict" }),
    programmeStaffId: uuid("programme_staff_id").notNull(),
    userId: uuid("user_id").notNull(),
    responsibility: varchar("responsibility", { length: 24 }).notNull(),
    assignedByUserId: uuid("assigned_by_user_id").references(() => users.id, { onDelete: "set null" }),
    assignedAt: timestamp("assigned_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    removedAt: timestamp("removed_at", { withTimezone: true, mode: "date" }),
    removedByUserId: uuid("removed_by_user_id").references(() => users.id, { onDelete: "set null" }),
    removalReason: varchar("removal_reason", { length: 240 }),
  },
  (t) => [
    // Always under a programme role held by the same person.
    foreignKey({
      name: "session_staff_programme_staff_fk",
      columns: [t.programmeStaffId, t.userId],
      foreignColumns: [programmeStaff.id, programmeStaff.userId],
    }).onDelete("restrict"),
    unique("session_staff_id_session_uq").on(t.id, t.rttSessionId),
    uniqueIndex("session_staff_live_uq").on(t.rttSessionId, t.userId).where(sql`${t.removedAt} IS NULL`),
    index("session_staff_user_idx").on(t.userId).where(sql`${t.removedAt} IS NULL`),
    check(
      "session_staff_responsibility_check",
      sql`${t.responsibility} IN ('trainer', 'assistant_trainer', 'training_observer', 'support')`,
    ),
    check("session_staff_removal_check", sql`${t.removedAt} IS NULL OR ${t.removalReason} IS NOT NULL`),
  ],
);

export const trainingObservations = pgTable(
  "training_observations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    rttSessionId: uuid("rtt_session_id").notNull(),
    observerSessionStaffId: uuid("observer_session_staff_id").notNull(),
    observedSessionStaffId: uuid("observed_session_staff_id").notNull(),
    status: varchar("status", { length: 16 }).notNull().default("draft"),
    deliveryFeedback: text("delivery_feedback"),
    pedagogyFeedback: text("pedagogy_feedback"),
    contentFeedback: text("content_feedback"),
    engagementFeedback: text("engagement_feedback"),
    recommendations: text("recommendations"),
    overallComment: text("overall_comment"),
    submittedAt: timestamp("submitted_at", { withTimezone: true, mode: "date" }),
    submittedByUserId: uuid("submitted_by_user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    // Both people are staffed on this session.
    foreignKey({
      name: "training_observations_observer_fk",
      columns: [t.observerSessionStaffId, t.rttSessionId],
      foreignColumns: [sessionStaff.id, sessionStaff.rttSessionId],
    }).onDelete("restrict"),
    foreignKey({
      name: "training_observations_observed_fk",
      columns: [t.observedSessionStaffId, t.rttSessionId],
      foreignColumns: [sessionStaff.id, sessionStaff.rttSessionId],
    }).onDelete("restrict"),
    unique("training_observations_pair_uq").on(t.observerSessionStaffId, t.observedSessionStaffId),
    index("training_observations_session_idx").on(t.rttSessionId),
    check("training_observations_status_check", sql`${t.status} IN ('draft', 'submitted')`),
    check("training_observations_distinct_check", sql`${t.observerSessionStaffId} <> ${t.observedSessionStaffId}`),
    check("training_observations_submitted_check", sql`${t.status} = 'draft' OR ${t.submittedAt} IS NOT NULL`),
  ],
);
