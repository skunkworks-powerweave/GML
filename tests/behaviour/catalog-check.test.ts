// The read-only catalog check (spec 172, task P0-06) that IT runs against
// production before every schema release.
//
// Two properties matter: it can never write (everything runs inside
// BEGIN READ ONLY, and the script contains no write statement at all), and its
// expected manifest is the schema this repo's migrations produce -- so a schema
// change that forgets to regenerate catalog-expected.json fails here, not on the
// day IT compares production against it.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DATABASE_URL, needsDatabase, withRlsProbeLock } from "./_harness.js";

const here = fileURLToPath(import.meta.url);
const SCRIPT = resolve(here, "..", "..", "..", "packages/db/scripts/catalog-check.ts");
const TSX_LOADER = pathToFileURL(createRequire(here).resolve("tsx")).href;
const RTT = "00000000-0000-0000-0000-000000000101";
const RTT_ALL = "00000000-0000-0000-0000-000000000201";

test("catalog check contains no write statement and runs read-only", () => {
  const src = readFileSync(SCRIPT, "utf8").replace(/\/\/.*$/gm, "");
  assert.match(src, /BEGIN TRANSACTION READ ONLY/);
  assert.match(src, /ROLLBACK/);
  assert.doesNotMatch(src, /\b(INSERT|UPDATE|DELETE|TRUNCATE|ALTER|CREATE|DROP|GRANT|REVOKE|COPY)\b/);
});

test("catalog check matches the expected manifest on a migrated database", { skip: needsDatabase() }, async () => {
  const cwd = mkdtempSync(join(tmpdir(), "catalog-"));
  try {
    // Shared: rls-every-deploy and seed-bootstrap briefly add public tables under the exclusive lock.
    const run = await withRlsProbeLock("shared", async () =>
      spawnSync(process.execPath, ["--import", TSX_LOADER, SCRIPT], {
        cwd,
        env: { ...process.env, DATABASE_URL: DATABASE_URL!, DOTENV_CONFIG_PATH: join(cwd, "no-such.env") },
        encoding: "utf8",
        timeout: 120_000,
      }),
    );
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stderr, /manifest: match/);
    const report = JSON.parse(run.stdout);
    assert.equal(report.schema.foreignLedgerRows, 0);
    assert.deepEqual(report.schema.tablesWithRlsOff, []);
    assert.equal(report.invariants.appFunctionsExecutableByPublic, 0, "PUBLIC may run none of the app's functions");
    // _post/024's dry run, as counts only.
    assert.deepEqual(Object.keys(report.shapes.rttBackfillPreview), ["activeTeachers", "activeWithRttEnrolment", "inactiveWithEvidence", "inactiveWithoutEvidence"]);
    assert.ok(Object.values(report.shapes.rttBackfillPreview).every((n) => Number.isInteger(n)));
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("a broken post-deploy invariant fails the check (QR-03)", { skip: needsDatabase() }, async () => {
  const { withClient, tag } = await import("./_harness.js");
  const cwd = mkdtempSync(join(tmpdir(), "catalog-"));
  try {
    await withRlsProbeLock("exclusive", async () =>
      withClient(async (c) => {
        const t = tag("invariant");
        const one = async (sql: string, p: unknown[]) => (await c.query(sql, p)).rows[0].id as string;
        const d = await one(`INSERT INTO districts (name, code) VALUES ($1, $2) RETURNING id`, [`D ${t}`, t.slice(-12)]);
        const z = await one(`INSERT INTO zones (district_id, name) VALUES ($1, 'z') RETURNING id`, [d]);
        const s = await one(`INSERT INTO schools (zone_id, name, code) VALUES ($1, 's', $2) RETURNING id`, [z, t.slice(-12)]);
        // A teacher written with triggers off: no open posting, as a botched backfill would leave her.
        await c.query(`SET session_replication_role = replica`);
        const teacher = await one(`INSERT INTO teachers (school_id, full_name) VALUES ($1, $2) RETURNING id`, [s, `T ${t}`]);
        await c.query(`SET session_replication_role = origin`);
        // A listed designation with no text, as a _post/023 that did not run would leave it.
        const listed = await one(`INSERT INTO designations (label) VALUES ($1) RETURNING id`, [`Listed ${t}`]);
        const leader = await one(
          `INSERT INTO ascend_participants (full_name, institution_kind, designation_id) VALUES ($1, 'na', $2) RETURNING id`,
          [`D ${t}`, listed],
        );
        // An inactive teacher left with an open RTT enrolment, as one written by hand before _post/024 would be.
        const leaver = await one(`INSERT INTO teachers (school_id, full_name, active) VALUES ($1, $2, false) RETURNING id`, [s, `L ${t}`]);
        const open = await one(
          `INSERT INTO programme_enrolments (programme_id, cohort_id, teacher_id) VALUES ($1, $2, $3) RETURNING id`,
          [RTT, RTT_ALL, leaver],
        );
        try {
          const run = spawnSync(process.execPath, ["--import", TSX_LOADER, SCRIPT], {
            cwd,
            env: { ...process.env, DATABASE_URL: DATABASE_URL!, DOTENV_CONFIG_PATH: join(cwd, "no-such.env") },
            encoding: "utf8",
            timeout: 120_000,
          });
          assert.equal(run.status, 1, run.stderr);
          assert.match(run.stderr, /INVARIANT teachersWithoutOneOpenPostingAtTheirSchool: 1/);
          // The replica-mode teacher also missed her RTT enrolment.
          assert.match(run.stderr, /INVARIANT activeTeachersWithoutRttEnrolment: 1/);
          assert.match(run.stderr, /INVARIANT inactiveTeachersWithOpenRttEnrolment: 1/);
          assert.match(run.stderr, /INVARIANT designationsNotCarriedOver: 1/);
        } finally {
          await c.query(`DELETE FROM ascend_participants WHERE id = $1`, [leader]);
          await c.query(`DELETE FROM designations WHERE id = $1`, [listed]);
          await c.query(`DELETE FROM programme_enrolments WHERE id = $1`, [open]);
          await c.query(`DELETE FROM teachers WHERE id IN ($1, $2)`, [teacher, leaver]);
          await c.query(`DELETE FROM schools WHERE id = $1`, [s]);
          await c.query(`DELETE FROM zones WHERE id = $1`, [z]);
          await c.query(`DELETE FROM districts WHERE id = $1`, [d]);
        }
      }),
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("completion#1: a function of the app's that PUBLIC may run fails the check; one the app does not define is only listed", { skip: needsDatabase() }, async () => {
  const { withClient, tag } = await import("./_harness.js");
  const cwd = mkdtempSync(join(tmpdir(), "catalog-"));
  try {
    // Exclusive: the manifest case above must not see these grants.
    await withRlsProbeLock("exclusive", async () =>
      withClient(async (c) => {
        // What a --no-acl restore leaves until the next deploy's _post/always/002: PUBLIC may run them.
        const lost = ["public.programme_completion_sweep(uuid, uuid)", "public.teacher_has_rtt_evidence(uuid)"];
        // A function no migration defines (made by hand, or a test's), with the default ACL.
        const probe = `catalog_probe_${tag("fn").replace(/[^a-z0-9]/gi, "").slice(-12).toLowerCase()}`;
        await c.query(`CREATE FUNCTION public.${probe}() RETURNS int LANGUAGE sql AS 'SELECT 1'`);
        try {
          for (const fn of lost) await c.query(`GRANT EXECUTE ON FUNCTION ${fn} TO PUBLIC`);
          const run = spawnSync(process.execPath, ["--import", TSX_LOADER, SCRIPT], {
            cwd,
            env: { ...process.env, DATABASE_URL: DATABASE_URL!, DOTENV_CONFIG_PATH: join(cwd, "no-such.env") },
            encoding: "utf8",
            timeout: 120_000,
          });
          assert.equal(run.status, 1, `the check passed while PUBLIC may run two of the app's functions:\n${run.stderr}`);
          assert.match(run.stderr, /INVARIANT appFunctionsExecutableByPublic: 2\n/);
          assert.match(run.stderr, /manifest: match/, "it fails on the invariant, not on the schema");
          const report = JSON.parse(run.stdout);
          assert.ok(report.functionsExecutableByPublic.includes(probe), "the report lists every function PUBLIC may run");
          assert.ok(report.functionsExecutableByPublic.includes("programme_completion_sweep"));
        } finally {
          for (const fn of lost) await c.query(`REVOKE EXECUTE ON FUNCTION ${fn} FROM PUBLIC`);
          await c.query(`DROP FUNCTION IF EXISTS public.${probe}()`);
        }
      }),
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
