// No function in public is left runnable by PUBLIC, anon or authenticated
// after any deploy (spec 172 gate-9 finding completion#1). Grants to other roles
// are left alone: on Supabase, service_role (the trusted server key) keeps the
// EXECUTE its default privileges give it.
//
// Each _post file that creates a function revokes EXECUTE from PUBLIC once, and
// migrate.ts ledgers it by filename. backup.sh dumps --no-acl and the DR runbook
// restores --no-acl, so a restored database has no ACL on any function -- which
// Postgres reads as EXECUTE for PUBLIC -- and its restored ledger says every
// _post file has run. _post/always/002 put back only the grants of _post/001-004
// and 013, so the completion functions of 025-027, 024's and the older 018-022
// ones stayed runnable by anyone who can reach schema public. Now its last block
// revokes EXECUTE from PUBLIC (and from anon and authenticated, where Supabase's
// roles exist) on every function in public an extension does not own. This
// reproduces the restored shape -- PUBLIC holds EXECUTE again, and on a
// superuser connection one function has no ACL at all, exactly as pg_restore
// --no-acl leaves it -- and runs migrate.ts as the redeploy does.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DATABASE_URL, needsDatabase, withClient, withRlsProbeLock } from "./_harness.js";

const here = fileURLToPath(import.meta.url);
const MIGRATE = resolve(here, "..", "..", "..", "packages/db/scripts/migrate.ts");
const TSX_LOADER = pathToFileURL(createRequire(here).resolve("tsx")).href;

/** Run migrate.ts as deploy.sh's migrate container does: no .env, only the database it is handed. */
function migrate(): Promise<{ code: number | null; out: string }> {
  const cwd = mkdtempSync(join(tmpdir(), "fn-privileges-"));
  return new Promise((done, reject) => {
    const child = spawn(process.execPath, ["--import", TSX_LOADER, MIGRATE], {
      cwd,
      env: { ...process.env, DATABASE_URL: DATABASE_URL!, DOTENV_CONFIG_PATH: join(cwd, "no-such.env") },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    child.stdout.on("data", (d) => (out += String(d)));
    child.stderr.on("data", (d) => (out += String(d)));
    const timer = setTimeout(() => child.kill(), 120_000);
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(timer);
      rmSync(cwd, { recursive: true, force: true });
      done({ code, out });
    });
  });
}

/** One function from each lane that lost its revoke, and the access-token hook (its own block). */
const FUNCTIONS = [
  "public.programme_completion_sweep(uuid, uuid)", // _post/025-027
  "public.apply_programme_completion(uuid, boolean)", // _post/025, 027
  "public.programme_completion_lapse(uuid, uuid, boolean, jsonb)", // _post/027
  "public.completion_requirements_status(uuid, uuid[], uuid[], uuid[], integer)", // _post/027
  "public.completion_rule_requirements(uuid, uuid, timestamptz)", // _post/027
  "public.completion_rule_status(uuid[], timestamptz)", // _post/025
  "public.teacher_has_rtt_evidence(uuid)", // _post/024
  "public.rtt_mark_fits(uuid, uuid, uuid, uuid)", // _post/022
  "public.assignment_submission_rules()", // _post/021, 022
  "public.ist_today()", // _post/019
  "public.teachers_keep_posting()", // _post/018, 022
  "public.audit_log_block_mutations()", // _post/001, 007: never revoked at all
  "public.custom_access_token_hook(jsonb)", // _post/004: the block of its own
];

test(
  "completion#1: after a --no-acl restore, the redeploy leaves no function in public runnable by PUBLIC, anon or authenticated",
  { skip: needsDatabase() },
  async () => {
    // Exclusive: catalog-check.test.ts must not see PUBLIC holding EXECUTE meanwhile, and no other
    // file's migrate run may converge these functions under this one.
    await withRlsProbeLock("exclusive", () =>
      withClient(async (c) => {
        const { rows: env } = await c.query(
          `SELECT rolsuper AS superuser,
                  ARRAY(SELECT rolname::text FROM pg_roles WHERE rolname IN ('anon', 'authenticated') ORDER BY 1) AS api
             FROM pg_roles WHERE rolname = current_user`,
        );
        const api = env[0].api as string[];
        /** Who other than the owner may run it: PUBLIC, anon, authenticated. */
        const callers = async (fn: string) =>
          (
            await c.query(
              `SELECT coalesce(array_agg(CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE a.grantee::regrole::text END), '{}') AS who
                 FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                WHERE p.oid = $1::regprocedure AND a.privilege_type = 'EXECUTE'
                  AND (a.grantee = 0 OR a.grantee::regrole::text IN ('anon', 'authenticated'))`,
              [fn],
            )
          ).rows[0].who as string[];
        const ownerRuns = async (fn: string) =>
          (
            await c.query(
              `SELECT EXISTS (SELECT 1 FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                               WHERE p.oid = $1::regprocedure AND a.grantee = p.proowner AND a.privilege_type = 'EXECUTE') AS ok`,
              [fn],
            )
          ).rows[0].ok as boolean;

        for (const fn of FUNCTIONS) assert.deepEqual(await callers(fn), [], `precondition: neither PUBLIC nor an API role may run ${fn} after a fresh migrate`);
        try {
          // What --no-acl leaves: PUBLIC may run each again (and the API roles, where they exist).
          for (const fn of FUNCTIONS) await c.query(`GRANT EXECUTE ON FUNCTION ${fn} TO ${["PUBLIC", ...api].join(", ")}`);
          // And literally: no ACL at all, as pg_restore --no-acl writes it (only a superuser may).
          if (env[0].superuser) await c.query(`UPDATE pg_catalog.pg_proc SET proacl = NULL WHERE oid = 'public.ist_today()'::regprocedure`);
          for (const fn of FUNCTIONS) assert.ok((await callers(fn)).includes("PUBLIC"), `precondition: PUBLIC may run ${fn}`);

          const run = await migrate();
          assert.equal(run.code, 0, `migrate.ts must succeed on a restored database:\n${run.out}`);
          assert.doesNotMatch(run.out, /applied _post\//, "the ledger says every _post file ran: only the every-deploy lane runs");
          for (const fn of FUNCTIONS) {
            assert.deepEqual(await callers(fn), [], `${fn}: still runnable by PUBLIC or an API role after the redeploy`);
            assert.equal(await ownerRuns(fn), true, `${fn}: its owner keeps EXECUTE`);
          }
          assert.match(run.out, /\[_post\/always\/002\] revoked EXECUTE from PUBLIC.* on public\.programme_completion_sweep\(/, "and the deploy log says what it changed");
          const { rows: gotrue } = await c.query(`SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_auth_admin') AS present`);
          if (gotrue[0].present) {
            const { rows } = await c.query(
              `SELECT has_function_privilege('supabase_auth_admin', 'public.custom_access_token_hook(jsonb)', 'EXECUTE') AS ok`,
            );
            assert.equal(rows[0].ok, true, "GoTrue keeps EXECUTE on the access-token hook");
          }

          // Converged: the next deploy changes nothing and says nothing.
          const again = await migrate();
          assert.equal(again.code, 0, again.out);
          assert.doesNotMatch(again.out, /\[_post\/always\/002\] revoked/, "a converged database is left as it is");
        } finally {
          for (const fn of FUNCTIONS) {
            await c.query(`REVOKE EXECUTE ON FUNCTION ${fn} FROM ${["PUBLIC", ...api].join(", ")}`);
          }
        }
      }),
    );
  },
);
