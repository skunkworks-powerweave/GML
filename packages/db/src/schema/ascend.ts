// ASCEND, the education-leaders programme (spec 172, R5: AS-01; ADR-16, ADR-17).
//
//   designations         a reference list of professional positions (Principal,
//                        ZEO, ...). A description of the person, never a
//                        permission (D.2; tests/governance/test_184)
//   ascend_participants  a leader's profile. A login is optional: a profile
//                        can be imported and enrolled before its person has an
//                        email (BQ-22). Linked to a users row once one exists
//   consent_documents    the consent form a participant gave, stored as a
//                        private file and only ever served through
//                        /api/documents (AS-03)
//   ascend_sign_in_codes a one-time code that lets one participant choose the
//                        password of the linked login, kept as a slow hash
//                        (spec 175). Guards: _post/033
//
// The workbook's content and private notes are in ./workbook.ts (BD-3b, spec
// 174). Sessions, attendance, enrolments and phases are the shared ones.
//
// Where a leader works is one of three shapes (ascend_participants_institution_shape):
// a school on the roster, a named institution (a DIET, an office), or none
// ("na"). The zone, district and State are stored too, for a leader with no
// school (a ZEO attached to a zone); composite FKs keep them consistent with
// each other and with the school.

import { sql } from "drizzle-orm";
import { boolean, check, foreignKey, index, integer, pgTable, smallint, timestamp, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";
import { districts, schools, states, zones } from "./geography";
import { users } from "./identity";
import { programmes } from "./programmes";
import { files } from "./videos";

/** The ASCEND programme row, added by migration 0048 (as RTT's is by 0045). */
export const ASCEND_PROGRAMME_ID = "00000000-0000-0000-0000-000000000102";

export const INSTITUTION_KINDS = ["school", "institution", "na"] as const;
export const TRAINING_LANGUAGES = ["en", "hi"] as const;
export const CONSENT_STATUSES = ["received", "verified", "rejected", "superseded", "withdrawn", "erased"] as const;

export const designations = pgTable("designations", {
  id: uuid("id").primaryKey().defaultRandom(),
  label: varchar("label", { length: 80 }).notNull().unique(),
  sequence: integer("sequence").notNull().default(0),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

export const ascendParticipants = pgTable(
  "ascend_participants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "restrict" }),
    fullName: varchar("full_name", { length: 160 }).notNull(),
    hindiName: varchar("hindi_name", { length: 160 }),
    phone: varchar("phone", { length: 32 }),
    institutionKind: varchar("institution_kind", { length: 16 }).notNull(),
    schoolId: uuid("school_id"),
    institutionName: varchar("institution_name", { length: 160 }),
    zoneId: uuid("zone_id"),
    districtId: uuid("district_id"),
    stateId: uuid("state_id").references(() => states.id, { onDelete: "restrict" }),
    designationId: uuid("designation_id").references(() => designations.id, { onDelete: "restrict" }),
    designationDetail: varchar("designation_detail", { length: 120 }),
    // AP-H: the designation as she writes it; _post/023 carried each listed label over.
    designation: varchar("designation", { length: 120 }),
    roleJoinedYear: smallint("role_joined_year"),
    expectedRetirementYear: smallint("expected_retirement_year"),
    leadershipYears: smallint("leadership_years"),
    preferredTrainingLanguage: varchar("preferred_training_language", { length: 2 }),
    // Spec 175: the username, such as river-482. An identifier, never a secret; it never changes and is never given again (_post/033).
    accessId: varchar("access_id", { length: 20 }).unique("ascend_participants_access_id_uq"),
    photoFileId: uuid("photo_file_id").unique("ascend_participants_photo_uq").references(() => files.id, { onDelete: "restrict" }),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("ascend_participants_user_uq").on(t.userId).where(sql`${t.userId} IS NOT NULL`),
    // The school is in the zone, the zone in the district, the district in the State.
    foreignKey({ name: "ascend_participants_school_fk", columns: [t.schoolId, t.zoneId], foreignColumns: [schools.id, schools.zoneId] }).onDelete("restrict"),
    foreignKey({ name: "ascend_participants_zone_fk", columns: [t.zoneId, t.districtId], foreignColumns: [zones.id, zones.districtId] }).onDelete("restrict"),
    foreignKey({ name: "ascend_participants_district_fk", columns: [t.districtId, t.stateId], foreignColumns: [districts.id, districts.stateId] }).onDelete("restrict"),
    index("ascend_participants_district_idx").on(t.districtId),
    check(
      "ascend_participants_institution_shape",
      sql`(${t.institutionKind} = 'school' AND ${t.schoolId} IS NOT NULL AND ${t.zoneId} IS NOT NULL AND ${t.institutionName} IS NULL)
       OR (${t.institutionKind} = 'institution' AND ${t.schoolId} IS NULL AND ${t.institutionName} IS NOT NULL)
       OR (${t.institutionKind} = 'na' AND ${t.schoolId} IS NULL AND ${t.institutionName} IS NULL)`,
    ),
    // A zone needs its district, a district its State, so the composite FKs above always apply.
    check("ascend_participants_place_check", sql`(${t.zoneId} IS NULL OR ${t.districtId} IS NOT NULL) AND (${t.districtId} IS NULL OR ${t.stateId} IS NOT NULL)`),
    check(
      "ascend_participants_years_check",
      sql`(${t.roleJoinedYear} IS NULL OR ${t.roleJoinedYear} BETWEEN 1950 AND 2100)
      AND (${t.expectedRetirementYear} IS NULL OR ${t.expectedRetirementYear} BETWEEN 1950 AND 2100)
      AND (${t.roleJoinedYear} IS NULL OR ${t.expectedRetirementYear} IS NULL OR ${t.expectedRetirementYear} >= ${t.roleJoinedYear})
      AND (${t.leadershipYears} IS NULL OR ${t.leadershipYears} BETWEEN 0 AND 60)`,
    ),
    check("ascend_participants_language_check", sql`${t.preferredTrainingLanguage} IS NULL OR ${t.preferredTrainingLanguage} IN ('en', 'hi')`),
    check("ascend_participants_access_id_check", sql`${t.accessId} ~ '^[a-z]{3,10}-[0-9]{3}$'`),
    check("ascend_participants_kind_check", sql`${t.institutionKind} IN ('school', 'institution', 'na')`),
    check(
      "ascend_participants_designation_check",
      sql`${t.designation} IS NULL OR (char_length(${t.designation}) BETWEEN 1 AND 120 AND ${t.designation} = btrim(${t.designation}))`,
    ),
  ],
);

export const SIGN_IN_CODE_PURPOSES = ["first", "renewal"] as const;

export const ascendSignInCodes = pgTable(
  "ascend_sign_in_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    participantId: uuid("participant_id").notNull().references(() => ascendParticipants.id, { onDelete: "restrict" }),
    // The login it was issued for: a code never opens another login that was linked later.
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
    purpose: varchar("purpose", { length: 8 }).notNull(),
    codeHash: varchar("code_hash", { length: 200 }).notNull(),
    issuedByUserId: uuid("issued_by_user_id").references(() => users.id, { onDelete: "set null" }),
    issuedAt: timestamp("issued_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
    // One request holds the code while the sign-in service sets the password. A code that is held cannot be cancelled.
    reservedAt: timestamp("reserved_at", { withTimezone: true, mode: "date" }),
    reservationId: uuid("reservation_id"),
    // The end, one of three: the service said yes; nobody knows whether it did; somebody cancelled it.
    usedAt: timestamp("used_at", { withTimezone: true, mode: "date" }),
    uncertainAt: timestamp("uncertain_at", { withTimezone: true, mode: "date" }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true, mode: "date" }),
    cancelledByUserId: uuid("cancelled_by_user_id").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [
    // One living code per participant.
    uniqueIndex("ascend_sign_in_codes_living_uq")
      .on(t.participantId)
      .where(sql`${t.usedAt} IS NULL AND ${t.uncertainAt} IS NULL AND ${t.cancelledAt} IS NULL`),
    index("ascend_sign_in_codes_user_idx").on(t.userId),
    check("ascend_sign_in_codes_purpose_check", sql`${t.purpose} IN ('first', 'renewal')`),
    check("ascend_sign_in_codes_time_check", sql`${t.expiresAt} > ${t.issuedAt}`),
    check("ascend_sign_in_codes_reserved_check", sql`(${t.reservedAt} IS NULL) = (${t.reservationId} IS NULL)`),
    check("ascend_sign_in_codes_end_check", sql`num_nonnulls(${t.usedAt}, ${t.uncertainAt}, ${t.cancelledAt}) <= 1 AND (${t.reservedAt} IS NOT NULL OR num_nonnulls(${t.usedAt}, ${t.uncertainAt}) = 0) AND (${t.reservedAt} IS NULL OR ${t.cancelledAt} IS NULL)`),
  ],
);

export const consentDocuments = pgTable(
  "consent_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    participantId: uuid("participant_id").notNull().references(() => ascendParticipants.id, { onDelete: "restrict" }),
    // The programme the consent is for; NULL = not tied to one (BQ-24).
    programmeId: uuid("programme_id").references(() => programmes.id, { onDelete: "restrict" }),
    // NULL for a digital consent (source 'digital'): its evidence is ascend_consent_submissions, not a stored file.
    fileId: uuid("file_id").unique().references(() => files.id, { onDelete: "restrict" }),
    // upload: a signed paper form handed in as a file (AS-03); digital: the bilingual form filled in on screen (MEL).
    source: varchar("source", { length: 16 }).notNull().default("upload"),
    status: varchar("status", { length: 16 }).notNull().default("received"),
    supersedesId: uuid("supersedes_id"),
    uploadedByUserId: uuid("uploaded_by_user_id").references(() => users.id, { onDelete: "set null" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true, mode: "date" }),
    reviewedByUserId: uuid("reviewed_by_user_id").references(() => users.id, { onDelete: "set null" }),
    reviewNote: varchar("review_note", { length: 240 }),
    withdrawnAt: timestamp("withdrawn_at", { withTimezone: true, mode: "date" }),
    erasedAt: timestamp("erased_at", { withTimezone: true, mode: "date" }),
    erasedByUserId: uuid("erased_by_user_id").references(() => users.id, { onDelete: "set null" }),
    // AP-G: the stored original was deleted after retention; the row and its status stay.
    originalDeletedAt: timestamp("original_deleted_at", { withTimezone: true, mode: "date" }),
    originalDeletedByUserId: uuid("original_deleted_by_user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ name: "consent_documents_supersedes_fk", columns: [t.supersedesId], foreignColumns: [t.id] }).onDelete("restrict"),
    // One current consent per participant and programme (NULL programme counts as one).
    uniqueIndex("consent_documents_current_uq")
      .on(t.participantId, sql`coalesce(${t.programmeId}, '00000000-0000-0000-0000-000000000000'::uuid)`)
      .where(sql`${t.status} IN ('received', 'verified')`),
    check("consent_documents_source_check", sql`${t.source} IN ('upload', 'digital')`),
    // An upload has its file; a digital consent has none.
    check("consent_documents_file_check", sql`(${t.source} = 'upload') = (${t.fileId} IS NOT NULL)`),
    check("consent_documents_status_check", sql`${t.status} IN ('received', 'verified', 'rejected', 'superseded', 'withdrawn', 'erased')`),
    check("consent_documents_reviewed_check", sql`${t.status} NOT IN ('verified', 'rejected') OR ${t.reviewedAt} IS NOT NULL`),
    check("consent_documents_withdrawn_check", sql`${t.status} <> 'withdrawn' OR ${t.withdrawnAt} IS NOT NULL`),
    check("consent_documents_erased_check", sql`(${t.status} = 'erased') = (${t.erasedAt} IS NOT NULL)`),
  ],
);
