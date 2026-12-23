// What the phone app's sync needs in the database (spec 174; plan F7, F14).
//
//   sync_mutations   one row per change a phone sent and the server decided,
//                    written in the same transaction as the change itself. So
//                    a change that arrives again gets its first answer, and
//                    nothing is done twice. The worker removes a row after 60
//                    days (scripts/retention.ts); the server takes no change
//                    from a phone that last read the server before that.
//   app_devices      the phones a person gets notifications on (Phase 6)
//
// No text of hers is here: ids, kinds, revisions, results, and twelve bits that tell two changes apart.
//
// The rules that need a trigger are in _post/031.

import { sql } from "drizzle-orm";
import { check, index, integer, pgTable, primaryKey, timestamp, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";
import { users } from "./identity";

export const syncMutations = pgTable(
  "sync_mutations",
  {
    // Made by the phone, once per change.
    id: uuid("id").primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    // The next three are no foreign keys: this is a log of 60 days, and must neither hold nor block what it names.
    deviceId: uuid("device_id").notNull(),
    /** Empty only for RTT ticks and places, which hang on no enrolment. */
    enrolmentId: uuid("enrolment_id"),
    /** The activity; for a note or a saved copy its own id; for a tick or a place the lesson or reading; for a task the assignment. */
    recordId: uuid("record_id").notNull(),
    kind: varchar("kind", { length: 12 }).notNull(),
    /** Of the change as it came (lib/workbook/sync.ts): an id that comes again with something else is noticed. */
    digest: varchar("digest", { length: 3 }).notNull(),
    result: varchar("result", { length: 8 }).notNull(),
    /** A code. Never what the database or a person said. */
    error: varchar("error", { length: 32 }),
    /** Where the record stood after an accepted change: of a draft its attempt and revision, of a note its revision. */
    attempt: integer("attempt"),
    revision: integer("revision"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    index("sync_mutations_user_idx").on(t.userId),
    index("sync_mutations_created_idx").on(t.createdAt),
    check("sync_mutations_kind_check", sql`${t.kind} IN ('answers', 'parts', 'resume', 'note', 'noteDelete', 'copyResolve', 'finish', 'submit', 'rttTick', 'rttPlace', 'task', 'taskSubmit')`),
    check("sync_mutations_enrolment_check", sql`${t.enrolmentId} IS NOT NULL OR ${t.kind} IN ('rttTick', 'rttPlace')`),
    check("sync_mutations_result_check", sql`${t.result} IN ('accepted', 'conflict', 'refused') AND (${t.result} = 'accepted') = (${t.error} IS NULL)`),
    check("sync_mutations_error_check", sql`${t.error} ~ '^[a-z_]+$'`),
  ],
);

export const appDevices = pgTable(
  "app_devices",
  {
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    // Made by the app. Two people who use one phone have a row each.
    deviceId: uuid("device_id").notNull(),
    platform: varchar("platform", { length: 8 }).notNull(),
    appVersion: varchar("app_version", { length: 32 }).notNull(),
    pushToken: varchar("push_token", { length: 255 }),
    revokedAt: timestamp("revoked_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: "app_devices_pk", columns: [t.userId, t.deviceId] }),
    // One person at a time gets the notifications of a phone.
    uniqueIndex("app_devices_push_token_uq").on(t.pushToken),
    check("app_devices_platform_check", sql`${t.platform} IN ('android', 'ios')`),
    // Signed out: no token is kept.
    check("app_devices_revoked_check", sql`${t.revokedAt} IS NULL OR ${t.pushToken} IS NULL`),
  ],
);
