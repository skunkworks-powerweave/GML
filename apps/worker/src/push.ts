// Phone notifications (plan F12). One source: the row in `notifications`; a
// push follows from it.
//
// queuePushes (every minute) queues one job for each unread row of the last 24
// hours and each phone of its person, once. sendPush looks again when the job
// runs. The phone gets a general sentence and the row's id, never the row's
// subject or body: they carry titles and reasons.
//
// Nothing goes out between 21:00 and 07:00 in India.
//
// shortcut: no push service. `logOnly` is the only sender and makes no network
// call; a real one needs approval and a Firebase project (docs/mobile/README.md).

import { sql, type SQL } from "drizzle-orm";
import { db } from "@gml/db";
import { enqueue } from "@gml/db/queue";
import { APPROVAL_ITEM_TYPES, SYSTEM_SETTINGS_ID } from "@gml/db/schema";
import { log } from "./log.js";
import { eligible, oneWorker, REMINDERS, type Reminder } from "./reminders.js";

export type PushJob = { notificationId: string; deviceId: string };
export type PushMessage = { token: string; text: string; data: { notificationId: string } };

type Event = Reminder | "feedback";

// hi and bo are drafts, as the rest of the interface.
const PHONE_TEXT: Record<"en" | "hi" | "bo", Record<Event, string>> = {
  en: {
    session: "You have an ASCEND session tomorrow",
    opened: "New learning is ready",
    due: "You have work due soon",
    feedback: "There is feedback on your work",
  },
  hi: {
    session: "कल आपका ASCEND सत्र है",
    opened: "नई पढ़ाई तैयार है",
    due: "आपका एक काम जल्द जमा करना है",
    feedback: "आपके काम पर प्रतिक्रिया आई है",
  },
  bo: {
    session: "སང་ཉིན་ཁྱེད་ལ་ ASCEND ཚོགས་འདུ་ཡོད།",
    opened: "སློབ་སྦྱོང་གསར་པ་གྲ་སྒྲིག་ཡོད།",
    due: "ཁྱེད་ཀྱི་ལས་ཀ་ཞིག་མགྱོགས་པོར་འབུལ་དགོས།",
    feedback: "ཁྱེད་ཀྱི་ལས་ཀར་བསམ་འཆར་འབྱོར་འདུག",
  },
};

/** A decision on somebody's work. Waiting-for-review rows (entity `approval`) and account requests stay in the app. */
const WORK_ITEMS = APPROVAL_ITEM_TYPES.filter((t) => t !== "account_request");

/** Which event the row `n` is, NULL for one that stays in the app. */
const event = sql`CASE
  WHEN n.kind = 'approval' AND n.entity_type IN (${sql.join(WORK_ITEMS.map((t) => sql`${t}`), sql`, `)}) THEN 'feedback'
  ${sql.join(
    Object.entries(REMINDERS).map(([what, r]) => sql`WHEN n.kind = ${r.kind} AND n.entity_type = ${r.entityType} THEN ${what}::text`),
    sql` `,
  )}
END`;

/**
 * Row `n` may go to the phone `d` of the person `u`: unread, her login active,
 * the phone signed in with a token, and the category not switched off (no
 * settings row: all on, as the inbox reads it).
 */
const deliverable: SQL = sql`
  notifications n
  JOIN users u ON u.id = n.user_id AND u.active AND u.deleted_at IS NULL
  JOIN app_devices d ON d.user_id = n.user_id AND d.push_token IS NOT NULL AND d.revoked_at IS NULL
   AND n.read_at IS NULL
   AND NOT EXISTS (SELECT 1 FROM system_settings s WHERE s.id = ${SYSTEM_SETTINGS_ID} AND NOT s.notifications_enabled ? n.kind)`;

/** 07:00 in India after `now`, or null when a push may go out now. */
export function quietUntil(now: Date): Date | null {
  const offset = 330 * 60_000;
  const india = new Date(now.getTime() + offset);
  const hour = india.getUTCHours();
  if (hour >= 7 && hour < 21) return null;
  const day = india.getUTCDate() + (hour >= 21 ? 1 : 0);
  return new Date(Date.UTC(india.getUTCFullYear(), india.getUTCMonth(), day, 7) - offset);
}

/** Returns how many jobs were queued. */
export async function queuePushes(now = new Date()): Promise<number> {
  return oneWorker(async (tx) => {
    const { rows } = await tx.execute(sql`
      SELECT n.id AS "notificationId", d.device_id AS "deviceId"
        FROM ${deliverable}
       WHERE n.created_at > ${now.toISOString()}::timestamptz - interval '24 hours' AND ${event} IS NOT NULL
         -- Only to keep the statements few; enqueue's "once" is the rule. A finished job stays 24 hours,
         -- which is longer than its row is still picked here.
         AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.queue = 'push' AND j.dedupe_key = 'push:' || n.id || ':' || d.device_id)`);
    const runAt = quietUntil(now) ?? undefined;
    let queued = 0;
    for (const job of rows as unknown as PushJob[]) {
      const { deduped } = await enqueue(tx as unknown as Parameters<typeof enqueue>[0], {
        queue: "push",
        name: "push",
        payload: job,
        dedupeKey: `push:${job.notificationId}:${job.deviceId}`,
        runAt,
        once: true,
      });
      if (!deduped) queued += 1;
    }
    return queued;
  });
}

export function logOnly(message: PushMessage): void {
  log.info("would send", { notification: message.data.notificationId });
}

/** A Date: it is quiet, run the job again then. */
export async function sendPush(
  job: PushJob,
  now = new Date(),
  send: (message: PushMessage) => void | Promise<void> = logOnly,
): Promise<Date | void> {
  const later = quietUntil(now);
  if (later) return later;
  const { rows } = await db.execute(sql`
    SELECT d.push_token AS token, ${event} AS event, n.user_id, n.entity_id, pr.ui_language AS language
      FROM ${deliverable}
      LEFT JOIN user_prefs pr ON pr.user_id = n.user_id
     WHERE n.id = ${job.notificationId} AND d.device_id = ${job.deviceId} AND ${event} IS NOT NULL`);
  const found = rows[0] as { token: string; event: Event; user_id: string; entity_id: string; language: string | null } | undefined;
  if (!found) return;
  // A reminder that waited may no longer be true: handed in, stopped, cancelled, no longer tomorrow.
  if (found.event !== "feedback") {
    const still = await db.execute(
      sql`SELECT 1 FROM (${eligible(found.event, now, true)}) c WHERE c.user_id = ${found.user_id} AND c.entity_id = ${found.entity_id} LIMIT 1`,
    );
    if (still.rows.length === 0) return;
  }
  const language = found.language === "hi" || found.language === "bo" ? found.language : "en";
  await send({ token: found.token, text: PHONE_TEXT[language][found.event], data: { notificationId: job.notificationId } });
}
