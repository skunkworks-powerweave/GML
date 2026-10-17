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
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
