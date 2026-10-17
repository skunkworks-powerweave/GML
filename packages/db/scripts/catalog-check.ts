// Read-only catalog check (spec 172, task P0-06).
//
// Prints what a database actually holds -- migration ledgers, enums, tables, RLS,
// grants, buckets, sizes and the data shapes the programme releases depend on --
// as counts and labels only (no personal data), then compares the schema facts
// with catalog-expected.json. Run it before every schema release:
//
//   docker compose run --rm migrate pnpm exec tsx scripts/catalog-check.ts
//
// Everything runs inside BEGIN READ ONLY, so Postgres itself refuses any write.
// Exit 1 when the schema differs from the expected manifest; --write-expected
// regenerates the manifest from the database it points at (a fresh local one).

import "dotenv/config";
import { Client } from "pg";
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { poolConfig } from "../src/client.js";

const here = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS = resolve(here, "..", "src", "migrations");
const EXPECTED = resolve(here, "catalog-expected.json");

type Row = Record<string, unknown>;

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL not set");
  const client = new Client(poolConfig());
  await client.connect();
  const q = async (sql: string): Promise<Row[]> => (await client.query(sql)).rows;
  const one = async (sql: string) => Object.values((await q(sql))[0] ?? {})[0];
  const exists = async (rel: string) => Boolean(await one(`SELECT to_regclass('${rel}') IS NOT NULL`));

  await client.query("BEGIN TRANSACTION READ ONLY");
  try {
    const journal = JSON.parse(readFileSync(resolve(MIGRATIONS, "meta", "_journal.json"), "utf8")) as {
      entries: { tag: string }[];
    };
    // The server checks out LF files; hash what drizzle hashed there.
    const fileHash = (tag: string) =>
      createHash("sha256")
        .update(readFileSync(resolve(MIGRATIONS, `${tag}.sql`), "utf8").replace(/\r\n/g, "\n"))
        .digest("hex");
    const repoHashes = new Map(journal.entries.map((e) => [fileHash(e.tag), e.tag]));
    const applied = (await exists("drizzle.__drizzle_migrations"))
      ? (await q("SELECT hash FROM drizzle.__drizzle_migrations ORDER BY created_at")).map((r) => String(r.hash))
      : [];

    const schema = {
      numberedApplied: applied.filter((h) => repoHashes.has(h)).length,
      foreignLedgerRows: applied.filter((h) => !repoHashes.has(h)).length,
      postApplied: (await exists("public._post_migrations_applied"))
        ? (await q("SELECT filename FROM _post_migrations_applied ORDER BY 1")).map((r) => r.filename)
        : [],
      enums: Object.fromEntries(
        (
          await q(`SELECT t.typname, array_agg(e.enumlabel ORDER BY e.enumsortorder) AS labels
                   FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid
                   JOIN pg_namespace n ON n.oid = t.typnamespace
                   WHERE n.nspname = 'public' GROUP BY 1 ORDER BY 1`)
        ).map((r) => [r.typname, r.labels]),
      ),
      tables: (
        await q(`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                 WHERE n.nspname = 'public' AND c.relkind = 'r' ORDER BY 1`)
      ).map((r) => r.relname),
      tablesWithRlsOff: (
        await q(`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                 WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity ORDER BY 1`)
      ).map((r) => r.relname),
      publicPolicies: Number(await one("SELECT count(*) FROM pg_policies WHERE schemaname = 'public'")),
      apiTableGrants: Number(
        await one(`SELECT count(*) FROM information_schema.role_table_grants
                   WHERE table_schema = 'public' AND grantee IN ('anon', 'authenticated')`),
      ),
    };

    const report = {
      server: await one("SHOW server_version"),
      schema,
      // No proacl means the default: EXECUTE for PUBLIC.
      functionsExecutableByPublic: (
        await q(`SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                 WHERE n.nspname = 'public' AND (p.proacl IS NULL OR EXISTS (
                   SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'))
                 ORDER BY 1`)
      ).map((r) => r.proname),
      buckets: (await exists("storage.buckets"))
        ? await q("SELECT id, public FROM storage.buckets ORDER BY id")
        : "no storage schema",
      approxRows: Object.fromEntries(
        (
          await q(`SELECT relname, reltuples::bigint AS n FROM pg_class WHERE relkind = 'r' AND relname IN
                   ('users','teachers','mentors','schools','zones','districts','rtt_sessions','rtt_attendance',
                    'mentor_pairings','mentor_meetings','observation_cycles','video_submissions','audit_log')
                   ORDER BY 1`)
        ).map((r) => [r.relname, Number(r.n)]),
      ),
      // Data shapes the programme releases depend on (master plan P0-06).
      shapes: {
        rttSessionTypes: await q("SELECT type, count(*)::int AS n FROM rtt_sessions GROUP BY 1 ORDER BY 1"),
        meetingDurationsNotNumeric: Number(
          await one(`SELECT count(*) FROM mentor_meetings WHERE duration_min IS NOT NULL AND duration_min !~ '^\\s*\\d+\\s*$'`),
        ),
        meetingRecordingsOrphaned: Number(
          await one(`SELECT count(*) FROM mentor_meetings m WHERE m.recording_video_id IS NOT NULL
                     AND NOT EXISTS (SELECT 1 FROM video_submissions v WHERE v.id = m.recording_video_id)`),
        ),
        teachersWithSeveralActivePairings: Number(
          await one(`SELECT count(*) FROM (SELECT teacher_id FROM mentor_pairings WHERE status = 'active'
                     GROUP BY 1 HAVING count(*) > 1) x`),
        ),
        districtNames: (await q("SELECT name FROM districts ORDER BY 1")).map((r) => r.name),
        phaseLabels: (await q("SELECT label FROM phases ORDER BY sequence")).map((r) => r.label),
        // Preconditions for per-request role checks (ADR-07), as counts.
        mentorLoginsWithoutActiveMentorRow: Number(
          await one(`SELECT count(*) FROM users u WHERE u.role = 'mentor' AND u.active AND NOT EXISTS
                     (SELECT 1 FROM mentors m WHERE m.user_id = u.id AND m.active)`),
        ),
        teacherLoginsWithoutTeacherRow: Number(
          await one(`SELECT count(*) FROM users u WHERE u.role = 'teacher' AND u.active AND NOT EXISTS
                     (SELECT 1 FROM teachers t WHERE t.user_id = u.id)`),
        ),
        loginsWithTeacherAndMentorRows: Number(
          await one(`SELECT count(*) FROM users u WHERE EXISTS (SELECT 1 FROM teachers t WHERE t.user_id = u.id)
                     AND EXISTS (SELECT 1 FROM mentors m WHERE m.user_id = u.id)`),
        ),
        cyclesWhoseObserverIsNoLongerObserver: Number(
          await one(`SELECT count(*) FROM observation_cycles c JOIN users u ON u.id = c.observer_id WHERE u.role <> 'observer'`),
        ),
        teacherRowsLinkedToNonTeacherLogins: Number(
          await one(`SELECT count(*) FROM teachers t JOIN users u ON u.id = t.user_id WHERE u.role <> 'teacher'`),
        ),
      },
    };
    console.log(JSON.stringify(report, null, 2));

    if (process.argv.includes("--write-expected")) {
      writeFileSync(EXPECTED, `${JSON.stringify(schema, null, 2)}\n`);
      console.error(`[catalog] wrote ${EXPECTED}`);
      return;
    }
    const expected = JSON.parse(readFileSync(EXPECTED, "utf8")) as Record<string, unknown>;
    const diffs = Object.keys(expected).filter(
      (k) => JSON.stringify(expected[k]) !== JSON.stringify(schema[k as keyof typeof schema]),
    );
    for (const k of diffs) console.error(`[catalog] DIFFERENT ${k}`);
    console.error(diffs.length ? `[catalog] manifest: ${diffs.length} differences` : "[catalog] manifest: match");
    process.exitCode = diffs.length ? 1 : 0;
  } finally {
    await client.query("ROLLBACK");
    await client.end();
  }
}

main().catch((err) => {
  console.error("[catalog] failed:", err);
  process.exit(2);
});
