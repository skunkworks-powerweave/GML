// Programme completion's nightly sweep (spec 172, AP-J).
//
// Completion is decided in SQL (_post/025): the triggers on the evidence --
// marks, attempts, phases -- evaluate an enrolment at the commit of every
// write. The sweep catches what no write announces: a required session whose
// time passes with nobody marking anything, an evaluation the triggers'
// SKIP LOCKED skipped because another writer held the enrolment, and
// (_post/026, L-14) a lapse that a correction committed before the completion
// it voids could not see.
//
// The worker runs it once a day, from the retention job (apps/worker/src/index.ts,
// the `deleteOldNotifications` arm). It is idempotent: an enrolment is
// completed once per rule, so a second run records nothing.

import { sql } from "drizzle-orm";
import { type NodePgDatabase } from "drizzle-orm/node-postgres";
import { getDb } from "../client.js";

/**
 * Run programme_completion_sweep() over every active rule. Returns the number
 * of completions it recorded (the lapses it flags are audited, not counted).
 *
 * The function name is left to the search path, as the tables of every other
 * statement the worker runs are: the behaviour suite's worker world
 * (tests/behaviour/_worker.ts) resolves the worker's names in a schema of its
 * own first. Same connection rules as retention.ts: the shared @gml/db handle
 * by default.
 */
export async function sweepProgrammeCompletion(
  db: Pick<NodePgDatabase<Record<string, unknown>>, "execute"> = getDb(),
): Promise<number> {
  const result = await db.execute<{ n: number }>(sql`SELECT programme_completion_sweep() AS n`);
  return Number(result.rows[0]?.n ?? 0);
}
