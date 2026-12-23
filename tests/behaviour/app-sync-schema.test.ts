// The tables of the phone app's sync (migration 0054 and _post/031), written to
// directly: what the keys, the checks and the guards accept and refuse, and the
// file a video is downloaded as. All text is invented.

import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Client } from "pg";
import { needsDatabase, withClient } from "./_harness.js";
import { workbookWorld } from "./_workbook-world.js";

const skip = needsDatabase();
type PgError = { code?: string; constraint?: string };
const violates = (constraint: string) => (e: PgError) => e.constraint === constraint;
const TABLES = ["app_devices", "sync_mutations"];

// remove-0054.sql is run by hand on a disposable copy, never by a test: it alters tables other test files are using.
test("remove-0054.sql names every table, function, trigger, column and ledger row that 0054 and _post/031 added", () => {
  const read = (path: string) => readFileSync(resolve(fileURLToPath(import.meta.url), "../../..", path), "utf8");
  const remove = read("specs/174-ascend-workbook/contracts/remove-0054.sql");
  const migration = read("packages/db/src/migrations/0054_app_sync.sql");
  const guards = read("packages/db/src/migrations/_post/031_app_sync_guards.sql");
  const journal = JSON.parse(read("packages/db/src/migrations/meta/_journal.json")) as { entries: Array<{ when: number; tag: string }> };
  const names = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map((m) => m[1]).sort();

  assert.deepEqual(names(migration, /^CREATE TABLE "(\w+)"/gm), TABLES);
  assert.deepEqual(names(remove.match(/^DROP TABLE [^;]+;/m)?.[0] ?? "", /public\.(\w+)/g), TABLES);
  assert.deepEqual(names(migration, /ADD COLUMN "(\w+)"/g), ["offline_file_id"]);
  assert.deepEqual(names(remove, /DROP COLUMN (\w+)/g), ["offline_file_id"]);
  const functions = names(guards, /^CREATE OR REPLACE FUNCTION public\.(\w+)\(\)/gm);
  assert.equal(functions.length, 2);
  assert.deepEqual(names(remove.match(/^DROP FUNCTION [^;]+;/m)?.[0] ?? "", /public\.(\w+)\(\)/g), functions);
  assert.deepEqual(names(guards, /^REVOKE EXECUTE ON FUNCTION public\.(\w+)\(\) FROM PUBLIC;/gm), functions);
  const onExisting = [...guards.matchAll(/^DROP TRIGGER IF EXISTS (\w+) ON public\.(\w+);/gm)].filter((m) => !TABLES.includes(m[2]!)).map((m) => `${m[1]} ${m[2]}`);
  assert.deepEqual(onExisting, ["learning_media_offline_file learning_media"]);
  assert.deepEqual([...remove.matchAll(/^DROP TRIGGER IF EXISTS (\w+) ON public\.(\w+);/gm)].map((m) => `${m[1]} ${m[2]}`), onExisting);
  const when = journal.entries.find((e) => e.tag === "0054_app_sync")?.when;
  assert.deepEqual([...new Set(remove.match(/\b\d{13}\b/g))], [String(when)]);
  // The kinds a file could have before 0054 are the ones it goes back to.
  const kinds = (sql: string) => sql.match(/files_kind_check[^;]+IN \(([^)]+)\)/)?.[1]?.replace(/\s/g, "");
  assert.equal(`${kinds(remove)},'video_offline'`, kinds(migration));
});

/** Runs `body` in the workbook's test world; the rows of these two tables go first. */
const inWorld = (label: string, body: (x: Awaited<ReturnType<typeof workbookWorld>>, c: Client) => Promise<void>) =>
  withClient(async (c) => {
    const x = await workbookWorld(c, label);
    try {
      await body(x, c);
    } finally {
      for (const table of TABLES) await c.query(`DELETE FROM ${table} WHERE user_id IN (SELECT id FROM users WHERE email LIKE $1)`, [`%.${x.t}@example.test`]);
      await x.finish();
    }
  });
const insert = (c: Client, table: string, values: Record<string, unknown>) => {
  const keys = Object.keys(values);
  return c.query(`INSERT INTO ${table} (${keys.join(", ")}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(", ")})`, Object.values(values));
};

test("a decided change: one row for its id for ever, a known kind and result, a code and no words; it goes with the login", { skip }, async () => {
  await inWorld("syncrow", async (x, c) => {
    const [a, b] = [await x.person("a"), await x.person("b")];
    const row = (values: Record<string, unknown> = {}) => ({
      id: randomUUID(), user_id: a.user, device_id: randomUUID(), enrolment_id: a.enrolment, record_id: randomUUID(), kind: "answers", digest: "a-9", result: "accepted", attempt: 1, revision: 1, ...values,
    });
    const first = row();
    await insert(c, "sync_mutations", first);
    await assert.rejects(insert(c, "sync_mutations", row({ id: first.id, user_id: b.user })), violates("sync_mutations_pkey"));
    for (const kind of ["answers", "parts", "resume", "note", "noteDelete", "copyResolve", "finish", "submit"]) await insert(c, "sync_mutations", row({ kind }));
    await assert.rejects(insert(c, "sync_mutations", row({ kind: "score" })), violates("sync_mutations_kind_check"));
    for (const [result, error] of [["wait", "x"], ["accepted", "closed"], ["refused", null], ["conflict", null]]) {
      await assert.rejects(insert(c, "sync_mutations", row({ result, error })), violates("sync_mutations_result_check"), `${result} ${error}`);
    }
    await insert(c, "sync_mutations", row({ result: "conflict", error: "revision_conflict" }));
    await assert.rejects(insert(c, "sync_mutations", row({ result: "refused", error: "Her own words" })), violates("sync_mutations_error_check"));

    // The first answer stays the answer.
    await assert.rejects(c.query("UPDATE sync_mutations SET result = 'refused', error = 'closed' WHERE id = $1", [first.id]), violates("sync_mutations_final"));
    await assert.rejects(c.query("UPDATE sync_mutations SET user_id = $2 WHERE id = $1", [first.id, b.user]), violates("sync_mutations_final"));
    // What the clean-up does.
    assert.equal((await c.query("DELETE FROM sync_mutations WHERE id = $1", [first.id])).rowCount, 1);

    const { rows } = await c.query("SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'sync_mutations' AND data_type NOT IN ('uuid', 'integer', 'timestamp with time zone') ORDER BY 1");
    assert.deepEqual(rows.map((r) => r.column_name), ["digest", "error", "kind", "result"], "no column that could hold what she wrote");
    await assert.rejects(insert(c, "sync_mutations", row({ digest: "abcd" })), /too long/, "nor enough of a digest to find it by guessing");

    const gone = await x.f.user("member", "gone");
    await insert(c, "sync_mutations", row({ user_id: gone }));
    await insert(c, "app_devices", { user_id: gone, device_id: randomUUID(), platform: "android", app_version: "1.0.0" });
    await c.query("DELETE FROM users WHERE id = $1", [gone]);
    for (const table of TABLES) assert.equal((await c.query(`SELECT 1 FROM ${table} WHERE user_id = $1`, [gone])).rowCount, 0, table);
  });
});

test("a phone: a row for each person who uses it, a push token in one row only, none once signed out", { skip }, async () => {
  await inWorld("syncdev", async (x, c) => {
    const [a, b] = [await x.person("a"), await x.person("b")];
    const device = { device_id: randomUUID(), platform: "android", app_version: "1.0.0" };
    const token = `token-${x.t}`;
    await insert(c, "app_devices", { user_id: a.user, ...device, push_token: token });
    await insert(c, "app_devices", { user_id: b.user, ...device });
    await assert.rejects(insert(c, "app_devices", { user_id: a.user, ...device }), violates("app_devices_pk"));
    await assert.rejects(c.query("UPDATE app_devices SET push_token = $2 WHERE user_id = $1", [b.user, token]), violates("app_devices_push_token_uq"));
    await assert.rejects(c.query("UPDATE app_devices SET revoked_at = now() WHERE user_id = $1", [a.user]), violates("app_devices_revoked_check"));
    await c.query("UPDATE app_devices SET revoked_at = now(), push_token = NULL WHERE user_id = $1", [a.user]);
    await c.query("UPDATE app_devices SET push_token = $2 WHERE user_id = $1", [b.user, token]);
    await assert.rejects(insert(c, "app_devices", { user_id: a.user, ...device, device_id: randomUUID(), platform: "web" }), violates("app_devices_platform_check"));
  });
});

test("the file a video is downloaded as belongs to one video record, and is whole", { skip }, async () => {
  await inWorld("syncfile", async (x, c) => {
    let n = 0;
    const file = (values: Record<string, unknown> = {}) =>
      x.f.row("files", { bucket: "videos-original", object_key: `test/${x.t}/${++n}.mp4`, mime_type: "video/mp4", kind: "video_offline", status: "stored", size_bytes: 1000, checksum_sha256: "a".repeat(64), ...values });
    const video = async () => {
      const original = await file({ kind: "video_original", size_bytes: null, checksum_sha256: null });
      const id = await x.f.row("video_submissions", { file_id: original, source: "direct", status: "queued", context_type: "generic", submitted_by_user_id: x.admin });
      return x.media({ kind: "video", video_submission_id: id });
    };
    const attach = (media: string, id: string | null) => c.query("UPDATE learning_media SET offline_file_id = $2 WHERE id = $1", [media, id]);
    const [first, second, text] = [await video(), await video(), await x.media()];
    const whole = await file();
    await attach(first, whole);
    await assert.rejects(attach(second, whole), violates("learning_media_offline_file_id_unique"), "one file, one record");
    await assert.rejects(attach(text, await file()), violates("learning_media_offline_file_check"), "only of a video");
    const wrong: [string, Record<string, unknown>][] = [
      ["another kind", { kind: "attachment" }],
      ["the original", { kind: "video_original" }],
      ["still being made", { status: "uploading" }],
      ["without its size", { size_bytes: null }],
      ["empty", { size_bytes: 0 }],
      ["without its checksum", { checksum_sha256: null }],
      ["a checksum in another form", { checksum_sha256: "A".repeat(64) }],
      ["not an MP4", { mime_type: "video/webm" }],
      ["deleted", { deleted_at: new Date() }],
    ];
    for (const [label, values] of wrong) await assert.rejects(attach(second, await file(values)), violates("learning_media_offline_file"), label);
    await assert.rejects(c.query("DELETE FROM files WHERE id = $1", [whole]), violates("learning_media_offline_file_id_files_id_fk"));
    // A better one takes its place, and the record can do without again.
    await attach(first, await file());
    await attach(first, null);
    // Withdrawn, the record can never change again: it has to let go of the file in that same step, or keeps it for ever.
    await attach(first, await file());
    const withdraw = (more: string) => c.query(`UPDATE learning_media SET rights_status = 'withdrawn', withdrawn_at = now(), withdrawn_reason = 'Invented', offline_allowed = false${more} WHERE id = $1`, [first]);
    await assert.rejects(withdraw(""), violates("learning_media_offline_file_check"));
    await withdraw(", offline_file_id = NULL");
    // The kinds a file could have before are still there.
    for (const kind of ["video_original", "hls_master", "hls_segment", "poster", "pdf", "attachment"]) await file({ kind });
    await assert.rejects(file({ kind: "video" }), violates("files_kind_check"));
  });
});
