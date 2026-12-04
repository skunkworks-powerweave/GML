// Mentorship — mentors, mentor↔mentee pairings, meetings, feedback forms/responses.

import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { feedbackAudienceEnum, feedbackKindEnum, pairingStatusEnum } from "./enums";
import { teachers } from "./geography";
import { users } from "./identity";
import { programmeEnrolments } from "./enrolments";
import { videoSubmissions } from "./videos";

export const mentors = pgTable(
  "mentors",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    name: varchar("name", { length: 160 }).notNull(),
    hindiName: varchar("hindi_name", { length: 160 }), // v2 (spec 020) — SM-7: always NULLABLE
    baseLocation: varchar("base_location", { length: 80 }), // v2 (spec 020) — "Leh" / "Kargil"
    bio: text("bio"),
    expertiseAreas: jsonb("expertise_areas").$type<string[]>().default([]),
    photoUrl: text("photo_url"),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  // Resolved on every page that maps a signed-in user to their mentor record.
  // This table previously declared no indexes whatsoever.
  (t) => [
    index("mentors_user_idx").on(t.userId),
    // One mentor record per login (migration 0033), as for teachers.
    uniqueIndex("mentors_user_id_uq").on(t.userId).where(sql`${t.userId} IS NOT NULL`),
  ],
);

export const mentorPairings = pgTable(
  "mentor_pairings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    mentorId: uuid("mentor_id").notNull().references(() => mentors.id, { onDelete: "restrict" }),
    teacherId: uuid("teacher_id").notNull().references(() => teachers.id, { onDelete: "restrict" }),
    startedAt: timestamp("started_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    endedAt: timestamp("ended_at", { withTimezone: true, mode: "date" }),
    status: pairingStatusEnum("status").notNull().default("active"),
    // spec 172 (AR-04): the programme enrolment this pairing belongs to, when recorded.
    enrolmentId: uuid("enrolment_id").references(() => programmeEnrolments.id, { onDelete: "restrict" }),
    conceptNote: text("concept_note"),
    // v2 (spec 020): quarter strip + cached counters
    currentQuarter: smallint("current_quarter"),
    meetingsCount: integer("meetings_count").notNull().default(0),
    lastMeetingAt: timestamp("last_meeting_at", { withTimezone: true, mode: "date" }),
    // Commitments agreed between this mentor and mentee. Each entry carries a
    // uuid, because the toggle used to address items BY INDEX -- unstable the
    // moment anything is inserted or removed, so two mentors editing at once
    // would toggle each other's items.
    commitments: jsonb("commitments")
      .$type<
        Array<{
          id: string;
          text: string;
          who: "mentor" | "mentee";
          due: string | null;
          done: boolean;
          doneAt: string | null;
          doneBy: string | null;
        }>
      >()
      .notNull()
      .default(sql`'[]'::jsonb`),
  },
  (t) => [
    uniqueIndex("mentor_pairings_mentor_teacher_started_uq").on(t.mentorId, t.teacherId, t.startedAt),
    index("mentor_pairings_status_idx").on(t.status),
    // Spec 153 (Workflow Run 14 audit-closure MEDIUM) — index on teacherId so
    // "all pairings for teacher X" queries are an index seek, not a seqscan.
    // The teacher-detail page (/repo/teacher/[id]) and the mentee-history join
    // both look up mentor_pairings WHERE teacher_id = $1; without this index
    // the plan degrades to a seqscan once the table grows past a few hundred
    // rows. The mentorId column already gets an index via the compound unique
    // (mentor_id, teacher_id, started_at) — the leading column is mentorId
    // so a "by-teacher" lookup couldn't use that index. Migration 0018 backs
    // this declaration with a CREATE INDEX statement.
    index("mentor_pairings_teacher_idx").on(t.teacherId),
    check("mentor_pairings_quarter_check", sql`${t.currentQuarter} IS NULL OR (${t.currentQuarter} BETWEEN 1 AND 4)`),
    check("mentor_pairings_meetings_count_check", sql`${t.meetingsCount} >= 0`),
    // Migration 0027; declared so the snapshot describes the database (F107).
    check("mentor_pairings_commitments_is_array", sql`jsonb_typeof(${t.commitments}) = 'array'`),
  ],
);

export const mentorMeetings = pgTable(
  "mentor_meetings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    pairingId: uuid("pairing_id").notNull().references(() => mentorPairings.id, { onDelete: "restrict" }), // 0031: was cascade
    scheduledAt: timestamp("scheduled_at", { withTimezone: true, mode: "date" }).notNull(),
    // Free text from before spec 172; kept for an older image. duration_minutes is the typed value (AR-04).
    durationMin: text("duration_min"),
    durationMinutes: smallint("duration_minutes"),
    // scheduled -> held | missed; cancelled is kept, never deleted (spec 172, AR-05).
    status: varchar("status", { length: 16 }).notNull().default("scheduled"),
    mode: varchar("mode", { length: 16 }),
    menteePresent: boolean("mentee_present"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true, mode: "date" }),
    cancelledByUserId: uuid("cancelled_by_user_id").references(() => users.id, { onDelete: "set null" }),
    cancelReason: varchar("cancel_reason", { length: 240 }),
    notes: text("notes"),
    recordingVideoId: uuid("recording_video_id"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    index("mentor_meetings_pairing_idx").on(t.pairingId, t.scheduledAt),
    // 0050: a real FK at last; a recording that is deleted leaves the meeting.
    foreignKey({ name: "mentor_meetings_recording_fk", columns: [t.recordingVideoId], foreignColumns: [videoSubmissions.id] }).onDelete("set null"),
    check("mentor_meetings_status_check", sql`${t.status} IN ('scheduled', 'held', 'missed', 'cancelled')`),
    check("mentor_meetings_mode_check", sql`${t.mode} IS NULL OR ${t.mode} IN ('in_person', 'phone', 'video')`),
    check("mentor_meetings_duration_check", sql`${t.durationMinutes} IS NULL OR ${t.durationMinutes} BETWEEN 1 AND 600`),
    check("mentor_meetings_cancel_check", sql`(${t.status} = 'cancelled') = (${t.cancelledAt} IS NOT NULL)`),
  ],
);

export const feedbackForms = pgTable(
  "feedback_forms",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: feedbackKindEnum("kind").notNull(),
    audience: feedbackAudienceEnum("audience").notNull(),
    schema: jsonb("schema").$type<unknown>().notNull(),
    version: text("version").notNull().default("1"),
    active: boolean("active").notNull().default(true),
  },
  (t) => [uniqueIndex("feedback_forms_kind_audience_version_uq").on(t.kind, t.audience, t.version)],
);

export const feedbackResponses = pgTable(
  "feedback_responses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    formId: uuid("form_id").notNull().references(() => feedbackForms.id, { onDelete: "restrict" }),
    pairingId: uuid("pairing_id").notNull().references(() => mentorPairings.id, { onDelete: "restrict" }), // 0031: was cascade
    respondentUserId: uuid("respondent_user_id").references(() => users.id, { onDelete: "set null" }),
    responses: jsonb("responses").$type<Record<string, unknown>>().notNull(),
    submittedAt: timestamp("submitted_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("feedback_responses_pairing_idx").on(t.pairingId)],
);

export type Mentor = typeof mentors.$inferSelect;
export type MentorPairing = typeof mentorPairings.$inferSelect;
export type MentorMeeting = typeof mentorMeetings.$inferSelect;
export type FeedbackForm = typeof feedbackForms.$inferSelect;
export type FeedbackResponse = typeof feedbackResponses.$inferSelect;
