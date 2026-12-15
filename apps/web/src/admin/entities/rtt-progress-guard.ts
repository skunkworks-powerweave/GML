import { count, eq } from "drizzle-orm";
import { rttProgress } from "@gml/db/schema";
import type { AdminDb, AdminMessage } from "../types";

/**
 * A lesson or reading that any learner has marked done is never deleted from
 * the grid, singly or in a batch. rtt_progress cascades from both (migration
 * 0037), so the delete would silently erase every teacher's tick: the record of
 * what she studied. An administrator corrects a curriculum by editing the row;
 * confirming a delete is not enough.
 *
 * Read in the delete's own transaction (db is the tx), after the row is locked
 * FOR UPDATE (admin/data/[entity]/actions.ts). A tick takes a key-share lock on
 * the same row, so one that is still in flight either commits first (counted
 * here: refused) or waits for this delete and then fails its foreign key
 * (markProgressAction answers 404): no tick is ever dropped silently.
 *
 * Refusal text: adminData.guard.lessonHasProgress / readingHasProgress.
 * Test: tests/behaviour/rtt-progress-guard.test.ts.
 */
export function neverDeletedWithProgress(kind: "lesson" | "reading") {
  const column = kind === "lesson" ? rttProgress.rttLessonId : rttProgress.rttReadingId;
  return async (
    op: "update" | "delete",
    before: Record<string, unknown>,
    _next: Record<string, unknown> | undefined,
    db: AdminDb,
  ): Promise<AdminMessage | null> => {
    if (op !== "delete") return null;
    const [row] = await db.select({ n: count() }).from(rttProgress).where(eq(column, String(before.id)));
    const n = row?.n ?? 0;
    return n > 0 ? { key: kind === "lesson" ? "guard.lessonHasProgress" : "guard.readingHasProgress", values: { count: n } } : null;
  };
}
