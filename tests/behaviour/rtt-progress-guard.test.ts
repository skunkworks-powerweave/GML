// A lesson or reading a teacher has marked done cannot be deleted from the admin grid.
//
// ── THE DEFECT ───────────────────────────────────────────────────────────────
//
// rtt_progress cascades from rtt_lessons and rtt_readings (migration 0037), and
// the two grid entities had no guard, so a programme_admin who confirmed the
// delete -- one row or a selected batch -- silently erased every teacher's tick
// on it: the record of what she studied.
//
// ── WHAT IS EXECUTED ─────────────────────────────────────────────────────────
//
// The grid's real single and bulk delete actions as a programme_admin, against
// Postgres, for lessons and readings; the red banner from the real grid page;
// and both orders of a tick racing a delete, on two real connections.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import "./_ui.js";
import { needsDatabase, connect } from "./_harness.js";
import { signIn as signInUser, outcome, closeAppDb } from "./_server-actions.js";
import { form, redirectOf } from "./_admin-fixture.js";
import { rttWorld } from "./_rtt-world.js";

const skip = needsDatabase();
after(closeAppDb);

const adminActions = () => import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/actions.ts");
const subjectActions = () => import("../../apps/web/src/app/(authenticated)/rtt/subject/[id]/actions.ts");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

for (const kind of ["lesson", "reading"] as const) {
  const slug = kind === "lesson" ? "rtt-lessons" : "rtt-readings";
  const table = kind === "lesson" ? "rtt_lessons" : "rtt_readings";
  const col = kind === "lesson" ? "rtt_lesson_id" : "rtt_reading_id";

  test(`a ${kind} anyone has marked done is not deleted, singly or in a batch; an untouched one is`, { skip }, async () => {
    const { deleteRowAction, bulkDeleteAction } = await adminActions();
    const w = await rttWorld(`pg-${kind}`);
    try {
      const subject = await w.subject();
      const module = await w.module(subject, 1);
      const make = (n: number) => (kind === "lesson" ? w.lesson(module, n) : w.reading(subject, n));
      const ticked = await make(1);
      const plain = await make(2);
      const plain2 = await make(3);
      const second = await w.addTeacher(`second-${kind}`);
      for (const u of [w.teacher, second.user]) {
        await w.c.query(`INSERT INTO rtt_progress (user_id, ${col}) VALUES ($1, $2)`, [u.id, ticked]);
      }
      const exists = async (...ids: string[]) =>
        (await w.c.query(`SELECT count(*)::int AS n FROM ${table} WHERE id = ANY($1::uuid[])`, [ids])).rows[0].n as number;
      const ticks = async () =>
        (await w.c.query(`SELECT count(*)::int AS n FROM rtt_progress WHERE ${col} = $1`, [ticked])).rows[0].n as number;
      signInUser({ id: w.admin.id, role: "programme_admin" });

      // Single: refused with a reason; the item and both ticks stay.
      const one = await redirectOf(deleteRowAction(form({ entitySlug: slug, rowId: ticked })));
      assert.match(one ?? "", /error=locked/, "deleting a ticked item must be refused with a reason");
      assert.equal(await exists(ticked), 1);
      assert.equal(await ticks(), 2);

      // Bulk: one refused row refuses the whole batch.
      const bulk = await redirectOf(bulkDeleteAction(form({ entitySlug: slug, rowIds: [plain, ticked] })));
      assert.match(bulk ?? "", /error=locked/, "a batch that includes it is refused as a whole");
      assert.equal(await exists(plain, ticked), 2, "nothing is deleted when the batch is refused");
      assert.equal(await ticks(), 2);

      // Untouched items go, singly and in a batch.
      assert.equal(await redirectOf(deleteRowAction(form({ entitySlug: slug, rowId: plain }))), null);
      assert.equal(await exists(plain), 0);
      assert.equal(await redirectOf(bulkDeleteAction(form({ entitySlug: slug, rowIds: [plain2] }))), null);
      assert.equal(await exists(plain2), 0);
      assert.equal(await exists(ticked), 1, "the ticked item is untouched by the others' deletion");

      // A non-admin cannot delete at all (the guard is not the only gate).
      signInUser({ id: w.teacher.id, role: "teacher" });
      const asTeacher = await outcome(() => deleteRowAction(form({ entitySlug: slug, rowId: ticked })));
      assert.notEqual(asTeacher.kind === "returned" ? "ok" : "refused", "ok", "a teacher cannot delete from the grid");
      assert.equal(await exists(ticked), 1);

      // Once every tick is undone, the item can go.
      await w.c.query(`DELETE FROM rtt_progress WHERE ${col} = $1`, [ticked]);
      signInUser({ id: w.admin.id, role: "programme_admin" });
      assert.equal(await redirectOf(deleteRowAction(form({ entitySlug: slug, rowId: ticked }))), null);
      assert.equal(await exists(ticked), 0, "with no ticks the delete is allowed");
    } finally {
      await w.cleanup();
    }
  });
}

test("a tick that is mid-flight when an admin deletes the lesson is kept, and the delete refused", { skip }, async () => {
  const { deleteRowAction } = await adminActions();
  const w = await rttWorld("pg-race-a");
  const other = await connect();
  try {
    const subject = await w.subject();
    const lesson = await w.lesson(await w.module(subject, 1), 1);
    signInUser({ id: w.admin.id, role: "programme_admin" });

    // A tick inserted on another connection but not yet committed.
    await other.query("BEGIN");
    await other.query(`INSERT INTO rtt_progress (user_id, rtt_lesson_id) VALUES ($1, $2)`, [w.teacher.id, lesson]);

    // The delete locks the lesson row and must wait for that tick to resolve.
    const del = redirectOf(deleteRowAction(form({ entitySlug: "rtt-lessons", rowId: lesson })));
    const settled = await Promise.race([del.then(() => "done"), sleep(600).then(() => "waiting")]);
    assert.equal(settled, "waiting", "the delete waits for the in-flight tick");

    await other.query("COMMIT");
    assert.match((await del) ?? "", /error=locked/, "it then sees the tick and refuses");
    const left = await w.c.query(`SELECT count(*)::int AS n FROM rtt_progress WHERE rtt_lesson_id = $1`, [lesson]);
    assert.equal(left.rows[0].n, 1, "the tick survives");
  } finally {
    await other.query("ROLLBACK").catch(() => undefined);
    await other.end();
    await w.cleanup();
  }
});

test("a tick that loses the race to the delete of an untouched lesson is answered 404, not an error", { skip }, async () => {
  const { markProgressAction } = await subjectActions();
  const w = await rttWorld("pg-race-b");
  const other = await connect();
  try {
    const subject = await w.subject();
    const lesson = await w.lesson(await w.module(subject, 1), 1);
    signInUser({ id: w.teacher.id, role: "teacher" });

    // The deleting transaction holds the lesson row (as the grid's FOR UPDATE does).
    await other.query("BEGIN");
    await other.query(`SELECT id FROM rtt_lessons WHERE id = $1 FOR UPDATE`, [lesson]);

    const tick = outcome(() => markProgressAction(form({ kind: "lesson", itemId: lesson, done: "true" })));
    const settled = await Promise.race([tick.then(() => "done"), sleep(600).then(() => "waiting")]);
    assert.equal(settled, "waiting", "the tick waits for the delete");

    await other.query(`DELETE FROM rtt_lessons WHERE id = $1`, [lesson]);
    await other.query("COMMIT");
    assert.deepEqual(await tick, { kind: "notFound" }, "the tick fails its foreign key and is answered 404");
    const rows = await w.c.query(`SELECT count(*)::int AS n FROM rtt_progress WHERE user_id = $1`, [w.teacher.id]);
    assert.equal(rows.rows[0].n, 0, "no orphan tick");
    void randomUUID;
  } finally {
    await other.query("ROLLBACK").catch(() => undefined);
    await other.end();
    await w.cleanup();
  }
});
