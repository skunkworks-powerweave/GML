// Run Drizzle migrations against DATABASE_URL, then apply any raw SQL in
// `src/migrations/_post/` (substrate-moat REVOKE/trigger statements, partition
// management, RLS, etc. that drizzle-kit can't generate).

import "dotenv/config";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { Pool } from "pg";
import { poolConfig } from "../src/client.js";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve, join } from "node:path";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

/**
 * Every raw SQL file runs in its own transaction while the previous app is still
 * serving. A lock it cannot get must fail the deploy, not queue behind a writer
 * and make every later write to that table queue behind it: the same bound the
 * numbered migrations set for themselves (governance test_182).
 */
const LOCK_TIMEOUT_SQL = "SET LOCAL lock_timeout = '5s'";

async function applyPostMigrations(pool: Pool): Promise<void> {
  const postDir = resolve(__dirname, "..", "src", "migrations", "_post");
  if (!existsSync(postDir)) {
    console.log("[migrate] no _post directory; skipping raw SQL phase.");
    return;
  }
  const files = readdirSync(postDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  if (files.length === 0) {
    console.log("[migrate] _post directory empty; skipping raw SQL phase.");
    return;
  }
  // Create the bookkeeping table once.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS _post_migrations_applied (
      filename text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    );
  `);
  for (const file of files) {
    const { rows } = await pool.query(
      "SELECT 1 FROM _post_migrations_applied WHERE filename = $1",
      [file],
    );
    if (rows.length > 0) {
      console.log(`[migrate] _post/${file} already applied — skipping.`);
      continue;
    }
    const sql = readFileSync(join(postDir, file), "utf8");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(LOCK_TIMEOUT_SQL);
      await client.query(sql);
      await client.query("INSERT INTO _post_migrations_applied(filename) VALUES ($1)", [file]);
      await client.query("COMMIT");
      console.log(`[migrate] applied _post/${file}`);
    } catch (err) {
      await client.query("ROLLBACK");
      console.error(`[migrate] FAILED _post/${file}:`, err);
      throw err;
    } finally {
      client.release();
    }
  }
}

/**
 * Apply `_post/always/*.sql` on EVERY run, after the ledgered _post files and
 * without a ledger entry.
 *
 * The ledgered lane is right for one-off changes and wrong for an invariant
 * over "every table": a file that loops over the tables that exist when it
 * runs never sees a table a later migration creates. _post/002's RLS lockdown
 * was exactly that, so tables added after it (jobs, rate_limits,
 * quiz_attempts, and every one to come) kept RLS off on any database it had
 * already run on. Files here must be idempotent and must touch nothing once
 * the invariant holds -- a deploy runs while the previous app is serving.
 */
async function applyEveryDeploySql(pool: Pool): Promise<void> {
  const alwaysDir = resolve(__dirname, "..", "src", "migrations", "_post", "always");
  if (!existsSync(alwaysDir)) return;
  const files = readdirSync(alwaysDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const file of files) {
    const sql = readFileSync(join(alwaysDir, file), "utf8");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(LOCK_TIMEOUT_SQL);
      await client.query(sql);
      await client.query("COMMIT");
      console.log(`[migrate] ran _post/always/${file}`);
    } catch (err) {
      await client.query("ROLLBACK");
      console.error(`[migrate] FAILED _post/always/${file}:`, err);
      throw err;
    } finally {
      client.release();
    }
  }
}

/**
 * Print every NOTICE a migration raises into the migrate log.
 *
 * A migration's RAISE NOTICE is its report of what it changed: 0033 names each
 * teacher/mentor record it unlinked from a login (and then sets user_id to
 * NULL, so the notice is the only record of which login that was), 0034 each
 * gate version it renumbered, _post/always/001 each table it locked down.
 * node-postgres delivers a NOTICE only as a 'notice' event on the client that
 * received it, and this runner never listened, so all of them were dropped.
 *
 * Registered on 'connect', before drizzle's migrate() opens its first
 * connection: every client the pool ever hands out -- the drizzle phase's and
 * the _post lanes' alike -- carries the listener. A listener added later would
 * miss the idle client the pool reuses.
 *
 * The "already exists, skipping" / "does not exist, skipping" notices of
 * IF [NOT] EXISTS are left out: they report that nothing was done, and the
 * runners' own bookkeeping (drizzle's schema and ledger, _post's ledger) would
 * print them on every deploy, burying the lines an operator needs to read.
 */
function reportNotices(pool: Pool): void {
  pool.on("connect", (client) => {
    client.on("notice", (notice) => {
      const message = notice.message ?? "";
      if (/(already exists|does not exist), skipping$/.test(message)) return;
      console.log(`[migrate] NOTICE: ${message}`);
    });
  });
}

/**
 * Refuse to migrate when the ledger holds a row no migration file accounts for.
 *
 * drizzle's migrate() compares only the newest created_at and never checks a
 * stored hash, so a released file edited afterwards, or a ledger written from
 * another branch, goes unnoticed and the environments drift apart. Such a row
 * now stops the run BEFORE any DDL (spec 172, F2-06): deploy.sh migrates before
 * anything serving changes, so the old stack keeps running. Run the read-only
 * catalog check (packages/db/scripts/catalog-check.ts, foreignLedgerRows) to see
 * it before a deploy.
 */
async function checkLedger(pool: Pool, migrationsFolder: string): Promise<void> {
  const { rows: found } = await pool.query("SELECT to_regclass('drizzle.__drizzle_migrations') AS t");
  if (!found[0]?.t) return; // fresh database: nothing applied yet
  const known = new Set(readMigrationFiles({ migrationsFolder }).map((m) => m.hash));
  const { rows } = await pool.query<{ id: number; hash: string }>(
    "SELECT id, hash FROM drizzle.__drizzle_migrations ORDER BY created_at",
  );
  const foreign = rows.filter((r) => !known.has(r.hash));
  console.log(`[migrate] ledger: ${rows.length - foreign.length}/${rows.length} applied rows match a migration file`);
  for (const r of foreign) {
    console.error(`[migrate] ledger row ${r.id} (hash ${r.hash.slice(0, 12)}) matches no migration file`);
  }
  if (foreign.length) {
    throw new Error(`${foreign.length} ledger row(s) match no migration file; nothing was migrated. Reconcile them first (catalog-check foreignLedgerRows).`);
  }
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("DATABASE_URL not set. Aborting.");
    process.exit(1);
  }
  // TLS exactly as the app's own pool negotiates it. This was a bare
  // `new Pool({ connectionString: url })`: with the documented DATABASE_URL
  // (no sslmode) every DDL statement, run as the owner role, went to the
  // pooler in plaintext, and the CA mounted into this container was never read.
  const pool = new Pool(poolConfig());
  reportNotices(pool);
  const db = drizzle(pool);
  const migrationsFolder = resolve(__dirname, "..", "src", "migrations");
  await checkLedger(pool, migrationsFolder);
  console.log(`[migrate] applying drizzle migrations from ${migrationsFolder} ...`);
  await migrate(db, { migrationsFolder });
  console.log("[migrate] drizzle migrations done; applying _post SQL ...");
  await applyPostMigrations(pool);
  await applyEveryDeploySql(pool);
  console.log("[migrate] all done.");
  await pool.end();
}

main().catch((err) => {
  console.error("[migrate] failed:", err);
  process.exit(1);
});
