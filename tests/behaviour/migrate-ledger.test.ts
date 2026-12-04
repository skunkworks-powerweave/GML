// A ledger row no migration file accounts for stops the migrate run before any
// DDL (spec 172, F2-06). Runs the real scripts/migrate.ts against the test
// database with one foreign row planted, then takes the row out again; the
// catalog check, which reads the same ledger, waits on the same lock.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { DATABASE_URL, needsDatabase, withClient, withRlsProbeLock } from "./_harness.js";

const skip = needsDatabase();
const dbPackage = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "packages", "db");

test("a foreign ledger row aborts the migration before anything runs", { skip }, async () => {
  await withRlsProbeLock("exclusive", async () => {
    await withClient(async (c) => {
      const { rows } = await c.query(
        `INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ('not-a-file-' || md5(random()::text), 1) RETURNING id`,
      );
      try {
        const run = spawnSync(process.execPath, ["--import", "tsx", "scripts/migrate.ts"], {
          cwd: dbPackage,
          env: { ...process.env, DATABASE_URL },
          encoding: "utf8",
          timeout: 120_000,
        });
        assert.equal(run.status, 1, run.stdout + run.stderr);
        assert.match(run.stderr, /matches no migration file/);
        assert.doesNotMatch(run.stdout, /applying drizzle migrations/, "stopped before any migration ran");
      } finally {
        await c.query(`DELETE FROM drizzle.__drizzle_migrations WHERE id = $1`, [rows[0].id]);
      }
    });
  });
});
