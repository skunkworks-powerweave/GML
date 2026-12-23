// The database of WP 7.3 part 1 (migration 0056), written to directly: a
// teacher's place in a lesson video, and the sync log taking ticks, places and
// ordinary tasks. All text is invented.

import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Client } from "pg";
import { needsDatabase } from "./_harness.js";
import { rttWorld } from "./_rtt-world.js";

const skip = needsDatabase();
type PgError = { code?: string; constraint?: string };
const violates = (constraint: string) => (e: PgError) => e.constraint === constraint;

// remove-0056.sql is run by hand on a disposable copy, never by a test: it alters tables other test files are using.
test("remove-0056.sql names what 0056 added, and puts 0054's sync log back", () => {
  const read = (path: string) => readFileSync(resolve(fileURLToPath(import.meta.url), "../../..", path), "utf8");
  const journal = JSON.parse(read("packages/db/src/migrations/meta/_journal.json")) as { entries: Array<{ when: number; tag: string }> };
  const entry = journal.entries.find((e) => e.tag.startsWith("0056_"));
  assert.ok(entry, "there is a migration 0056");
  const migration = read(`packages/db/src/migrations/${entry.tag}.sql`);
  const remove = read("specs/174-ascend-workbook/contracts/remove-0056.sql");
  const names = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map((m) => m[1]).sort();
  const kinds = (text: string) => [...text.matchAll(/sync_mutations_kind_check[^;]*?IN \(([^)]+)\)/g)].at(-1)?.[1]?.replace(/\s/g, "");

  assert.deepEqual(names(migration, /^CREATE TABLE "(\w+)"/gm), ["learning_resume"]);
  assert.deepEqual(names(remove.match(/^DROP TABLE [^;]+;/m)?.[0] ?? "", /public\.(\w+)/g), ["learning_resume"]);
  assert.match(migration, /ALTER TABLE "sync_mutations" ALTER COLUMN "enrolment_id" DROP NOT NULL/);
  assert.match(remove, /ALTER COLUMN enrolment_id SET NOT NULL/);
  assert.match(remove, /DROP CONSTRAINT sync_mutations_enrolment_check/);
  assert.equal(kinds(remove), kinds(read("packages/db/src/migrations/0054_app_sync.sql")), "the kinds 0054 knew");
  assert.deepEqual([...new Set(remove.match(/\b\d{13}\b/g))], [String(entry.when)]);
});

test("her place in a lesson video: one row for a person and a lesson, never below nought, gone with either", { skip }, async () => {
  const w = await rttWorld("resume");
  try {
    const subject = await w.subject();
    const module = await w.module(subject, 1);
    const [lesson, other] = [await w.lesson(module, 1), await w.lesson(module, 2)];
    const place = (user: string, at: string, seconds: number | null) =>
      w.c.query("INSERT INTO learning_resume (user_id, rtt_lesson_id, seconds) VALUES ($1, $2, $3)", [user, at, seconds]);
    const count = async (where: string, id: string) => (await w.c.query(`SELECT 1 FROM learning_resume WHERE ${where} = $1`, [id])).rowCount;

    await place(w.teacher.id, lesson, 0);
    await assert.rejects(place(w.teacher.id, lesson, 30), violates("learning_resume_pk"));
    await assert.rejects(place(w.teacher.id, other, -1), violates("learning_resume_seconds_check"));
    await assert.rejects(place(w.teacher.id, other, null), (e: PgError) => e.code === "23502");
    await assert.rejects(place(w.teacher.id, randomUUID(), 5), (e: PgError) => e.code === "23503");
    await place(w.teacher.id, other, 90);
    await place(w.mentor.id, other, 7);

    await w.c.query("DELETE FROM rtt_lessons WHERE id = $1", [other]);
    assert.equal(await count("rtt_lesson_id", other), 0, "with the lesson");
    const gone = await w.user("Gone", "teacher");
    await place(gone.id, lesson, 3);
    await w.c.query("DELETE FROM users WHERE id = $1", [gone.id]);
    assert.equal(await count("user_id", gone.id), 0, "with the login");
    assert.equal(await count("user_id", w.teacher.id), 1, "and nothing else");
    const index = await w.c.query("SELECT 1 FROM pg_indexes WHERE tablename = 'learning_resume' AND indexdef LIKE '%(rtt_lesson_id)'");
    assert.equal(index.rowCount, 1, "found by lesson too");
  } finally {
    await w.cleanup();
  }
});

test("the sync log takes the four new kinds, and goes without an enrolment for the two of RTT only", { skip }, async () => {
  const w = await rttWorld("synckind");
  try {
    const insert = (c: Client, kind: string, enrolment: string | null) =>
      c.query(
        `INSERT INTO sync_mutations (id, user_id, device_id, enrolment_id, record_id, kind, digest, result) VALUES ($1, $2, $3, $4, $5, $6, 'a-9', 'accepted')`,
        [randomUUID(), w.teacher.id, randomUUID(), enrolment, randomUUID(), kind],
      );
    for (const kind of ["rttTick", "rttPlace"]) {
      await insert(w.c, kind, null);
      await insert(w.c, kind, randomUUID());
    }
    for (const kind of ["task", "taskSubmit", "answers"]) await insert(w.c, kind, randomUUID());
    for (const kind of ["task", "taskSubmit", "answers", "parts", "resume", "note", "noteDelete", "copyResolve", "finish", "submit"]) {
      await assert.rejects(insert(w.c, kind, null), violates("sync_mutations_enrolment_check"), kind);
    }
    await assert.rejects(insert(w.c, "rttQuiz", randomUUID()), violates("sync_mutations_kind_check"));
  } finally {
    await w.cleanup();
  }
});
