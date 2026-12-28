// Load check of the ASCEND workbook (spec 174; plan G3, phase 9): 5,000 invented people in 50 cohorts with 34
// activities each, then one cohort that opens, writes and submits at the same minute, and the administrator's lists.
// It calls the functions behind the pages, on the application's own pool. No web server, no network.
//
//   DATABASE_URL=<an empty, migrated database whose name contains "load"> node --import tsx tests/load/workbook.mts
//
// It fills that database and leaves it filled: drop it afterwards. LOAD_PEOPLE, LOAD_COHORT change the sizes.

import "../behaviour/_ui.js";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { appDb } from "../behaviour/_review-world.js";
import { ASCEND, answersOf, definition } from "../behaviour/_workbook-world.js";

const PEOPLE = Number(process.env.LOAD_PEOPLE ?? 5000);
const AT_ONCE = Number(process.env.LOAD_COHORT ?? 300);
const url = new URL(process.env.DATABASE_URL ?? "");
assert.match(url.pathname, /load/, "a database made for this check, with load in its name");
assert.ok(["127.0.0.1", "localhost"].includes(url.hostname), "a database on this computer");

const c = new Client({ connectionString: url.href });
await c.connect();
assert.equal((await c.query(`SELECT count(*)::int AS n FROM workbook_activities`)).rows[0].n, 0, "an empty database");

// ── invented data, by the rules of the database (its triggers stay on) ──────
const admin = randomUUID();
const def = JSON.stringify(definition());
const answers = JSON.stringify(answersOf("Invented answer. ".repeat(40)));
/** `parts`: one statement for each, its value the last parameter. */
const fill = async (label: string, sql: string, values: unknown[] = [], parts: unknown[][] = [[]]) => {
  const t0 = performance.now();
  let rows = 0;
  for (const part of parts) rows += (await c.query(sql, [...values, ...part])).rowCount ?? 0;
  console.log(`fill ${label}: ${rows} rows, ${Math.round(performance.now() - t0)} ms`);
};
await fill("administrator", `INSERT INTO users (id, email, name, role) VALUES ($1, 'load.admin@example.test', 'Load Admin', 'programme_admin')`, [admin]);
await fill("people", `INSERT INTO users (id, email, name, role) SELECT gen_random_uuid(), 'load.' || n || '@example.test', 'Load Person ' || n, 'member' FROM generate_series(1, $1::int) n`, [PEOPLE]);
await fill("participants", `INSERT INTO ascend_participants (full_name, institution_kind, user_id) SELECT name, 'na', id FROM users WHERE email LIKE 'load.%' AND role = 'member'`);
// Cohort 1 is the one that opens at once; the rest share the other people.
await fill("cohorts", `INSERT INTO cohorts (programme_id, code, label) SELECT $1, 'LOAD' || n, 'Load cohort ' || n FROM generate_series(1, 50) n`, [ASCEND]);
await fill(
  "enrolments",
  `INSERT INTO programme_enrolments (programme_id, cohort_id, ascend_participant_id)
   SELECT $1, k.id, p.id FROM (SELECT id, row_number() OVER (ORDER BY id) AS n FROM ascend_participants WHERE full_name LIKE 'Load Person %') p
     JOIN cohorts k ON k.code = 'LOAD' || CASE WHEN p.n <= $2::int THEN 1 ELSE 2 + p.n % 49 END`,
  [ASCEND, AT_ONCE],
);
await fill("consent files", `INSERT INTO files (bucket, object_key, mime_type, kind, status) SELECT 'documents', 'load/' || id || '.pdf', 'application/pdf', 'attachment', 'stored' FROM ascend_participants WHERE full_name LIKE 'Load Person %'`);
await fill("consents", `INSERT INTO consent_documents (participant_id, programme_id, file_id, status) SELECT p.id, $1, f.id, 'received' FROM ascend_participants p JOIN files f ON f.object_key = 'load/' || p.id || '.pdf'`, [ASCEND]);
await fill("modules", `INSERT INTO workbook_modules (programme_id, code, position, content) SELECT $1, 'L' || n, n, jsonb_build_object('title', jsonb_build_object('en', 'Load module ' || n), 'outcomes', '[]'::jsonb) FROM generate_series(1, 3) n`, [ASCEND]);
await fill("activities", `INSERT INTO workbook_activities (programme_id, module_id, code, position, done_policy) SELECT $1, m.id, 'A' || n, n, 'submit' FROM generate_series(1, 34) n JOIN workbook_modules m ON m.position = 1 + n % 3`, [ASCEND]);
await fill("versions", `INSERT INTO workbook_activity_versions (activity_id, version_no, definition) SELECT id, 1, $1::jsonb FROM workbook_activities`, [def]);
await fill("published", `UPDATE workbook_activity_versions SET published_at = now(), published_by_user_id = $1, content_sha256 = encode(sha256(convert_to(definition::text, 'UTF8')), 'hex')`, [admin]);
await c.query("BEGIN");
await fill("tasks", `INSERT INTO assignments (programme_id, cohort_id, title, requires_review, instructions) SELECT $1, k.id, 'Load task', false, k.id || ' ' || a.id FROM cohorts k CROSS JOIN workbook_activities a WHERE k.code LIKE 'LOAD%'`, [ASCEND]);
await fill(
  "releases",
  `INSERT INTO workbook_releases (programme_id, activity_id, cohort_id, version_id, done_policy, assignment_id, opens_at)
   SELECT $1, a.id, k.id, v.id, 'submit', t.id, now() - interval '1 day' FROM cohorts k CROSS JOIN workbook_activities a
     JOIN workbook_activity_versions v ON v.activity_id = a.id JOIN assignments t ON t.instructions = k.id || ' ' || a.id WHERE k.code LIKE 'LOAD%'`,
  [ASCEND],
);
await c.query("COMMIT");
// Ten activities begun by everybody outside cohort 1, eight of them sent. The database takes one lock for each attempt
// until the statement ends, so the attempts are made cohort by cohort.
const perCohort = Array.from({ length: 49 }, (_, i) => [`LOAD${i + 2}`]);
const others = `programme_enrolments e JOIN cohorts k ON k.id = e.cohort_id AND k.code LIKE 'LOAD%' AND k.code <> 'LOAD1' JOIN workbook_releases r ON r.cohort_id = e.cohort_id JOIN workbook_activities a ON a.id = r.activity_id`;
await fill("progress", `INSERT INTO workbook_progress (programme_id, enrolment_id, activity_id, version_id, started_at, parts) SELECT $1, e.id, a.id, r.version_id, now(), '["start"]' FROM ${others} WHERE a.position <= 10`, [ASCEND]);
await fill("drafts", `INSERT INTO assignment_submissions (assignment_id, programme_id, enrolment_id, activity_version_id, answers) SELECT r.assignment_id, $1, e.id, r.version_id, $2::jsonb FROM ${others} WHERE a.position <= 10 AND k.code = $3`, [ASCEND, answers], perCohort);
await fill(
  "submitted",
  `UPDATE assignment_submissions s SET status = 'submitted', submitted_at = now(), submitted_by_user_id = p.user_id, submit_key = gen_random_uuid()
     FROM programme_enrolments e JOIN ascend_participants p ON p.id = e.ascend_participant_id JOIN cohorts k ON k.id = e.cohort_id, workbook_releases r, workbook_activities a
    WHERE e.id = s.enrolment_id AND r.assignment_id = s.assignment_id AND a.id = r.activity_id AND a.position <= 8 AND k.code = $1`,
  [],
  perCohort,
);
await c.query("ANALYZE");

// ── the measurements ────────────────────────────────────────────────────────
const db = appDb();
const round = Math.round;
async function atOnce<T>(label: string, people: string[], run: (user: string) => Promise<T>): Promise<T[]> {
  const times: number[] = [];
  const t0 = performance.now();
  const out = await Promise.all(
    people.map(async (user) => {
      const r = await run(user);
      times.push(performance.now() - t0); // from the common start: what the last person waits, too
      return r;
    }),
  );
  times.sort((a, b) => a - b);
  const at = (q: number) => round(times[Math.min(times.length - 1, Math.floor(q * times.length))]!);
  console.log(`${label}: ${people.length} at once, half after ${at(0.5)} ms, 95 of 100 after ${at(0.95)} ms, all after ${at(1)} ms`);
  return out;
}
async function once<T>(label: string, run: () => Promise<T>, size: (r: T) => number): Promise<T> {
  const t0 = performance.now();
  const r = await run();
  console.log(`${label}: ${round(performance.now() - t0)} ms, ${size(r)} rows, memory ${round(process.memoryUsage().rss / 1048576)} MB`);
  return r;
}

const { workbookHome, activityState } = await import("../../apps/web/src/lib/workbook/state.ts");
const { openActivity, saveAnswers } = await import("../../apps/web/src/lib/workbook/draft.ts");
const { submitWorkbookAttempt } = await import("../../apps/web/src/lib/workbook/submit.ts");
const { progressRows, enrolmentCounts } = await import("../../apps/web/src/lib/workbook/metrics.ts");
const cohort = (await c.query(`SELECT id FROM cohorts WHERE code = 'LOAD1'`)).rows[0].id as string;
const people = (await c.query(`SELECT p.user_id FROM programme_enrolments e JOIN ascend_participants p ON p.id = e.ascend_participant_id WHERE e.cohort_id = $1`, [cohort])).rows.map((r) => r.user_id as string);
const { activity, version } = (await c.query(`SELECT a.id AS activity, v.id AS version FROM workbook_activities a JOIN workbook_activity_versions v ON v.activity_id = a.id WHERE a.code = 'A1'`)).rows[0] as { activity: string; version: string };

await atOnce("My learning", people, (u) => workbookHome(db, u));
await atOnce("open the activity page", people, (u) => activityState(db, u, activity));
const opened = await atOnce("press Start", people, (u) => openActivity(db, u, activity, { versionId: version }));
assert.ok(opened.every((r) => r.ok), JSON.stringify(opened.find((r) => !r.ok)));
const saved = await atOnce("one autosave", people, (u) => saveAnswers(db, u, { activityId: activity, versionId: version, baseRevision: 0, answers: answersOf(), base: {}, parts: ["start", "start.seen"] }));
assert.ok(saved.every((r) => r.ok), JSON.stringify(saved.find((r) => !r.ok)));
const revision = (await c.query(`SELECT s.revision FROM assignment_submissions s JOIN workbook_releases r ON r.assignment_id = s.assignment_id WHERE r.activity_id = $1 AND r.cohort_id = $2 LIMIT 1`, [activity, cohort])).rows[0].revision as number;
const sent = await atOnce("submit", people, (u) => submitWorkbookAttempt(db, { id: u, role: "member" }, { activityId: activity, submitKey: randomUUID(), versionId: version, attempt: 1, baseRevision: revision }));
assert.ok(sent.every((r) => r.ok), JSON.stringify(sent.find((r) => !r.ok)));
const n = (await c.query(`SELECT count(*)::int AS n FROM assignment_submissions s JOIN workbook_releases r ON r.assignment_id = s.assignment_id WHERE r.activity_id = $1 AND r.cohort_id = $2 AND s.status = 'submitted'`, [activity, cohort])).rows[0].n;
assert.equal(n, people.length, "one submission for each person");

const one = (cohortId?: string) => ({ cohortId }) as Parameters<typeof progressRows>[1];
await once("progress of one cohort", () => progressRows(db, one(cohort)), (r) => r.length);
await once("progress of all cohorts", () => progressRows(db, one()), (r) => r.length);
await once("enrolment counts", () => enrolmentCounts(db, one()), () => 1);
await c.end();
process.exit(0);
