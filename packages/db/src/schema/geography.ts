// Geography hierarchy: districts → zones → schools → teachers.
// Seeded with Leh + Kargil (districts) and the 6 Kargil zones in spec 086.

import { sql } from "drizzle-orm";
import { boolean, check, index, pgTable, smallint, text, timestamp, unique, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";
import { phases } from "./rtt";
import { users } from "./identity";

// A State or Union Territory (spec 172, AS-01): ASCEND leaders come from
// beyond Ladakh. Ladakh is the one row the migration adds; admins add others.
export const states = pgTable("states", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: varchar("name", { length: 80 }).notNull().unique(),
  code: varchar("code", { length: 8 }).notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

export const districts = pgTable(
  "districts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: varchar("name", { length: 80 }).notNull().unique(),
    code: varchar("code", { length: 16 }).notNull().unique(),
    // 0048 and the seed put Ladakh's districts in Ladakh; NULL until an admin places a new one.
    stateId: uuid("state_id").references(() => states.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  // Targets of composite FKs that keep a profile's district inside its State.
  (t) => [unique("districts_id_state_uq").on(t.id, t.stateId)],
);

export const zones = pgTable(
  "zones",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    districtId: uuid("district_id").notNull().references(() => districts.id, { onDelete: "restrict" }), // 0031: was cascade
    name: varchar("name", { length: 80 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("zones_district_name_uq").on(t.districtId, t.name), unique("zones_id_district_uq").on(t.id, t.districtId)],
);

export const schools = pgTable(
  "schools",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    zoneId: uuid("zone_id").notNull().references(() => zones.id, { onDelete: "restrict" }), // 0031: was cascade
    code: varchar("code", { length: 16 }).notNull().unique(), // v2 (spec 020): e.g. "GPS-CHU", "GMS-KHA"
    name: varchar("name", { length: 160 }).notNull(),
    address: text("address"),
    contactPhone: varchar("contact_phone", { length: 32 }),
    headTeacherName: varchar("head_teacher_name", { length: 160 }),
    // spec 172 (TP-07): government or private; NULL until an admin records it.
    management: varchar("management", { length: 16 }),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    index("schools_zone_idx").on(t.zoneId),
    unique("schools_id_zone_uq").on(t.id, t.zoneId),
    check("schools_management_check", sql`${t.management} IS NULL OR ${t.management} IN ('government', 'private')`),
  ],
);

export const teachers = pgTable(
  "teachers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    schoolId: uuid("school_id").notNull().references(() => schools.id, { onDelete: "restrict" }),
    fullName: varchar("full_name", { length: 160 }).notNull(),
    hindiName: varchar("hindi_name", { length: 160 }), // v2 (spec 020) — SM-7: always NULLABLE
    phone: varchar("phone", { length: 32 }),
    subjectSpecialism: varchar("subject_specialism", { length: 80 }),
    joinedPhase: varchar("joined_phase", { length: 16 }),
    currentPhaseId: uuid("current_phase_id").references(() => phases.id, { onDelete: "set null" }), // v2 (spec 020)
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    index("teachers_school_idx").on(t.schoolId),
    // Resolved whenever a signed-in user is mapped to their teacher record.
    index("teachers_user_idx").on(t.userId),
    // One teacher record per login (migration 0033): teacherIdFor() resolves
    // a signed-in teacher by user_id, and two records made that arbitrary.
    uniqueIndex("teachers_user_id_uq").on(t.userId).where(sql`${t.userId} IS NOT NULL`),
  ],
);

export const SCHOOL_MANAGEMENT = ["government", "private"] as const;
export const POSTING_SOURCES = ["backfill", "auto", "transfer", "admin"] as const;

/**
 * A teacher's postings over time (spec 172, ADR-10; years only, BD-2).
 *
 * teachers.school_id stays the CURRENT school; the open posting (end_year NULL)
 * always equals it. _post/018's triggers keep that true for every writer: a
 * school changed in the grid, by CSV or by an older image becomes a closed
 * posting plus a new open one (source 'auto', years assumed), and overlapping
 * periods are refused. start_year NULL = not known (the backfill's rows).
 */
export const teacherPostings = pgTable(
  "teacher_postings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    teacherId: uuid("teacher_id").notNull().references(() => teachers.id, { onDelete: "cascade" }),
    schoolId: uuid("school_id").notNull().references(() => schools.id, { onDelete: "restrict" }),
    startYear: smallint("start_year"),
    endYear: smallint("end_year"),
    source: varchar("source", { length: 16 }).notNull().default("admin"),
    notes: varchar("notes", { length: 240 }),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    index("teacher_postings_teacher_idx").on(t.teacherId),
    index("teacher_postings_school_idx").on(t.schoolId),
    // One current posting per teacher.
    uniqueIndex("teacher_postings_one_open_uq").on(t.teacherId).where(sql`${t.endYear} IS NULL`),
    check(
      "teacher_postings_years_check",
      sql`(${t.startYear} IS NULL OR ${t.startYear} BETWEEN 1950 AND 2100) AND (${t.endYear} IS NULL OR ${t.endYear} BETWEEN 1950 AND 2100) AND (${t.startYear} IS NULL OR ${t.endYear} IS NULL OR ${t.endYear} >= ${t.startYear})`,
    ),
    check("teacher_postings_source_check", sql`${t.source} IN ('backfill', 'auto', 'transfer', 'admin')`),
  ],
);

export type District = typeof districts.$inferSelect;
export type Zone = typeof zones.$inferSelect;
export type School = typeof schools.$inferSelect;
export type Teacher = typeof teachers.$inferSelect;
