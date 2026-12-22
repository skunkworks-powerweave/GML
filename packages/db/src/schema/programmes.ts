// Programmes and their cohorts (spec 172, ADR-01): the shared spine RTT and
// ASCEND hang off. One row per programme; a cohort is an intake or version of
// one programme ("ASCEND 0.1"). RTT has a fixed id and a default cohort
// (RTT-ALL) so every existing RTT record has somewhere to belong.

import { sql } from "drizzle-orm";
import { boolean, check, date, pgTable, timestamp, unique, uuid, varchar } from "drizzle-orm/pg-core";

/** Fixed in migration 0045, identical in every deployment (phases.programme_id defaults to it). */
export const RTT_PROGRAMME_ID = "00000000-0000-0000-0000-000000000101";
/** RTT's default cohort: every RTT participant until GML defines intakes. */
export const RTT_DEFAULT_COHORT_ID = "00000000-0000-0000-0000-000000000201";

/** rtt: the existing content-led RTT workflow. tracking: attendance, assignments, progress and, where released, a workbook (BD-3b, spec 174). */
export const PROGRAMME_WORKFLOWS = ["rtt", "tracking"] as const;
export const COHORT_STATUSES = ["planned", "running", "closed"] as const;

export const programmes = pgTable(
  "programmes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: varchar("code", { length: 24 }).notNull().unique(),
    name: varchar("name", { length: 120 }).notNull(),
    workflow: varchar("workflow", { length: 16 }).notNull(),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [check("programmes_workflow_check", sql`${t.workflow} IN ('rtt', 'tracking')`)],
);

export const cohorts = pgTable(
  "cohorts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    programmeId: uuid("programme_id")
      .notNull()
      .references(() => programmes.id, { onDelete: "restrict" }),
    code: varchar("code", { length: 24 }).notNull(),
    label: varchar("label", { length: 80 }).notNull(),
    startsOn: date("starts_on", { mode: "string" }),
    endsOn: date("ends_on", { mode: "string" }),
    status: varchar("status", { length: 16 }).notNull().default("running"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    unique("cohorts_programme_code_uq").on(t.programmeId, t.code),
    // Target of composite FKs that keep a child's cohort inside its programme.
    unique("cohorts_id_programme_uq").on(t.id, t.programmeId),
    check("cohorts_status_check", sql`${t.status} IN ('planned', 'running', 'closed')`),
    check("cohorts_dates_check", sql`${t.startsOn} IS NULL OR ${t.endsOn} IS NULL OR ${t.endsOn} >= ${t.startsOn}`),
  ],
);
