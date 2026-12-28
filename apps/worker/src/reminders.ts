// The inbox rows that no action writes, because only time passes (plan F12): an
// ASCEND session tomorrow, an activity that opened today, work due in two days.
// `housekeeping` calls this every minute, on every worker.
//
// ONCE for each person and thing: one worker at a time (oneWorker), and a row is
// not written where one for the same thing was already written today in India.
// Each of the three is true on one day only, so that is once; a session or a due
// date moved to another day is reminded of again.
//
// Rows are written whatever the categories are, as every producer does: the
// switch is applied where they are read, and again before a push.
//
// The titles are stored in the row, in the reader's language. Never push them.

import { sql, type SQL } from "drizzle-orm";
import { db } from "@gml/db";
import { ASCEND_PROGRAMME_ID, notifications } from "@gml/db/schema";
import { textFor, type Text } from "@gml/shared/workbook";

export type Reminder = "session" | "opened" | "due";

export const REMINDERS = {
  session: { kind: "meeting.scheduled", entityType: "rtt_session" },
  opened: { kind: "workbook", entityType: "workbook_open" },
  due: { kind: "workbook", entityType: "workbook_due" },
} as const;

/** The date in India, of a moment or of a column. */
const indian = (at: SQL) => sql`((${at}) AT TIME ZONE 'Asia/Kolkata')::date`;

/**
 * Who a reminder is true for at `now`: rows of (user_id, entity_id) and what its
 * text needs. Only active enrolments of active logins.
 *
 * "Due" is the report's Overdue rule two days early (apps/web/src/lib/workbook/
 * metrics.ts, reportStateOf): not exempt and not started or started, that is,
 * nothing handed in, or for "confirm" not marked done. The test
 * worker-notifications compares the two.
 *
 * `held`: asked again before a push that waited, so work may by now be due
 * tomorrow or today, and an activity may have opened last night.
 */
export function eligible(what: Reminder, now: Date, held = false): SQL {
  const today = indian(sql`${now.toISOString()}::timestamptz`);
  const people = sql`
    JOIN ascend_participants p ON p.id = e.ascend_participant_id
    JOIN users u ON u.id = p.user_id AND u.active AND u.deleted_at IS NULL`;
  if (what === "session") {
    return sql`
      SELECT u.id AS user_id, s.id::text AS entity_id, s.title, to_char(s.scheduled_at AT TIME ZONE 'Asia/Kolkata', 'HH24:MI') AS time
        FROM rtt_sessions s
        JOIN programme_enrolments e ON e.cohort_id = s.cohort_id AND e.status = 'active'
        ${people}
       WHERE s.programme_id = ${ASCEND_PROGRAMME_ID} AND s.status = 'scheduled' AND ${indian(sql`s.scheduled_at`)} = ${today} + 1`;
  }
  const when =
    what === "opened"
      ? sql`${indian(sql`r.opens_at`)} >= ${today} - ${held ? 1 : 0}::int`
      : sql`r.due_on BETWEEN ${today} + ${held ? 0 : 2}::int AND ${today} + 2
            AND CASE r.done_policy
                  WHEN 'confirm' THEN g.done_at IS NULL
                  ELSE NOT EXISTS (SELECT 1 FROM assignment_submissions a WHERE a.assignment_id = r.assignment_id AND a.enrolment_id = e.id AND a.status <> 'draft')
                END`;
  return sql`
    SELECT u.id AS user_id, r.id::text AS entity_id, v.definition->'title' AS title, v.definition->'reviewed' AS reviewed
      FROM workbook_releases r
      JOIN workbook_activity_versions v ON v.id = r.version_id
      JOIN programme_enrolments e ON e.cohort_id = r.cohort_id AND e.status = 'active'
      ${people}
      LEFT JOIN workbook_progress g ON g.enrolment_id = e.id AND g.activity_id = r.activity_id
     WHERE r.opens_at <= ${now.toISOString()}::timestamptz AND r.stopped_at IS NULL AND g.exempt_at IS NULL AND ${when}`;
}

// The worker has no message catalogue (see notify-ready.ts). hi and bo are drafts.
const TEXT = {
  en: {
    session: (title: string, time: string) => ({ subject: `Session tomorrow: ${title}`, body: `It starts at ${time}, India time.` }),
    opened: (title: string) => ({ subject: `Now open: ${title}`, body: null }),
    due: (title: string) => ({ subject: `Due in two days: ${title}`, body: null }),
  },
  hi: {
    session: (title: string, time: string) => ({ subject: `कल सत्र है: ${title}`, body: `यह ${time} बजे शुरू होगा (भारत का समय)।` }),
    opened: (title: string) => ({ subject: `अब खुला है: ${title}`, body: null }),
    due: (title: string) => ({ subject: `दो दिन में जमा करना है: ${title}`, body: null }),
  },
  bo: {
    session: (title: string, time: string) => ({ subject: `སང་ཉིན་ཚོགས་འདུ་ཡོད། ${title}`, body: `རྒྱ་གར་དུས་ཚོད་ ${time} ལ་འགོ་འཛུགས།` }),
    opened: (title: string) => ({ subject: `ད་ཁ་ཕྱེ་ཡོད། ${title}`, body: null }),
    due: (title: string) => ({ subject: `ཉིན་གཉིས་ནང་འབུལ་དགོས། ${title}`, body: null }),
  },
};

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Run `body` in a transaction on one worker at a time (of one schema: the tests
 * run workers in schemas of their own); the others do nothing and
 * try again next minute. There is no unique index on notifications, so this lock
 * is what keeps two workers from writing the same row or queuing the same push.
 */
export async function oneWorker(body: (tx: Tx) => Promise<number>): Promise<number> {
  return db.transaction(async (tx) => {
    const { rows } = await tx.execute(sql`SELECT pg_try_advisory_xact_lock(hashtext('gml:notifications:' || current_schema())) AS ours`);
    return (rows[0] as { ours: boolean }).ours ? body(tx) : 0;
  });
}

type Found = { user_id: string; entity_id: string; title: unknown; time?: string; reviewed?: string[] | null; language: string | null };

/** Returns how many rows were written. */
export async function writeReminders(now = new Date()): Promise<number> {
  return oneWorker(async (tx) => {
    let written = 0;
    for (const what of Object.keys(REMINDERS) as Reminder[]) {
      const { kind, entityType } = REMINDERS[what];
      const { rows } = await tx.execute(sql`
        SELECT c.*, pr.ui_language AS language
          FROM (${eligible(what, now)}) c
          LEFT JOIN user_prefs pr ON pr.user_id = c.user_id
         WHERE NOT EXISTS (SELECT 1 FROM notifications n
                            WHERE n.user_id = c.user_id AND n.kind = ${kind} AND n.entity_type = ${entityType} AND n.entity_id = c.entity_id
                              AND ${indian(sql`n.created_at`)} = ${indian(sql`${now.toISOString()}::timestamptz`)})`);
      const values = (rows as unknown as Found[]).map((r) => {
        const language = r.language === "hi" || r.language === "bo" ? r.language : "en";
        const title = what === "session" ? (r.title as string) : textFor(r.title as Text, language, r.reviewed ?? undefined).text;
        const { subject, body } = TEXT[language][what](title, r.time ?? "");
        return { userId: r.user_id, kind, entityType, entityId: r.entity_id, subject: subject.slice(0, 200), body, createdAt: now };
      });
      // In pieces: one statement takes only so many parameters.
      for (let i = 0; i < values.length; i += 500) await tx.insert(notifications).values(values.slice(i, i + 500));
      written += values.length;
    }
    return written;
  });
}
