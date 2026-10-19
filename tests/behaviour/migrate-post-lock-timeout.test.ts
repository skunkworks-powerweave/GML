// The raw SQL lanes of migrate.ts bound their lock waits (spec 172 review DB-2).
//
// migrate.ts runs `BEGIN; <file>; COMMIT` for each _post file (and each
// _post/always file on every deploy) while the previous app is still serving.
// With no lock_timeout, a CREATE TRIGGER or LOCK TABLE in a file waited behind
// any open writer of the table without limit, and every later write to that
// table queued behind IT: one idle-in-transaction connection stalled the app
// until someone cancelled the deploy. The numbered migrations set 5s for
// themselves; the _post lanes set nothing.
//
// What is checked is what the server is told: the real migrate.ts runs against
// the fake Postgres (no database needed), which records every statement. Each
// file's SQL must arrive directly after BEGIN and the transaction-local
// SET LOCAL lock_timeout, so the bound holds for the file whatever it contains.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { startFakePg } from "./_fake_pg.js";

const here = fileURLToPath(import.meta.url);
const root = resolve(here, "..", "..", "..");
const MIGRATE = resolve(root, "packages/db/scripts/migrate.ts");
const POST = resolve(root, "packages/db/src/migrations/_post");
const TSX_LOADER = pathToFileURL(createRequire(here).resolve("tsx")).href;

function migrate(databaseUrl: string): Promise<{ code: number | null; out: string }> {
  const scratch = mkdtempSync(join(tmpdir(), "migrate-lock-"));
  return new Promise((done, reject) => {
    const child = spawn(process.execPath, ["--import", TSX_LOADER, MIGRATE], {
      cwd: scratch,
      env: { ...process.env, DATABASE_URL: databaseUrl, DOTENV_CONFIG_PATH: join(scratch, "no-such.env") },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    child.stdout.on("data", (d) => (out += String(d)));
    child.stderr.on("data", (d) => (out += String(d)));
    const timer = setTimeout(() => child.kill(), 120_000);
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(timer);
      rmSync(scratch, { recursive: true, force: true });
      done({ code, out });
    });
  });
}

test("every _post file and every _post/always file runs after BEGIN and a transaction-local lock_timeout", async () => {
  const pg = await startFakePg();
  try {
    const run = await migrate(`${pg.url}?sslmode=disable`);
    assert.equal(run.code, 0, run.out);
    for (const dir of [POST, join(POST, "always")]) {
      const files = readdirSync(dir).filter((f) => f.endsWith(".sql"));
      assert.ok(files.length > 0, `${dir} holds no SQL`);
      for (const file of files) {
        const at = pg.queries.indexOf(readFileSync(join(dir, file), "utf8"));
        assert.ok(at > 1, `${file} never reached the server`);
        assert.equal(pg.queries[at - 1], "SET LOCAL lock_timeout = '5s'", `${file}: no lock_timeout before it`);
        assert.equal(pg.queries[at - 2], "BEGIN", `${file}: the lock_timeout is not inside its own transaction`);
      }
    }
  } finally {
    await pg.close();
  }
});
