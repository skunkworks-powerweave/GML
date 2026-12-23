// The database of WP 7.5 (migration 0057), written to directly: what is kept of
// an interactive module opened from the phone. All text is invented.

import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { needsDatabase } from "./_harness.js";
import { rttWorld, type RttWorld } from "./_rtt-world.js";

const skip = needsDatabase();
type PgError = { code?: string; constraint?: string };
const violates = (constraint: string) => (e: PgError) => e.constraint === constraint;

// remove-0057.sql is run by hand on a disposable copy, never by a test.
test("remove-0057.sql names what 0057 added and nothing else", () => {
  const read = (path: string) => readFileSync(resolve(fileURLToPath(import.meta.url), "../../..", path), "utf8");
  const journal = JSON.parse(read("packages/db/src/migrations/meta/_journal.json")) as { entries: Array<{ when: number; tag: string }> };
  const entry = journal.entries.find((e) => e.tag.startsWith("0057_"));
  assert.ok(entry, "there is a migration 0057");
  const migration = read(`packages/db/src/migrations/${entry.tag}.sql`);
  const remove = read("specs/174-ascend-workbook/contracts/remove-0057.sql");
  const names = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map((m) => m[1]).sort();

  assert.deepEqual(names(migration, /^CREATE TABLE "(\w+)"/gm), ["scorm_launches"]);
  assert.deepEqual(names(remove.match(/^DROP TABLE [^;]+;/m)?.[0] ?? "", /public\.(\w+)/g), ["scorm_launches"]);
  // Nothing of an earlier migration is touched, so there is nothing to put back.
  assert.doesNotMatch(migration.replace(/ALTER TABLE "scorm_launches"/g, ""), /\b(ALTER|DROP|UPDATE "|DELETE FROM)\b/);
  assert.deepEqual([...new Set(remove.match(/\b\d{13}\b/g))], [String(entry.when)]);
});

const hex = () => randomBytes(32).toString("hex");
const raw = () => randomBytes(32).toString("base64url");

async function pkg(w: RttWorld): Promise<string> {
  const subject = await w.subject();
  const { rows } = await w.c.query(
    `INSERT INTO scorm_packages (rtt_subject_id, title, launch_path, file_count, total_bytes) VALUES ($1, 'Invented', 'index.html', 0, 0) RETURNING id`,
    [subject],
  );
  return rows[0].id as string;
}

type Launch = { ticket?: string | null; user?: string | null; pkg?: string | null; session?: string | null; opened?: boolean; sessionUntil?: boolean };
const insert = (w: RttWorld, packageId: string, o: Launch = {}) =>
  w.c.query(
    `INSERT INTO scorm_launches (ticket_hash, user_id, auth_session_id, package_id, expires_at, opened_at, session_hash, session_expires_at)
     VALUES ($1, $2, $3, $4, now() + interval '60 seconds', $5, $6, $7)`,
    [
      o.ticket === undefined ? hex() : o.ticket,
      o.user === undefined ? w.teacher.id : o.user,
      randomUUID(),
      o.pkg === undefined ? packageId : o.pkg,
      o.opened ? new Date() : null,
      o.session ?? null,
      o.sessionUntil ? new Date(Date.now() + 3_600_000) : null,
    ],
  );

test("a launch is kept as hashes only, is opened whole or not at all, and goes with its person and its module", { skip }, async () => {
  const w = await rttWorld("slaunch");
  try {
    const id = await pkg(w);
    // The value itself (43 characters of base64url) cannot be stored in either place.
    await assert.rejects(insert(w, id, { ticket: raw() }), violates("scorm_launches_ticket_hash_check"));
    await assert.rejects(insert(w, id, { opened: true, sessionUntil: true, session: raw() }), violates("scorm_launches_session_hash_check"));
    // Opened, the hash of the window's cookie and its end come together.
    await assert.rejects(insert(w, id, { opened: true }), violates("scorm_launches_opened_check"));
    await assert.rejects(insert(w, id, { session: hex() }), violates("scorm_launches_opened_check"));
    await assert.rejects(insert(w, id, { opened: true, session: hex() }), violates("scorm_launches_opened_check"));
    await assert.rejects(insert(w, id, { user: null }), (e: PgError) => e.code === "23502");
    await assert.rejects(insert(w, id, { pkg: null }), (e: PgError) => e.code === "23502");
    await assert.rejects(insert(w, id, { user: randomUUID() }), (e: PgError) => e.code === "23503");
    await assert.rejects(insert(w, id, { pkg: randomUUID() }), (e: PgError) => e.code === "23503");

    const ticket = hex();
    const session = hex();
    await insert(w, id, { ticket, opened: true, session, sessionUntil: true });
    await assert.rejects(insert(w, id, { ticket }), violates("scorm_launches_pkey"));
    await assert.rejects(insert(w, id, { opened: true, session, sessionUntil: true }), violates("scorm_launches_session_hash_unique"));

    const count = async (where: string, value: string) => (await w.c.query(`SELECT 1 FROM scorm_launches WHERE ${where} = $1`, [value])).rowCount;
    const gone = await w.user("Gone", "teacher");
    await insert(w, id, { user: gone.id });
    await w.c.query("DELETE FROM users WHERE id = $1", [gone.id]);
    assert.equal(await count("user_id", gone.id), 0, "with the login");
    const other = await pkg(w);
    await insert(w, other);
    await w.c.query("DELETE FROM scorm_packages WHERE id = $1", [other]);
    assert.equal(await count("package_id", other), 0, "with the module");
    assert.equal(await count("package_id", id), 1, "and nothing else");
  } finally {
    await w.cleanup();
  }
});
