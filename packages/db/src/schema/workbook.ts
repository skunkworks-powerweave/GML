// The ASCEND workbook (spec 174; plan E1). Learning content for one programme,
// opened to a cohort, and what its people do with it.
//
//   workbook_modules, workbook_activities   the permanent identity of the content
//   workbook_activity_versions              the exact wording at a moment: one
//                                           draft per activity, a published one
//                                           never changes
//   workbook_version_media                  which media a version uses
//   workbook_releases                       a cohort's own edition of one activity:
//                                           it pins the version, the order and the
//                                           way of finishing
//   learning_media                          rights, captions and the offline
//                                           permission of a video, file, text or
//                                           link (both programmes)
//   workbook_progress                       one row per enrolment and activity
//   workbook_notes, workbook_saved_copies   PRIVATE: the author only. No staff page,
//                                           report, export, log or audit row may
//                                           read them
//
// Answers GML may read are NOT here: they are in assignment_submissions.answers.
// Nothing is stored in both places, and one never becomes the other.
//
// The rules are in _post/030. The size of a note, a saved copy and an answer is
// one of them and not a CHECK: a failed CHECK puts the row's text in its error
// detail, and so in a log. The shape of `definition` is checked by the
// application (packages/shared/src/workbook).

import { sql } from "drizzle-orm";
import { boolean, check, date, foreignKey, index, integer, jsonb, pgTable, primaryKey, smallint, text, timestamp, unique, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";
import { users } from "./identity";
import { cohorts, programmes } from "./programmes";
import { programmeEnrolments } from "./enrolments";
import { phases } from "./rtt";
import { files, videoSubmissions } from "./videos";
import { assignments, assignmentSubmissions } from "./assignments";

/** confirm: no task. submit: a task without review. approve: a task with review. */
export const WORKBOOK_DONE_POLICIES = ["confirm", "submit", "approve"] as const;
/** When an activity belongs to its session; NULL = the workbook does not say. */
export const WORKBOOK_SESSION_PHASES = ["before", "in", "after"] as const;
export const LEARNING_MEDIA_KINDS = ["video", "file", "text", "link"] as const;
export const MEDIA_RIGHTS_STATUSES = ["pending", "approved", "withdrawn"] as const;
export const SAVED_COPY_KINDS = ["note", "answers"] as const;
/** The five ways work stops being the current version (plan F8). */
export const SAVED_COPY_REASONS = ["note_conflict", "draft_conflict", "second_submission", "hidden_answer", "version_move"] as const;

const stamps = {
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
};

export const workbookModules = pgTable(
  "workbook_modules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    programmeId: uuid("programme_id").notNull().references(() => programmes.id, { onDelete: "restrict" }),
    // The cycle, when the module belongs to one.
    phaseId: uuid("phase_id"),
    code: varchar("code", { length: 24 }).notNull(),
    position: smallint("position").notNull().default(0),
    // { title: Text, outcomes: Text[] }
    content: jsonb("content").notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true, mode: "date" }),
    ...stamps,
  },
  (t) => [
    foreignKey({ name: "workbook_modules_phase_fk", columns: [t.phaseId, t.programmeId], foreignColumns: [phases.id, phases.programmeId] }).onDelete("restrict"),
    unique("workbook_modules_programme_code_uq").on(t.programmeId, t.code),
    unique("workbook_modules_id_programme_uq").on(t.id, t.programmeId),
    check("workbook_modules_content_check", sql`jsonb_typeof(${t.content}) = 'object'`),
  ],
);

export const workbookActivities = pgTable(
  "workbook_activities",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    programmeId: uuid("programme_id").notNull(),
    moduleId: uuid("module_id").notNull(),
    code: varchar("code", { length: 24 }).notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true, mode: "date" }),
    // What a new release is offered. A release keeps its own values.
    position: smallint("position").notNull().default(0),
    sessionPhase: varchar("session_phase", { length: 8 }),
    minutes: smallint("minutes"),
    required: boolean("required").notNull().default(true),
    donePolicy: varchar("done_policy", { length: 8 }).notNull(),
    ...stamps,
  },
  (t) => [
    foreignKey({ name: "workbook_activities_module_fk", columns: [t.moduleId, t.programmeId], foreignColumns: [workbookModules.id, workbookModules.programmeId] }).onDelete("restrict"),
    unique("workbook_activities_module_code_uq").on(t.moduleId, t.code),
    unique("workbook_activities_id_programme_uq").on(t.id, t.programmeId),
    check("workbook_activities_phase_check", sql`${t.sessionPhase} IN ('before', 'in', 'after')`),
    check("workbook_activities_policy_check", sql`${t.donePolicy} IN ('confirm', 'submit', 'approve')`),
    check("workbook_activities_minutes_check", sql`${t.minutes} > 0`),
  ],
);

export const workbookActivityVersions = pgTable(
  "workbook_activity_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    activityId: uuid("activity_id").notNull(),
    versionNo: integer("version_no").notNull(),
    definition: jsonb("definition").notNull(),
    schemaNo: smallint("schema_no").notNull().default(1),
    contentSha256: varchar("content_sha256", { length: 64 }),
    note: varchar("note", { length: 500 }),
    // NULL = draft.
    publishedAt: timestamp("published_at", { withTimezone: true, mode: "date" }),
    publishedByUserId: uuid("published_by_user_id").references(() => users.id, { onDelete: "set null" }),
    ...stamps,
  },
  (t) => [
    // Named here: the generated names are longer than Postgres keeps.
    foreignKey({ name: "workbook_activity_versions_activity_fk", columns: [t.activityId], foreignColumns: [workbookActivities.id] }).onDelete("restrict"),
    unique("workbook_activity_versions_activity_no_uq").on(t.activityId, t.versionNo),
    // Target of composite FKs that keep a child's version inside its activity.
    unique("workbook_activity_versions_id_activity_uq").on(t.id, t.activityId),
    uniqueIndex("workbook_activity_versions_draft_uq").on(t.activityId).where(sql`${t.publishedAt} IS NULL`),
    check("workbook_activity_versions_no_check", sql`${t.versionNo} >= 1 AND ${t.schemaNo} >= 1`),
    check("workbook_activity_versions_definition_check", sql`jsonb_typeof(${t.definition}) = 'object' AND octet_length(${t.definition}::text) <= 2097152`),
    check("workbook_activity_versions_sha_check", sql`${t.contentSha256} ~ '^[0-9a-f]{64}$'`),
    check("workbook_activity_versions_published_check", sql`${t.publishedAt} IS NULL OR ${t.contentSha256} IS NOT NULL`),
  ],
);

export const learningMedia = pgTable(
  "learning_media",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: varchar("kind", { length: 8 }).notNull(),
    // One rights record per video or file, for ever: a withdrawn one cannot be approved again under a second record.
    videoSubmissionId: uuid("video_submission_id").unique().references(() => videoSubmissions.id, { onDelete: "restrict" }),
    fileId: uuid("file_id").unique().references(() => files.id, { onDelete: "restrict" }),
    // Of a video: the file the phone app downloads (kind video_offline). The worker makes it; null until then.
    offlineFileId: uuid("offline_file_id").unique().references(() => files.id, { onDelete: "restrict" }),
    title: varchar("title", { length: 200 }).notNull(),
    attribution: varchar("attribution", { length: 500 }),
    licence: varchar("licence", { length: 200 }),
    rightsStatus: varchar("rights_status", { length: 12 }).notNull().default("pending"),
    rightsNote: text("rights_note"),
    offlineAllowed: boolean("offline_allowed").notNull().default(false),
    // By language: captions and transcript { en, hi?, bo? }; chapters is a list.
    captions: jsonb("captions"),
    chapters: jsonb("chapters"),
    transcript: jsonb("transcript"),
    withdrawnAt: timestamp("withdrawn_at", { withTimezone: true, mode: "date" }),
    withdrawnReason: varchar("withdrawn_reason", { length: 240 }),
    ...stamps,
  },
  (t) => [
    check("learning_media_kind_check", sql`${t.kind} IN ('video', 'file', 'text', 'link')`),
    check("learning_media_source_check", sql`(${t.kind} = 'video') = (${t.videoSubmissionId} IS NOT NULL) AND (${t.kind} = 'file') = (${t.fileId} IS NOT NULL)`),
    check("learning_media_rights_check", sql`${t.rightsStatus} IN ('pending', 'approved', 'withdrawn')`),
    check("learning_media_withdrawn_check", sql`(${t.rightsStatus} = 'withdrawn') = (${t.withdrawnAt} IS NOT NULL) AND (${t.withdrawnAt} IS NULL) = (${t.withdrawnReason} IS NULL)`),
    // Withdrawn, a record never changes again (_post/030), so it lets go of the file in that same step.
    check("learning_media_offline_file_check", sql`${t.offlineFileId} IS NULL OR (${t.kind} = 'video' AND ${t.rightsStatus} <> 'withdrawn')`),
    check("learning_media_offline_check", sql`NOT ${t.offlineAllowed} OR ${t.rightsStatus} = 'approved'`),
    check("learning_media_captions_check", sql`jsonb_typeof(${t.captions}) = 'object' AND jsonb_typeof(${t.transcript}) = 'object' AND jsonb_typeof(${t.chapters}) = 'array'`),
  ],
);

export const workbookVersionMedia = pgTable(
  "workbook_version_media",
  {
    versionId: uuid("version_id").notNull(),
    mediaId: uuid("media_id").notNull(),
  },
  (t) => [
    primaryKey({ name: "workbook_version_media_pk", columns: [t.versionId, t.mediaId] }),
    foreignKey({ name: "workbook_version_media_version_fk", columns: [t.versionId], foreignColumns: [workbookActivityVersions.id] }).onDelete("restrict"),
    foreignKey({ name: "workbook_version_media_media_fk", columns: [t.mediaId], foreignColumns: [learningMedia.id] }).onDelete("restrict"),
    index("workbook_version_media_media_idx").on(t.mediaId),
  ],
);

export const workbookReleases = pgTable(
  "workbook_releases",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    programmeId: uuid("programme_id").notNull(),
    activityId: uuid("activity_id").notNull(),
    cohortId: uuid("cohort_id").notNull(),
    versionId: uuid("version_id").notNull(),
    position: smallint("position").notNull().default(0),
    required: boolean("required").notNull().default(true),
    sessionPhase: varchar("session_phase", { length: 8 }),
    donePolicy: varchar("done_policy", { length: 8 }).notNull(),
    opensAt: timestamp("opens_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    dueOn: date("due_on", { mode: "string" }),
    // The task people hand their answers in to (submit and approve only). It has no other use (_post/030).
    assignmentId: uuid("assignment_id"),
    stoppedAt: timestamp("stopped_at", { withTimezone: true, mode: "date" }),
    ...stamps,
  },
  (t) => [
    foreignKey({ name: "workbook_releases_activity_fk", columns: [t.activityId, t.programmeId], foreignColumns: [workbookActivities.id, workbookActivities.programmeId] }).onDelete("restrict"),
    foreignKey({ name: "workbook_releases_cohort_fk", columns: [t.cohortId, t.programmeId], foreignColumns: [cohorts.id, cohorts.programmeId] }).onDelete("restrict"),
    foreignKey({ name: "workbook_releases_version_fk", columns: [t.versionId, t.activityId], foreignColumns: [workbookActivityVersions.id, workbookActivityVersions.activityId] }).onDelete("restrict"),
    foreignKey({ name: "workbook_releases_assignment_fk", columns: [t.assignmentId, t.programmeId], foreignColumns: [assignments.id, assignments.programmeId] }).onDelete("restrict"),
    unique("workbook_releases_activity_cohort_uq").on(t.activityId, t.cohortId),
    unique("workbook_releases_assignment_uq").on(t.assignmentId),
    index("workbook_releases_cohort_idx").on(t.cohortId, t.opensAt),
    check("workbook_releases_phase_check", sql`${t.sessionPhase} IN ('before', 'in', 'after')`),
    check("workbook_releases_policy_check", sql`${t.donePolicy} IN ('confirm', 'submit', 'approve')`),
    check("workbook_releases_assignment_check", sql`(${t.donePolicy} = 'confirm') = (${t.assignmentId} IS NULL)`),
  ],
);

export const workbookProgress = pgTable(
  "workbook_progress",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    programmeId: uuid("programme_id").notNull(),
    enrolmentId: uuid("enrolment_id").notNull(),
    activityId: uuid("activity_id").notNull(),
    // The version she works on: hers from the start, whatever the release pins later.
    versionId: uuid("version_id"),
    // Ids of passed parts and ticked blocks, used as a set; it only grows.
    parts: jsonb("parts").notNull().default(sql`'[]'::jsonb`),
    resume: jsonb("resume").notNull().default(sql`'{}'::jsonb`),
    revision: integer("revision").notNull().default(1),
    startedAt: timestamp("started_at", { withTimezone: true, mode: "date" }),
    doneAt: timestamp("done_at", { withTimezone: true, mode: "date" }),
    exemptAt: timestamp("exempt_at", { withTimezone: true, mode: "date" }),
    exemptByUserId: uuid("exempt_by_user_id").references(() => users.id, { onDelete: "set null" }),
    exemptReason: varchar("exempt_reason", { length: 240 }),
    ...stamps,
  },
  (t) => [
    foreignKey({ name: "workbook_progress_enrolment_fk", columns: [t.enrolmentId, t.programmeId], foreignColumns: [programmeEnrolments.id, programmeEnrolments.programmeId] }).onDelete("restrict"),
    foreignKey({ name: "workbook_progress_activity_fk", columns: [t.activityId, t.programmeId], foreignColumns: [workbookActivities.id, workbookActivities.programmeId] }).onDelete("restrict"),
    foreignKey({ name: "workbook_progress_version_fk", columns: [t.versionId, t.activityId], foreignColumns: [workbookActivityVersions.id, workbookActivityVersions.activityId] }).onDelete("restrict"),
    unique("workbook_progress_enrolment_activity_uq").on(t.enrolmentId, t.activityId),
    check("workbook_progress_shape_check", sql`jsonb_typeof(${t.parts}) = 'array' AND jsonb_typeof(${t.resume}) = 'object' AND octet_length(${t.parts}::text) + octet_length(${t.resume}::text) <= 65536`),
    // Only an exempted person has a row without a start, and nothing is on it.
    check(
      "workbook_progress_start_check",
      sql`CASE WHEN ${t.startedAt} IS NULL THEN ${t.versionId} IS NULL AND ${t.parts} = '[]'::jsonb AND ${t.resume} = '{}'::jsonb AND ${t.doneAt} IS NULL ELSE ${t.versionId} IS NOT NULL END`,
    ),
    // A lifted exemption leaves nobody's name behind.
    check("workbook_progress_exempt_check", sql`(${t.exemptAt} IS NULL) = (${t.exemptReason} IS NULL) AND (${t.exemptByUserId} IS NULL OR ${t.exemptAt} IS NOT NULL)`),
  ],
);

export const WORKBOOK_REVIEW_KINDS = ["reviewed", "acknowledged"] as const;

// Spec 175: "somebody of the programme has looked at this". Not a decision: assignment_submissions.status is an
// approval and stays as it is, and "done" never depends on a row here. `reviewed` is about one submission;
// `acknowledged` is about a completion whose text is private, so it has no submission and no comment. Guards: _post/033.
export const workbookReviews = pgTable(
  "workbook_reviews",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    programmeId: uuid("programme_id").notNull(),
    enrolmentId: uuid("enrolment_id").notNull(),
    activityId: uuid("activity_id").notNull(),
    kind: varchar("kind", { length: 12 }).notNull(),
    submissionId: uuid("submission_id").references(() => assignmentSubmissions.id, { onDelete: "restrict" }),
    // Words for the participant.
    comment: varchar("comment", { length: 2000 }),
    reviewerUserId: uuid("reviewer_user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ name: "workbook_reviews_enrolment_fk", columns: [t.enrolmentId, t.programmeId], foreignColumns: [programmeEnrolments.id, programmeEnrolments.programmeId] }).onDelete("restrict"),
    foreignKey({ name: "workbook_reviews_activity_fk", columns: [t.activityId, t.programmeId], foreignColumns: [workbookActivities.id, workbookActivities.programmeId] }).onDelete("restrict"),
    unique("workbook_reviews_submission_uq").on(t.submissionId),
    uniqueIndex("workbook_reviews_acknowledged_uq").on(t.enrolmentId, t.activityId).where(sql`${t.kind} = 'acknowledged'`),
    index("workbook_reviews_enrolment_idx").on(t.enrolmentId),
    check("workbook_reviews_kind_check", sql`CASE ${t.kind} WHEN 'reviewed' THEN ${t.submissionId} IS NOT NULL WHEN 'acknowledged' THEN ${t.submissionId} IS NULL AND ${t.comment} IS NULL ELSE false END`),
    check("workbook_reviews_comment_check", sql`${t.comment} <> '' AND ${t.comment} = btrim(${t.comment})`),
  ],
);

export const workbookNotes = pgTable(
  "workbook_notes",
  {
    // Made by the client, so a repeated request is the same note.
    id: uuid("id").primaryKey(),
    // The author. Removing the login removes her private text.
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    programmeId: uuid("programme_id").notNull(),
    enrolmentId: uuid("enrolment_id").notNull(),
    activityId: uuid("activity_id").notNull(),
    versionId: uuid("version_id").notNull(),
    blockId: varchar("block_id", { length: 40 }).notNull(),
    body: text("body").notNull(),
    revision: integer("revision").notNull().default(1),
    // Deleted: the text is gone, the row stays so that her other devices learn of it.
    deletedAt: timestamp("deleted_at", { withTimezone: true, mode: "date" }),
    ...stamps,
  },
  (t) => [
    foreignKey({ name: "workbook_notes_enrolment_fk", columns: [t.enrolmentId, t.programmeId], foreignColumns: [programmeEnrolments.id, programmeEnrolments.programmeId] }).onDelete("restrict"),
    foreignKey({ name: "workbook_notes_activity_fk", columns: [t.activityId, t.programmeId], foreignColumns: [workbookActivities.id, workbookActivities.programmeId] }).onDelete("restrict"),
    foreignKey({ name: "workbook_notes_version_fk", columns: [t.versionId, t.activityId], foreignColumns: [workbookActivityVersions.id, workbookActivityVersions.activityId] }).onDelete("restrict"),
    // One current note per author and question. The author is in it because a participant can be given another
    // login: her old login's note is hidden from the new one and must not stand in its way.
    uniqueIndex("workbook_notes_current_uq").on(t.enrolmentId, t.activityId, t.blockId, t.userId).where(sql`${t.deletedAt} IS NULL`),
    index("workbook_notes_user_idx").on(t.userId, t.updatedAt),
  ],
);

export const workbookSavedCopies = pgTable(
  "workbook_saved_copies",
  {
    // Made by the client, like a note's.
    id: uuid("id").primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    programmeId: uuid("programme_id").notNull(),
    enrolmentId: uuid("enrolment_id").notNull(),
    activityId: uuid("activity_id").notNull(),
    versionId: uuid("version_id").notNull(),
    // NULL: answers to several questions, kept together.
    blockId: varchar("block_id", { length: 40 }),
    kind: varchar("kind", { length: 8 }).notNull(),
    reason: varchar("reason", { length: 20 }).notNull(),
    // Deleting a copy empties this to {} and sets resolved_at.
    payload: jsonb("payload").notNull(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true, mode: "date" }),
    ...stamps,
  },
  (t) => [
    foreignKey({ name: "workbook_saved_copies_enrolment_fk", columns: [t.enrolmentId, t.programmeId], foreignColumns: [programmeEnrolments.id, programmeEnrolments.programmeId] }).onDelete("restrict"),
    foreignKey({ name: "workbook_saved_copies_activity_fk", columns: [t.activityId, t.programmeId], foreignColumns: [workbookActivities.id, workbookActivities.programmeId] }).onDelete("restrict"),
    foreignKey({ name: "workbook_saved_copies_version_fk", columns: [t.versionId, t.activityId], foreignColumns: [workbookActivityVersions.id, workbookActivityVersions.activityId] }).onDelete("restrict"),
    index("workbook_saved_copies_user_idx").on(t.userId, t.createdAt),
    check("workbook_saved_copies_kind_check", sql`${t.kind} IN ('note', 'answers') AND (${t.kind} = 'answers' OR ${t.blockId} IS NOT NULL)`),
    check("workbook_saved_copies_reason_check", sql`${t.reason} IN ('note_conflict', 'draft_conflict', 'second_submission', 'hidden_answer', 'version_move')`),
  ],
);
