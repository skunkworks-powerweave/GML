// Programme completion (spec 172, AP-J): the rules a programme sets, and the
// completions recorded against enrolments.
//
//   completion_rules       what completing means for a programme, or one of its
//                          cohorts: a minimum attendance and the listed items.
//                          Inactive until an admin turns it on. closes_enrolment
//                          false is a cycle completion beside an open enrolment
//                          (RTT is continuing development, so its rules never close)
//   completion_rule_items  the requirements: exactly one phase, task or session
//                          of the rule's programme each
//   enrolment_completions  one record per completion event, automatic (by a
//                          rule) or an admin's (with a reason); revoked, never
//                          deleted. At most one live record per enrolment and rule
//
// Composite FKs keep every item and record inside the rule's programme. The
// meaning of "met" and its application for every writer are _post/025's.

import { sql } from "drizzle-orm";
import { boolean, check, date, foreignKey, index, jsonb, pgTable, smallint, timestamp, unique, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";
import { users } from "./identity";
import { cohorts, programmes } from "./programmes";
import { programmeEnrolments } from "./enrolments";
import { phases, rttSessions } from "./rtt";
import { assignments } from "./assignments";

export const COMPLETION_METHODS = ["auto", "admin"] as const;

export const completionRules = pgTable(
  "completion_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    programmeId: uuid("programme_id").notNull().references(() => programmes.id, { onDelete: "restrict" }),
    // NULL = every cohort of the programme.
    cohortId: uuid("cohort_id"),
    label: varchar("label", { length: 80 }).notNull(),
    closesEnrolment: boolean("closes_enrolment").notNull(),
    // AP-J default 80; 0 = attendance is not a requirement.
    minAttendancePct: smallint("min_attendance_pct").notNull().default(80),
    active: boolean("active").notNull().default(false),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ name: "completion_rules_cohort_fk", columns: [t.cohortId, t.programmeId], foreignColumns: [cohorts.id, cohorts.programmeId] }).onDelete("restrict"),
    unique("completion_rules_id_programme_uq").on(t.id, t.programmeId),
    unique("completion_rules_programme_label_uq").on(t.programmeId, t.label),
    check("completion_rules_pct_check", sql`${t.minAttendancePct} BETWEEN 0 AND 100`),
    // RTT is continuing development: a cycle never closes the RTT enrolment.
    check("completion_rules_rtt_cycle_check", sql`${t.programmeId} <> '00000000-0000-0000-0000-000000000101' OR NOT ${t.closesEnrolment}`),
  ],
);

export const completionRuleItems = pgTable(
  "completion_rule_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ruleId: uuid("rule_id").notNull(),
    programmeId: uuid("programme_id").notNull(),
    phaseId: uuid("phase_id"),
    assignmentId: uuid("assignment_id"),
    rttSessionId: uuid("rtt_session_id"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    check("completion_rule_items_one_kind", sql`num_nonnulls(${t.phaseId}, ${t.assignmentId}, ${t.rttSessionId}) = 1`),
    foreignKey({ name: "completion_rule_items_rule_fk", columns: [t.ruleId, t.programmeId], foreignColumns: [completionRules.id, completionRules.programmeId] }).onDelete("cascade"),
    foreignKey({ name: "completion_rule_items_phase_fk", columns: [t.phaseId, t.programmeId], foreignColumns: [phases.id, phases.programmeId] }).onDelete("restrict"),
    foreignKey({ name: "completion_rule_items_assignment_fk", columns: [t.assignmentId, t.programmeId], foreignColumns: [assignments.id, assignments.programmeId] }).onDelete("restrict"),
    foreignKey({ name: "completion_rule_items_session_fk", columns: [t.rttSessionId, t.programmeId], foreignColumns: [rttSessions.id, rttSessions.programmeId] }).onDelete("restrict"),
    uniqueIndex("completion_rule_items_phase_uq").on(t.ruleId, t.phaseId).where(sql`${t.phaseId} IS NOT NULL`),
    uniqueIndex("completion_rule_items_assignment_uq").on(t.ruleId, t.assignmentId).where(sql`${t.assignmentId} IS NOT NULL`),
    uniqueIndex("completion_rule_items_session_uq").on(t.ruleId, t.rttSessionId).where(sql`${t.rttSessionId} IS NOT NULL`),
    index("completion_rule_items_rule_idx").on(t.ruleId),
  ],
);

export const enrolmentCompletions = pgTable(
  "enrolment_completions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    enrolmentId: uuid("enrolment_id").notNull(),
    programmeId: uuid("programme_id").notNull(),
    // NULL: an admin's completion where no rule applies.
    ruleId: uuid("rule_id"),
    method: varchar("method", { length: 8 }).notNull(),
    // Did this record close the enrolment.
    closedEnrolment: boolean("closed_enrolment").notNull(),
    completedOn: date("completed_on", { mode: "string" })
      .notNull()
      .default(sql`(now() AT TIME ZONE 'Asia/Kolkata')::date`),
    recordedByUserId: uuid("recorded_by_user_id").references(() => users.id, { onDelete: "set null" }),
    reason: varchar("reason", { length: 240 }),
    // The figures when recorded.
    evidence: jsonb("evidence").notNull().default(sql`'{}'::jsonb`),
    // Automatic only: the requirements are no longer met since.
    lapsedAt: timestamp("lapsed_at", { withTimezone: true, mode: "date" }),
    revokedAt: timestamp("revoked_at", { withTimezone: true, mode: "date" }),
    revokedByUserId: uuid("revoked_by_user_id").references(() => users.id, { onDelete: "set null" }),
    revokeReason: varchar("revoke_reason", { length: 240 }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    check("enrolment_completions_method_check", sql`${t.method} IN ('auto', 'admin')`),
    check("enrolment_completions_auto_check", sql`${t.method} <> 'auto' OR (${t.ruleId} IS NOT NULL AND ${t.recordedByUserId} IS NULL)`),
    check("enrolment_completions_admin_reason_check", sql`${t.method} <> 'admin' OR ${t.reason} IS NOT NULL`),
    check("enrolment_completions_lapse_check", sql`${t.lapsedAt} IS NULL OR ${t.method} = 'auto'`),
    check("enrolment_completions_revoke_check", sql`(${t.revokedAt} IS NULL) = (${t.revokeReason} IS NULL)`),
    foreignKey({ name: "enrolment_completions_enrolment_fk", columns: [t.enrolmentId, t.programmeId], foreignColumns: [programmeEnrolments.id, programmeEnrolments.programmeId] }).onDelete("restrict"),
    foreignKey({ name: "enrolment_completions_rule_fk", columns: [t.ruleId, t.programmeId], foreignColumns: [completionRules.id, completionRules.programmeId] }).onDelete("restrict"),
    // No duplicate completion events: one live record per enrolment and rule (and one live rule-less admin record).
    uniqueIndex("enrolment_completions_live_uq")
      .on(t.enrolmentId, sql`coalesce(${t.ruleId}, '00000000-0000-0000-0000-000000000000'::uuid)`)
      .where(sql`${t.revokedAt} IS NULL`),
    index("enrolment_completions_enrolment_idx").on(t.enrolmentId),
  ],
);
