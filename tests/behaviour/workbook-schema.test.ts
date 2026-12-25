// The workbook's tables (migration 0053), written to directly: what the keys,
// foreign keys and checks accept and refuse. The rules that need a trigger are
// in workbook-guards.test.ts.

import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { needsDatabase, withClient } from "./_harness.js";
import { ASCEND, beforeTheRule, daysFromNow, workbookWorld } from "./_workbook-world.js";

const skip = needsDatabase();
type PgError = { code?: string; constraint?: string };
const violates = (constraint: string) => (e: PgError) => e.constraint === constraint;
const RTT = "00000000-0000-0000-0000-000000000101";
const RTT_ALL = "00000000-0000-0000-0000-000000000201";
const TABLES = [
  "learning_media", "workbook_activities", "workbook_activity_versions", "workbook_modules", "workbook_notes",
  "workbook_progress", "workbook_releases", "workbook_saved_copies", "workbook_version_media",
];

// remove-0053.sql is run by hand on a disposable copy, never by a test: it alters tables other test files are using.
test("remove-0053.sql names every table, function, trigger and ledger row the workbook added", () => {
  const read = (path: string) => readFileSync(resolve(fileURLToPath(import.meta.url), "../../..", path), "utf8");
  const remove = read("specs/174-ascend-workbook/contracts/remove-0053.sql");
  const migration = read("packages/db/src/migrations/0053_ascend_workbook.sql");
  const guards = read("packages/db/src/migrations/_post/030_ascend_workbook_guards.sql");
  const journal = JSON.parse(read("packages/db/src/migrations/meta/_journal.json")) as { entries: Array<{ when: number; tag: string }> };
  const names = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map((m) => m[1]).sort();

  const dropped = remove.match(/^DROP TABLE [^;]+;/m)?.[0] ?? "";
  assert.deepEqual(names(migration, /^CREATE TABLE "(\w+)"/gm), TABLES);
  assert.deepEqual(names(dropped, /public\.(\w+)/g), TABLES);
  const added = names(migration, /ALTER TABLE "assignment_submissions" ADD COLUMN "(\w+)"/g);
  assert.deepEqual(names(remove, /DROP COLUMN (\w+)/g), added);
  const functions = names(guards, /^CREATE OR REPLACE FUNCTION public\.(\w+)\(\)/gm);
  assert.deepEqual(names(remove.match(/^DROP FUNCTION [^;]+;/m)?.[0] ?? "", /public\.(\w+)\(\)/g), functions);
  assert.deepEqual(names(guards, /^REVOKE EXECUTE ON FUNCTION public\.(\w+)\(\) FROM PUBLIC;/gm), functions);
  // Triggers on the new tables go with them; the ones on existing tables are dropped one by one.
  const onExisting = [...guards.matchAll(/^DROP TRIGGER IF EXISTS (\w+) ON public\.(\w+);/gm)].filter((m) => !TABLES.includes(m[2]!)).map((m) => `${m[1]} ${m[2]}`);
  assert.equal(onExisting.length, 6);
  assert.deepEqual([...remove.matchAll(/^DROP TRIGGER IF EXISTS (\w+) ON public\.(\w+);/gm)].map((m) => `${m[1]} ${m[2]}`), onExisting);
  const when = journal.entries.find((e) => e.tag === "0053_ascend_workbook")?.when;
  assert.deepEqual([...new Set(remove.match(/\b\d{13}\b/g))], [String(when)]);
});

test("ten tables (workbook_reviews is 0058), each with row-level security on; the four submission columns are empty by default", { skip }, async () => {
  await withClient(async (c) => {
    const { rows } = await c.query(
      `SELECT relname, relrowsecurity FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND (relname LIKE 'workbook\\_%' OR relname = 'learning_media') ORDER BY relname`,
    );
    assert.deepEqual(rows, [...TABLES, "workbook_reviews"].sort().map((relname) => ({ relname, relrowsecurity: true })));
    const cols = await c.query(
      `SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'assignment_submissions' AND column_name IN ('activity_version_id', 'answers', 'revision', 'submit_key') ORDER BY 1`,
    );
    assert.deepEqual(cols.rows, [
      { column_name: "activity_version_id", data_type: "uuid", is_nullable: "YES", column_default: null },
      { column_name: "answers", data_type: "jsonb", is_nullable: "YES", column_default: null },
      { column_name: "revision", data_type: "integer", is_nullable: "NO", column_default: "0" },
      { column_name: "submit_key", data_type: "uuid", is_nullable: "YES", column_default: null },
    ]);
  });
});

test("everything stays inside its programme and its activity", { skip }, async () => {
  await withClient(async (c) => {
    const x = await workbookWorld(c, "wb-keys");
    try {
      const w = await x.workbook("submit");
      const other = await x.workbook("confirm");
      const p = await x.person("a");

      const rttPhase = (await c.query(`SELECT id FROM phases WHERE programme_id = $1 LIMIT 1`, [RTT])).rows[0]?.id ?? randomUUID();
      await assert.rejects(x.insert("workbook_modules", { programme_id: ASCEND, phase_id: rttPhase, code: `P${x.t.slice(-8)}`, content: {} }), violates("workbook_modules_phase_fk"), "a phase of another programme");
      await assert.rejects(x.activity("confirm", { programme_id: RTT }), violates("workbook_activities_module_fk"), "an activity of another programme's module");
      await assert.rejects(x.activity("confirm", { code: "A1" }), violates("workbook_activities_module_code_uq"), "one code per module");

      const more = await x.newCohort("more");
      const row = { programme_id: ASCEND, activity_id: other.activity, cohort_id: more, version_id: other.version, done_policy: "confirm" };
      await assert.rejects(x.insert("workbook_releases", { ...row, cohort_id: RTT_ALL }), violates("workbook_releases_cohort_fk"), "a cohort of another programme");
      await assert.rejects(x.insert("workbook_releases", { ...row, version_id: w.version }), violates("workbook_releases_version_fk"), "a version of another activity");
      await assert.rejects(x.insert("workbook_releases", { ...row, cohort_id: other.cohort }), violates("workbook_releases_activity_cohort_uq"), "one release per activity and cohort");
      await assert.rejects(x.insert("workbook_releases", { ...row, done_policy: "submit" }), violates("workbook_releases_assignment_check"), "submit needs a task");
      const task = await x.f.row("assignments", { programme_id: ASCEND, cohort_id: more, title: `Task ${x.t}`, requires_review: false });
      await assert.rejects(x.insert("workbook_releases", { ...row, assignment_id: task }), violates("workbook_releases_assignment_check"), "confirm has none");
      const rttTask = await x.f.row("assignments", { programme_id: RTT, cohort_id: RTT_ALL, title: `Task ${x.t}`, requires_review: false });
      await assert.rejects(x.insert("workbook_releases", { ...row, done_policy: "submit", assignment_id: rttTask }), violates("workbook_releases_assignment_fk"), "a task of another programme");

      await assert.rejects(x.start(p, w, { version_id: other.version }), violates("workbook_progress_version_fk"), "progress on another activity's version");
      await assert.rejects(x.note(p, w, "n", { version_id: other.version }), violates("workbook_notes_version_fk"));
      await assert.rejects(x.savedCopy(p, w, {}, { version_id: other.version }), violates("workbook_saved_copies_version_fk"));
      await x.start(p, w);
      await assert.rejects(x.start(p, w), violates("workbook_progress_enrolment_activity_uq"), "one progress row per person and activity");

      // One current note per question; a deleted one makes room.
      const first = await x.note(p, w);
      await assert.rejects(x.note(p, w), violates("workbook_notes_current_uq"));
      await c.query(`UPDATE workbook_notes SET body = '', deleted_at = now(), revision = revision + 1 WHERE id = $1`, [first]);
      await x.note(p, w);
      await assert.rejects(x.note(p, w, "again", { id: first, block_id: "own-note-2" }), violates("workbook_notes_pkey"), "the client's id names one note");

      // Content in use cannot go.
      await assert.rejects(c.query(`DELETE FROM workbook_modules WHERE id = $1`, [x.module]), violates("workbook_activities_module_fk"));
      await assert.rejects(c.query(`DELETE FROM assignments WHERE id = $1`, [w.assignment]), violates("workbook_releases_assignment_fk"));
    } finally {
      await x.finish();
    }
  });
});

test("a version: numbered once, one draft per activity, an object of at most 2 MB", { skip }, async () => {
  await withClient(async (c) => {
    const x = await workbookWorld(c, "wb-version");
    try {
      const a = await x.activity("confirm");
      const v1 = await x.version(a, { publish: false });
      await assert.rejects(x.version(a, { publish: false }), violates("workbook_activity_versions_draft_uq"), "a second draft");
      await x.publish(v1);
      const v2 = await x.version(a, { publish: false });
      const raw = (values: Record<string, unknown>) => c.query(`UPDATE workbook_activity_versions SET ${Object.keys(values).map((k, i) => `${k} = $${i + 2}`).join(", ")} WHERE id = $1`, [v2, ...Object.values(values)]);
      await assert.rejects(raw({ version_no: 1 }), violates("workbook_activity_versions_activity_no_uq"));
      await assert.rejects(raw({ definition: "[]" }), violates("workbook_activity_versions_definition_check"));
      await assert.rejects(raw({ content_sha256: "ABC" }), violates("workbook_activity_versions_sha_check"));
      await assert.rejects(raw({ published_at: daysFromNow(0), published_by_user_id: x.admin }), violates("workbook_activity_versions_published_check"), "published without its hash");
      // {"a": "xx…"} is 9 characters around the text.
      await raw({ definition: JSON.stringify({ a: "x".repeat(2 * 1024 * 1024 - 9) }) });
      await assert.rejects(raw({ definition: JSON.stringify({ a: "x".repeat(2 * 1024 * 1024 - 8) }) }), violates("workbook_activity_versions_definition_check"));
    } finally {
      await x.finish();
    }
  });
});

test("a rights record has the one source its kind needs, and offline use needs approved rights", { skip }, async () => {
  await withClient(async (c) => {
    const x = await workbookWorld(c, "wb-media");
    try {
      const file = await x.f.row("files", { bucket: "documents", object_key: `workbook/${x.t}.pdf`, mime_type: "application/pdf", kind: "attachment", status: "stored" });
      const original = await x.f.row("files", { bucket: "videos-original", object_key: `workbook/${x.t}.mp4`, mime_type: "video/mp4", kind: "video_original", status: "stored" });
      const video = await x.f.row("video_submissions", { file_id: original, source: "direct", context_type: "generic" });

      await x.media({ kind: "video", video_submission_id: video });
      await x.media({ kind: "file", file_id: file });
      await x.media({ kind: "text" });
      await x.media({ kind: "link" });
      await assert.rejects(x.media({ kind: "file", file_id: file }), violates("learning_media_file_id_unique"), "one record per file");
      await assert.rejects(x.media({ kind: "video", video_submission_id: video }), violates("learning_media_video_submission_id_unique"), "one record per video");
      await assert.rejects(x.media({ kind: "video" }), violates("learning_media_source_check"), "a video without its video");
      await assert.rejects(x.media({ kind: "text", file_id: original }), violates("learning_media_source_check"), "a text with a file");
      await assert.rejects(x.media({ kind: "video", video_submission_id: video, file_id: original }), violates("learning_media_source_check"), "two sources");
      await assert.rejects(x.media({ kind: "audio" }), violates("learning_media_kind_check"));

      const fresh = await c.query(`INSERT INTO learning_media (kind, title) VALUES ('text', $1) RETURNING id, rights_status, offline_allowed`, [`Invented ${x.t}`]);
      x.f.defer(`DELETE FROM learning_media WHERE id = $1`, [fresh.rows[0].id]);
      assert.deepEqual([fresh.rows[0].rights_status, fresh.rows[0].offline_allowed], ["pending", false], "nothing is allowed until someone says so");
      await assert.rejects(x.media({ rights_status: "pending", offline_allowed: true }), violates("learning_media_offline_check"));
      await x.media({ offline_allowed: true });
      await assert.rejects(x.media({ rights_status: "withdrawn" }), violates("learning_media_withdrawn_check"), "withdrawn without a date");
      await assert.rejects(x.media({ rights_status: "withdrawn", withdrawn_at: daysFromNow(0) }), violates("learning_media_withdrawn_check"), "withdrawn without a reason");
      await assert.rejects(x.media({ rights_status: "refused" }), violates("learning_media_rights_check"));
      await x.media({ captions: { en: "WEBVTT" }, transcript: { en: "Invented" }, chapters: JSON.stringify([{ at: 0 }]) });
      await assert.rejects(x.media({ captions: JSON.stringify(["en"]) }), violates("learning_media_captions_check"));
      await assert.rejects(c.query(`DELETE FROM video_submissions WHERE id = $1`, [video]), violates("learning_media_video_submission_id_video_submissions_id_fk"), "a video with a rights record stays");
    } finally {
      await x.finish();
    }
  });
});

test("the shapes of a release, a progress row and a saved copy", { skip }, async () => {
  await withClient(async (c) => {
    const x = await workbookWorld(c, "wb-shape");
    try {
      const w = await x.workbook("confirm");
      const p = await x.person("a");
      await assert.rejects(x.activity("score" as never), violates("workbook_activities_policy_check"));
      await assert.rejects(x.activity("confirm", { session_phase: "during" }), violates("workbook_activities_phase_check"));
      await x.activity("confirm", { session_phase: "before", minutes: 25 });
      await assert.rejects(c.query(`UPDATE workbook_releases SET session_phase = 'later' WHERE id = $1`, [w.release]), violates("workbook_releases_phase_check"));

      await assert.rejects(x.start(p, w, { version_id: null }), violates("workbook_progress_start_check"), "started without a version");
      await assert.rejects(x.start(p, w, { started_at: null, version_id: null, parts: '["start"]' }), violates("workbook_progress_start_check"), "parts without a start");
      await assert.rejects(x.start(p, w, { parts: "{}" }), violates("workbook_progress_shape_check"));
      await assert.rejects(x.start(p, w, { resume: "[]" }), violates("workbook_progress_shape_check"));
      const { rows } = await c.query(`SELECT parts, resume, revision, done_at, exempt_at FROM workbook_progress WHERE id = $1`, [await x.start(p, w)]);
      assert.deepEqual(rows[0], { parts: [], resume: {}, revision: 1, done_at: null, exempt_at: null });

      await assert.rejects(x.savedCopy(p, w, {}, { kind: "draft" }), violates("workbook_saved_copies_kind_check"));
      await assert.rejects(x.savedCopy(p, w, {}, { kind: "note" }), violates("workbook_saved_copies_kind_check"), "a note's copy names its question");
      await assert.rejects(x.savedCopy(p, w, {}, { reason: "other" }), violates("workbook_saved_copies_reason_check"));
      await x.savedCopy(p, w, { text: "Invented" }, { kind: "note", reason: "note_conflict", block_id: "own-note" });
    } finally {
      await x.finish();
    }
  });
});

test("removing a login removes its private text and keeps the content it published", { skip }, async () => {
  await withClient(async (c) => {
    const x = await workbookWorld(c, "wb-login");
    try {
      const w = await x.workbook("confirm");
      const p = await x.person("a");
      await x.note(p, w);
      await x.savedCopy(p, w);
      const q = await x.person("b");
      const exempted = await x.insert("workbook_progress", {
        programme_id: ASCEND, enrolment_id: q.enrolment, activity_id: w.activity, exempt_at: daysFromNow(0), exempt_by_user_id: x.admin, exempt_reason: "Invented reason",
      });

      await assert.rejects(c.query(`DELETE FROM users WHERE id = $1`, [p.user]), (e: PgError) => e.code === "23503", "a participant's login is unlinked first");
      // Once she has written here her login stays.
      const unlink = `UPDATE ascend_participants SET user_id = NULL WHERE id = $1`;
      await assert.rejects(c.query(unlink, [p.participant]), (e: PgError) => e.constraint === "ascend_login_fixed");
      // One unlinked before that rule: removing it takes its private text with it.
      await beforeTheRule(c, unlink, [p.participant]);
      await c.query(`DELETE FROM users WHERE id = $1`, [p.user]);
      const left = await c.query(`SELECT (SELECT count(*) FROM workbook_notes WHERE activity_id = $1)::int AS notes, (SELECT count(*) FROM workbook_saved_copies WHERE activity_id = $1)::int AS copies`, [w.activity]);
      assert.deepEqual(left.rows[0], { notes: 0, copies: 0 });

      // The administrator who published and exempted.
      await c.query(`DELETE FROM users WHERE id = $1`, [x.admin]);
      const version = (await c.query(`SELECT published_at, published_by_user_id FROM workbook_activity_versions WHERE id = $1`, [w.version])).rows[0];
      assert.ok(version.published_at && version.published_by_user_id === null);
      const row = (await c.query(`SELECT exempt_reason, exempt_by_user_id, revision FROM workbook_progress WHERE id = $1`, [exempted])).rows[0];
      assert.deepEqual(row, { exempt_reason: "Invented reason", exempt_by_user_id: null, revision: 1 });
    } finally {
      await x.finish();
    }
  });
});
