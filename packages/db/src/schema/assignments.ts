// Assignments and their submissions (spec 172, R6: AS-10; ADR-14), for every
// programme: an ASCEND task, an RTT capstone, a reflection, evidence of
// practice. Tracking only (BD-3): the task's text and the participant's
// answer, link or files -- no course content.
//
//   assignments                    set for a programme, or one of its cohorts,
//                                  optionally within a phase
//   assignment_submissions         ONE ROW PER ATTEMPT, keyed by enrolment: a
//                                  draft is edited, then submitted; once
//                                  submitted it never changes (_post/021).
//                                  "Changes requested" closes attempt N and
//                                  the participant starts N+1
//   assignment_submission_files    files handed in with an attempt, in the
//                                  private `documents` bucket, while it is a draft
//
// Review goes through the approvals queue (item type assignment_submission).
// A task that needs no review (requires_review false: a reflection) ends at
// submitted.
//
// A workbook task (one a workbook_releases row owns; spec 174) is answered in
// the last four columns of its attempt instead of body, link and files. On any
// other task those columns stay empty (_post/030).

import { sql } from "drizzle-orm";
import { boolean, check, date, foreignKey, index, integer, jsonb, pgTable, smallint, text, timestamp, unique, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";
import { users } from "./identity";
import { cohorts, programmes } from "./programmes";
import { programmeEnrolments } from "./enrolments";
import { phases } from "./rtt";
import { files } from "./videos";
import { workbookActivityVersions } from "./workbook";

export const ASSIGNMENT_KINDS = ["assignment", "reflection", "evidence_of_practice", "capstone"] as const;
export const SUBMISSION_STATUSES = ["draft", "submitted", "approved", "changes_requested", "rejected"] as const;

export const assignments = pgTable(
  "assignments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    programmeId: uuid("programme_id").notNull().references(() => programmes.id, { onDelete: "restrict" }),
    // NULL = every cohort of the programme.
    cohortId: uuid("cohort_id"),
    phaseId: uuid("phase_id"),
    kind: varchar("kind", { length: 24 }).notNull().default("assignment"),
    title: varchar("title", { length: 200 }).notNull(),
    instructions: text("instructions"),
    dueOn: date("due_on", { mode: "string" }),
    requiresReview: boolean("requires_review").notNull().default(true),
    requiredForCompletion: boolean("required_for_completion").notNull().default(false),
    active: boolean("active").notNull().default(true),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ name: "assignments_cohort_fk", columns: [t.cohortId, t.programmeId], foreignColumns: [cohorts.id, cohorts.programmeId] }).onDelete("restrict"),
    foreignKey({ name: "assignments_phase_fk", columns: [t.phaseId, t.programmeId], foreignColumns: [phases.id, phases.programmeId] }).onDelete("restrict"),
    unique("assignments_id_programme_uq").on(t.id, t.programmeId),
    index("assignments_programme_idx").on(t.programmeId, t.cohortId),
    check("assignments_kind_check", sql`${t.kind} IN ('assignment', 'reflection', 'evidence_of_practice', 'capstone')`),
  ],
);

export const assignmentSubmissions = pgTable(
  "assignment_submissions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    assignmentId: uuid("assignment_id").notNull(),
    programmeId: uuid("programme_id").notNull(),
    enrolmentId: uuid("enrolment_id").notNull(),
    attempt: smallint("attempt").notNull().default(1),
    status: varchar("status", { length: 20 }).notNull().default("draft"),
    body: text("body"),
    linkUrl: varchar("link_url", { length: 500 }),
    submittedAt: timestamp("submitted_at", { withTimezone: true, mode: "date" }),
    submittedByUserId: uuid("submitted_by_user_id").references(() => users.id, { onDelete: "set null" }),
    decidedAt: timestamp("decided_at", { withTimezone: true, mode: "date" }),
    decidedByUserId: uuid("decided_by_user_id").references(() => users.id, { onDelete: "set null" }),
    feedback: text("feedback"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    // Workbook tasks only: the wording she answers, her answers by block id (hers alone until she
    // submits), one more per draft change, and the key of the request that submitted them. A key on
    // a draft exists only inside the submitting transaction.
    activityVersionId: uuid("activity_version_id"),
    answers: jsonb("answers"),
    revision: integer("revision").notNull().default(0),
    submitKey: uuid("submit_key"),
  },
  (t) => [
    // The task and the enrolment are of the same programme.
    foreignKey({ name: "assignment_submissions_assignment_fk", columns: [t.assignmentId, t.programmeId], foreignColumns: [assignments.id, assignments.programmeId] }).onDelete("restrict"),
    foreignKey({ name: "assignment_submissions_enrolment_fk", columns: [t.enrolmentId, t.programmeId], foreignColumns: [programmeEnrolments.id, programmeEnrolments.programmeId] }).onDelete("restrict"),
    foreignKey({ name: "assignment_submissions_version_fk", columns: [t.activityVersionId], foreignColumns: [workbookActivityVersions.id] }).onDelete("restrict"),
    unique("assignment_submissions_submit_key_uq").on(t.submitKey),
    uniqueIndex("assignment_submissions_attempt_uq").on(t.assignmentId, t.enrolmentId, t.attempt),
    // One attempt in progress or awaiting review at a time.
    uniqueIndex("assignment_submissions_open_uq").on(t.assignmentId, t.enrolmentId).where(sql`${t.status} IN ('draft', 'submitted')`),
    index("assignment_submissions_enrolment_idx").on(t.enrolmentId),
    check("assignment_submissions_status_check", sql`${t.status} IN ('draft', 'submitted', 'approved', 'changes_requested', 'rejected')`),
    check("assignment_submissions_attempt_check", sql`${t.attempt} BETWEEN 1 AND 50`),
    check("assignment_submissions_submitted_check", sql`(${t.status} = 'draft') = (${t.submittedAt} IS NULL)`),
    check("assignment_submissions_decided_check", sql`(${t.status} IN ('approved', 'changes_requested', 'rejected')) = (${t.decidedAt} IS NOT NULL)`),
  ],
);

export const assignmentSubmissionFiles = pgTable(
  "assignment_submission_files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    submissionId: uuid("submission_id").notNull().references(() => assignmentSubmissions.id, { onDelete: "restrict" }),
    fileId: uuid("file_id").notNull().unique().references(() => files.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("assignment_submission_files_submission_idx").on(t.submissionId)],
);
