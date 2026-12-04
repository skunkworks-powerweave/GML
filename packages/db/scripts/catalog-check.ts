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
// Exit 1 when the schema differs from the expected manifest or a post-deploy
// invariant is broken (QR-03; one is that PUBLIC may run none of the app's
// functions); --write-expected
// regenerates the manifest from the database it points at (a fresh local one).

import "dotenv/config";
import { Client } from "pg";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { poolConfig } from "../src/client.js";
import { RTT_EVIDENCE_SQL } from "./rtt-evidence-sql.js";

const here = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS = resolve(here, "..", "src", "migrations");
const EXPECTED = resolve(here, "catalog-expected.json");

/**
 * The name of every function the app's migrations (numbered, _post and
 * _post/always) define in schema public: theirs, as opposed to an extension's,
 * Supabase's or one made by hand. The pattern is written in lower case with
 * the i flag: the keywords of an SQL write never appear in this file's code
 * (catalog-check.test.ts checks), and it only reads the migrations' text.
 */
function appFunctionNames(dir: string): string[] {
  const names = new Set<string>();
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = resolve(dir, entry.name);
    if (entry.isDirectory()) {
      for (const name of appFunctionNames(path)) names.add(name);
    } else if (entry.name.endsWith(".sql")) {
      for (const m of readFileSync(path, "utf8").matchAll(/\bcreate\s+(?:or\s+replace\s+)?function\s+(?:"?(\w+)"?\.)?"?(\w+)"?\s*\(/gi)) {
        if (!m[1] || m[1].toLowerCase() === "public") names.add(m[2].toLowerCase());
      }
    }
  }
  return [...names].sort();
}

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

    const RTT = "00000000-0000-0000-0000-000000000101";
    const ASCEND = "00000000-0000-0000-0000-000000000102";
    const hasEnrolments = await exists("public.programme_enrolments");
    // _post/024's dry run, as counts: active teachers it enrols (all but those
    // with an RTT enrolment), inactive ones it records as withdrawn (with
    // evidence) or leaves out (without). Inactive teachers already holding an
    // RTT enrolment are skipped, so they are in neither inactive figure.
    const noRttEnrolment = hasEnrolments
      ? `NOT EXISTS (SELECT 1 FROM programme_enrolments e WHERE e.teacher_id = t.id AND e.programme_id = '${RTT}')`
      : "true";
    const rttBackfillPreview = {
      activeTeachers: Number(await one("SELECT count(*) FROM teachers WHERE active")),
      activeWithRttEnrolment: hasEnrolments
        ? Number(await one(`SELECT count(*) FROM teachers t WHERE t.active AND NOT ${noRttEnrolment}`))
        : 0,
      inactiveWithEvidence: Number(
        await one(`SELECT count(*) FROM teachers t WHERE NOT t.active AND ${noRttEnrolment} AND ${RTT_EVIDENCE_SQL}`),
      ),
      inactiveWithoutEvidence: Number(
        await one(`SELECT count(*) FROM teachers t WHERE NOT t.active AND ${noRttEnrolment} AND NOT ${RTT_EVIDENCE_SQL}`),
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
        rttBackfillPreview,
      },
    };
    // Post-deploy invariants (spec 172, QR-03): facts the database's own
    // constraints and triggers hold, so any count above 0 means a backfill or a
    // trigger did not run as released. Each is skipped (null) until its tables exist.
    const invariants: Record<string, number | null> = {
      teachersWithoutOneOpenPostingAtTheirSchool: (await exists("public.teacher_postings"))
        ? Number(
            await one(`SELECT count(*) FROM teachers t WHERE (SELECT count(*) FROM teacher_postings p
                       WHERE p.teacher_id = t.id AND p.end_year IS NULL AND p.school_id = t.school_id) <> 1`),
          )
        : null,
      programmesMissing: (await exists("public.programmes"))
        ? Number(
            await one(`SELECT (NOT EXISTS (SELECT 1 FROM programmes WHERE id = '${RTT}' AND workflow = 'rtt'))::int
                      + (to_regclass('public.ascend_participants') IS NOT NULL
                         AND NOT EXISTS (SELECT 1 FROM programmes WHERE id = '${ASCEND}' AND workflow = 'tracking'))::int`),
          )
        : null,
      enrolmentsWithoutOneParticipant: (await exists("public.ascend_participants"))
        ? Number(await one("SELECT count(*) FROM programme_enrolments WHERE num_nonnulls(teacher_id, ascend_participant_id) <> 1"))
        : null,
      futureDutiesUnderRevokedRoles: (await exists("public.session_staff"))
        ? Number(
            await one(`SELECT count(*) FROM session_staff ss JOIN programme_staff ps ON ps.id = ss.programme_staff_id
                       JOIN rtt_sessions s ON s.id = ss.rtt_session_id
                       WHERE ss.removed_at IS NULL AND ps.revoked_at IS NOT NULL AND s.scheduled_at > now()`),
          )
        : null,
      // _post/024's triggers hold these two against teachers writes. Against enrolment
      // writes the grid's and CSV's rules hold both: no open RTT enrolment for an inactive
      // teacher, and an active teacher's RTT enrolment is never deleted or moved (L-9).
      activeTeachersWithoutRttEnrolment: hasEnrolments
        ? Number(await one(`SELECT count(*) FROM teachers t WHERE t.active AND ${noRttEnrolment}`))
        : null,
      inactiveTeachersWithOpenRttEnrolment: hasEnrolments
        ? Number(
            await one(`SELECT count(*) FROM programme_enrolments e JOIN teachers t ON t.id = e.teacher_id
                       WHERE NOT t.active AND e.programme_id = '${RTT}' AND e.status IN ('active', 'paused')`),
          )
        : null,
      // The designation text and the completion tables both arrive with 0051. No
      // constraint holds this one: _post/023 carried the old list over, and every
      // designation write since (grid, CSV, her own edit) clears designation_id.
      designationsNotCarriedOver: (await exists("public.enrolment_completions"))
        ? Number(await one("SELECT count(*) FROM ascend_participants WHERE designation_id IS NOT NULL AND designation IS NULL"))
        : null,
      // PUBLIC may run none of the functions the app defines: each _post file revokes EXECUTE
      // from PUBLIC once, a --no-acl restore drops that, and _post/always/002 puts it back on
      // every deploy (gate-9 finding completion#1). No ACL is the default: EXECUTE for PUBLIC.
      appFunctionsExecutableByPublic: Number(
        (
          await client.query(
            `SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
             WHERE n.nspname = 'public' AND p.proname = ANY ($1::text[])
               AND (p.proacl IS NULL OR EXISTS (
                 SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'))`,
            [appFunctionNames(MIGRATIONS)],
          )
        ).rows[0].count,
      ),
      completionsLiveTwice: (await exists("public.enrolment_completions"))
        ? Number(
            await one(`SELECT count(*) FROM (SELECT enrolment_id, rule_id FROM enrolment_completions
                       WHERE revoked_at IS NULL GROUP BY 1, 2 HAVING count(*) > 1) x`),
          )
        : null,
    };
    console.log(JSON.stringify({ ...report, invariants }, null, 2));
    const broken = Object.entries(invariants).filter(([, n]) => (n ?? 0) > 0);
    for (const [name, n] of broken) console.error(`[catalog] INVARIANT ${name}: ${n}`);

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
    process.exitCode = diffs.length || broken.length ? 1 : 0;
  } finally {
    await client.query("ROLLBACK");
    await client.end();
  }
}

main().catch((err) => {
  console.error("[catalog] failed:", err);
  process.exit(2);
});
