// ASCEND monitoring, evaluation and learning (MEL): the digital consent record,
// the versioned instruments and the baseline / endline questionnaire.
//
//   mel_instruments            the exact text of a form version (consent v2,
//                              questionnaire v1) and its SHA-256, written once.
//                              A submission points at the version it was shown
//   ascend_consent_submissions the evidence of one digital consent: what was
//                              shown (instrument), what was declared (Part A),
//                              each acknowledgement, who typed what, where,
//                              when. One row per consent_documents row of
//                              source 'digital'; immutable (_post/029),
//                              redacted only by the erasure of its consent
//   ascend_survey_windows      per cohort and kind: is the questionnaire open
//   ascend_survey_responses    one row per enrolment and kind; a draft is
//                              edited, a submitted one never changes (_post/029)
//   ascend_survey_answers      question id -> 1..5, one row each
//
// The consent LIFECYCLE (received, verified, rejected, withdrawn, erased) stays
// in consent_documents, the one source of truth for consent status.

import { sql } from "drizzle-orm";
import { check, date, foreignKey, index, jsonb, pgTable, primaryKey, smallint, timestamp, unique, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";
import { users } from "./identity";
import { cohorts } from "./programmes";
import { programmeEnrolments } from "./enrolments";
import { ascendParticipants, consentDocuments } from "./ascend";

export const MEL_INSTRUMENT_KINDS = ["consent", "questionnaire"] as const;
export const SURVEY_KINDS = ["baseline", "endline"] as const;
export const SURVEY_STATUSES = ["draft", "submitted"] as const;
export const SURVEY_WINDOW_STATUSES = ["open", "closed"] as const;
/** What consent a participant must hold before a questionnaire opens for her (per window). */
export const SURVEY_CONSENT_REQUIREMENTS = ["received", "verified"] as const;
export const CONSENT_SOURCES = ["upload", "digital"] as const;

export const melInstruments = pgTable(
  "mel_instruments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: varchar("kind", { length: 16 }).notNull(),
    version: varchar("version", { length: 48 }).notNull(),
    contentSha256: varchar("content_sha256", { length: 64 }).notNull(),
    content: jsonb("content").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    unique("mel_instruments_kind_version_uq").on(t.kind, t.version),
    check("mel_instruments_kind_check", sql`${t.kind} IN ('consent', 'questionnaire')`),
    check("mel_instruments_sha_check", sql`${t.contentSha256} ~ '^[0-9a-f]{64}$'`),
  ],
);

export const ascendConsentSubmissions = pgTable(
  "ascend_consent_submissions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    consentDocumentId: uuid("consent_document_id")
      .notNull()
      .unique()
      .references(() => consentDocuments.id, { onDelete: "restrict" }),
    participantId: uuid("participant_id")
      .notNull()
      .references(() => ascendParticipants.id, { onDelete: "restrict" }),
    instrumentId: uuid("instrument_id")
      .notNull()
      .references(() => melInstruments.id, { onDelete: "restrict" }),
    // The personal payload: NULL only once the consent is erased and this row redacted (redacted_at).
    partA: jsonb("part_a"),
    acknowledgements: jsonb("acknowledgements"),
    signerName: varchar("signer_name", { length: 160 }),
    place: varchar("place", { length: 160 }),
    signedOn: date("signed_on", { mode: "string" }).notNull(),
    method: varchar("method", { length: 32 }).notNull().default("typed_acknowledgement"),
    submittedByUserId: uuid("submitted_by_user_id").references(() => users.id, { onDelete: "set null" }),
    submittedAt: timestamp("submitted_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    redactedAt: timestamp("redacted_at", { withTimezone: true, mode: "date" }),
  },
  (t) => [
    index("ascend_consent_submissions_participant_idx").on(t.participantId),
    check("ascend_consent_submissions_method_check", sql`${t.method} IN ('typed_acknowledgement')`),
    check(
      "ascend_consent_submissions_payload_check",
      sql`${t.redactedAt} IS NOT NULL OR (${t.partA} IS NOT NULL AND ${t.acknowledgements} IS NOT NULL AND ${t.signerName} IS NOT NULL AND ${t.place} IS NOT NULL)`,
    ),
  ],
);

export const ascendSurveyWindows = pgTable(
  "ascend_survey_windows",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    programmeId: uuid("programme_id").notNull(),
    cohortId: uuid("cohort_id").notNull(),
    kind: varchar("kind", { length: 12 }).notNull(),
    status: varchar("status", { length: 8 }).notNull().default("closed"),
    opensAt: timestamp("opens_at", { withTimezone: true, mode: "date" }),
    closesAt: timestamp("closes_at", { withTimezone: true, mode: "date" }),
    requiresConsent: varchar("requires_consent", { length: 8 }).notNull().default("received"),
    updatedByUserId: uuid("updated_by_user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ name: "ascend_survey_windows_cohort_fk", columns: [t.cohortId, t.programmeId], foreignColumns: [cohorts.id, cohorts.programmeId] }).onDelete("restrict"),
    uniqueIndex("ascend_survey_windows_cohort_kind_uq").on(t.cohortId, t.kind),
    check("ascend_survey_windows_programme_check", sql`${t.programmeId} = '00000000-0000-0000-0000-000000000102'`),
    check("ascend_survey_windows_kind_check", sql`${t.kind} IN ('baseline', 'endline')`),
    check("ascend_survey_windows_status_check", sql`${t.status} IN ('open', 'closed')`),
    check("ascend_survey_windows_consent_check", sql`${t.requiresConsent} IN ('received', 'verified')`),
    check("ascend_survey_windows_dates_check", sql`${t.opensAt} IS NULL OR ${t.closesAt} IS NULL OR ${t.closesAt} > ${t.opensAt}`),
  ],
);

export const ascendSurveyResponses = pgTable(
  "ascend_survey_responses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    programmeId: uuid("programme_id").notNull(),
    enrolmentId: uuid("enrolment_id").notNull(),
    kind: varchar("kind", { length: 12 }).notNull(),
    instrumentId: uuid("instrument_id")
      .notNull()
      .references(() => melInstruments.id, { onDelete: "restrict" }),
    status: varchar("status", { length: 12 }).notNull().default("draft"),
    submittedAt: timestamp("submitted_at", { withTimezone: true, mode: "date" }),
    submittedByUserId: uuid("submitted_by_user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    // The enrolment is of the programme. The participant and the cohort are the enrolment's: read through it, never copied, so they cannot drift.
    foreignKey({ name: "ascend_survey_responses_enrolment_fk", columns: [t.enrolmentId, t.programmeId], foreignColumns: [programmeEnrolments.id, programmeEnrolments.programmeId] }).onDelete("restrict"),
    // One response per enrolment and kind: a refresh, a second tab or a double click cannot make two.
    uniqueIndex("ascend_survey_responses_enrolment_kind_uq").on(t.enrolmentId, t.kind),
    index("ascend_survey_responses_kind_status_idx").on(t.kind, t.status),
    check("ascend_survey_responses_programme_check", sql`${t.programmeId} = '00000000-0000-0000-0000-000000000102'`),
    check("ascend_survey_responses_kind_check", sql`${t.kind} IN ('baseline', 'endline')`),
    check("ascend_survey_responses_status_check", sql`${t.status} IN ('draft', 'submitted')`),
    check("ascend_survey_responses_submitted_check", sql`(${t.status} = 'submitted') = (${t.submittedAt} IS NOT NULL)`),
  ],
);

export const ascendSurveyAnswers = pgTable(
  "ascend_survey_answers",
  {
    responseId: uuid("response_id")
      .notNull()
      .references(() => ascendSurveyResponses.id, { onDelete: "restrict" }),
    questionId: varchar("question_id", { length: 4 }).notNull(),
    value: smallint("value").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: "ascend_survey_answers_pk", columns: [t.responseId, t.questionId] }),
    check("ascend_survey_answers_question_check", sql`${t.questionId} ~ '^Q([1-9]|1[0-5])$'`),
    check("ascend_survey_answers_value_check", sql`${t.value} BETWEEN 1 AND 5`),
  ],
);
