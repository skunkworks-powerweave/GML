// One RTT tick on or off, and her place in a lesson video: for the website's RTT
// pages and the phone's sync (WP 7.3). Who may: rttScope, as on the pages.

import { and, eq, sql } from "drizzle-orm";
import { learningResume, rttLessons, rttModules, rttProgress, rttReadings, rttSubjects } from "@gml/db/schema";
import { rttScope } from "@/lib/rtt/scope";
import type { Actor, Db } from "@/lib/visibility";

export type TickKind = "lesson" | "reading";

/** The lesson or reading, when its subject is one `actor` is shown: that subject, and a lesson's module number. */
export async function shownItem(db: Db, actor: Actor, kind: TickKind, itemId: string) {
  const [row] =
    kind === "lesson"
      ? await db
          .select({ subjectId: rttModules.rttSubjectId, module: rttModules.sequence })
          .from(rttLessons)
          .innerJoin(rttModules, eq(rttModules.id, rttLessons.rttModuleId))
          .where(eq(rttLessons.id, itemId))
          .limit(1)
      : await db
          .select({ subjectId: rttReadings.rttSubjectId, module: sql<number | null>`NULL` })
          .from(rttReadings)
          .where(eq(rttReadings.id, itemId))
          .limit(1);
  if (!row) return null;
  const scope = await rttScope(db, actor);
  const [shown] = await db
    .select({ id: rttSubjects.id })
    .from(rttSubjects)
    .where(and(eq(rttSubjects.id, row.subjectId), scope.subjectWhere))
    .limit(1);
  return shown ? row : null;
}

/** False: the item was deleted while this was on its way (the foreign key says so), and nothing is written. */
async function whileThere(db: Db, write: (tx: Db) => Promise<unknown>): Promise<boolean> {
  try {
    await db.transaction(async (tx) => void (await write(tx as unknown as Db)));
    return true;
  } catch (e) {
    if (((e as { code?: string }).code ?? (e as { cause?: { code?: string } }).cause?.code) === "23503") return false;
    throw e;
  }
}

/** Ticks or unticks. One at a time for a person and an item, so that the last one accepted is what stays. */
export function setTick(db: Db, userId: string, kind: TickKind, itemId: string, done: boolean): Promise<boolean> {
  return whileThere(db, async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`rtt:${userId}:${itemId}`}, 0))`);
    const column = kind === "lesson" ? rttProgress.rttLessonId : rttProgress.rttReadingId;
    // A second tick (a double tap, a resubmitted form) is the same fact: the partial unique indexes make it a no-op.
    if (done) await tx.insert(rttProgress).values({ userId, ...(kind === "lesson" ? { rttLessonId: itemId } : { rttReadingId: itemId }) }).onConflictDoNothing();
    else await tx.delete(rttProgress).where(and(eq(rttProgress.userId, userId), eq(column, itemId)));
  });
}

/** Keeps the furthest second she reached: an older place that arrives later takes nothing back. */
export function savePlace(db: Db, userId: string, lessonId: string, seconds: number): Promise<boolean> {
  return whileThere(db, (tx) =>
    tx
      .insert(learningResume)
      .values({ userId, rttLessonId: lessonId, seconds })
      .onConflictDoUpdate({
        target: [learningResume.userId, learningResume.rttLessonId],
        set: { seconds: sql`greatest(${learningResume.seconds}, excluded.seconds)`, updatedAt: sql`now()` },
      }),
  );
}
