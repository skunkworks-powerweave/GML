// The ASCEND quiz page (Cycle 1, plan 13.3 and tests 25): the results of the
// quizzes inside the LMS for one cohort, and a preview of a Google Forms result
// file that is read in memory, stores nothing, connects to nothing and gives
// nobody credit. Invented people only.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { needsDatabase, withClient } from "./_harness.js";
import { stubSupabaseServer, render, withAppRouter, decodeEntities, openingTags, attr } from "./_ui.js";
import { closeAppDb, signIn, outcome } from "./_server-actions.js";
import { appDb } from "./_review-world.js";
import { melWorld } from "./_mel-world.js";
import { parseCsv } from "../../apps/web/src/lib/teaching/csv.ts";

stubSupabaseServer();
const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});
const lib = () => import("../../apps/web/src/lib/workbook/quiz-report.ts");
const page = () => import("../../apps/web/src/app/(authenticated)/admin/programmes/mel/quizzes/page.tsx");
const actions = () => import("../../apps/web/src/app/(authenticated)/admin/programmes/mel/quizzes/actions.ts");
const ASCEND = "00000000-0000-0000-0000-000000000102";
const text = (html: string) => decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");

/** `csv` read as the page reads an upload, against `roster`. */
async function check(csv: string, roster: Array<{ name: string; username: string | null }>) {
  const { QUIZ_COLUMNS, checkQuizRows } = await lib();
  const parsed = parseCsv(csv, QUIZ_COLUMNS);
  assert.ok(!("failure" in parsed), JSON.stringify(parsed));
  return checkQuizRows(parsed.rows, roster);
}
const cases = (r: Awaited<ReturnType<typeof check>>) => r.lines.map((l) => [l.line, l.kind, l.points]);

test("the sample file shows each case, counted by hand", async () => {
  const { SAMPLE_CSV, SAMPLE_ROSTER } = await lib();
  const r = await check(SAMPLE_CSV, SAMPLE_ROSTER);
  assert.deepEqual(cases(r), [
    [2, "matched", 8],
    [3, "zero", 0],
    [4, "attempts", 6],
    [5, "attempts", 7],
    [6, "matched", 5],
    [7, "duplicate", 5],
    [8, "disputed", 4],
    [9, "disputed", 9],
    [10, "unmatched", 7],
  ]);
  assert.deepEqual(r.pending.map((p) => p.username), ["pearl-006"]);
  assert.deepEqual(r.counts, { matched: 2, unmatched: 1, duplicate: 1, attempts: 2, disputed: 2, zero: 1, no_score: 0, pending: 1 });
});

test("a typed username is read as sign-in reads it, a missing score is never zero, and a formula is only text", async () => {
  const roster = [
    { name: "Invented A", username: "river-001" },
    { name: "Invented B", username: "cedar-002" },
    { name: "Invented C", username: null },
  ];
  const r = await check(
    [
      "Timestamp,Total score,LMS username,Username",
      // The LMS username wins over Google's own column of the same name; capitals, spaces and the hyphen do not matter.
      "t1,3.00 / 10,River 001,someone@example.test",
      "t2,,cedar-002,",
      't3,2 / 10,"=HYPERLINK(""https://quiz.invalid"")",',
      "t4,9 / 10,,",
    ].join("\n"),
    roster,
  );
  assert.deepEqual(cases(r), [
    [2, "matched", 3],
    [3, "no_score", null],
    [4, "unmatched", 2],
    [5, "unmatched", 9],
  ]);
  assert.equal(r.lines[2]!.typed, '=HYPERLINK("https://quiz.invalid")');
  assert.equal(r.lines[0]!.name, "Invented A");
  assert.deepEqual(r.pending.map((p) => p.name), ["Invented C"], "a row without a score is a row: B is not pending");
});

async function quizWorld(c: Parameters<Parameters<typeof withClient>[0]>[0], label: string) {
  const x = await melWorld(c, label);
  const quiz = async (name: string, over: Record<string, unknown> = {}) => {
    // Off, unless a test approves it: the database lets no programme quiz be on without an approved version.
    const id = await x.f.row("quizzes", { slug: `${name}-${x.t}`.slice(-60), title: `${name} ${x.t}`, programme_id: ASCEND, pass_threshold: 60, active: false, ...over });
    x.f.defer(`DELETE FROM quiz_submissions WHERE quiz_id = $1`, [id]);
    x.f.defer(`DELETE FROM quiz_attempts WHERE quiz_id = $1`, [id]);
    return id;
  };
  const sent = (quizId: string, user: string, score: number) =>
    c.query(`INSERT INTO quiz_submissions (quiz_id, user_id, score, passed) VALUES ($1, $2, $3, $4)`, [quizId, user, score, score >= 60]);
  return { x, quiz, sent };
}

test("LMS results of a cohort: not taken, waiting, passed or not, and a real zero", { skip }, async () => {
  const { quizResults } = await lib();
  await withClient(async (c) => {
    const { x, quiz, sent } = await quizWorld(c, "quiz-lms");
    try {
      const other = await x.newCohort("other");
      const [passed, zero, open, none, gone, elsewhere] = [
        await x.person("passed"), await x.person("zero"), await x.person("open"), await x.person("none"), await x.person("gone"),
        await x.person("elsewhere", { cohortId: other }),
      ];
      await c.query(`UPDATE programme_enrolments SET status = 'withdrawn', ended_on = current_date WHERE id = $1`, [gone.enrolment]);
      const [first, practice] = [await quiz("First"), await quiz("Practice", { practice: true })];
      await sent(first, passed.user, 40);
      await sent(first, passed.user, 80);
      await sent(first, zero.user, 0);
      await sent(first, gone.user, 90);
      await sent(first, elsewhere.user, 90);
      await c.query(`INSERT INTO quiz_attempts (quiz_id, user_id) VALUES ($1, $2)`, [first, open.user]);
      await sent(practice, zero.user, 100);
      // One that is on and nobody took is listed; one that is off and nobody took is not.
      const untaken = await quiz("Untaken");
      await c.query(
        `INSERT INTO quiz_versions (quiz_id, version_no, questions, pass_threshold, practice, content_sha256, approved_by_user_id) VALUES ($1, 1, '[{}]', 60, false, repeat('0', 64), $2)`,
        [untaken, await x.f.user("programme_admin", "approver")],
      );
      await c.query(`UPDATE quizzes SET active = true WHERE id = $1`, [untaken]);
      await quiz("Unused");

      const r = await quizResults(appDb(), x.cohort);
      const mine = r.quizzes.filter((q) => q.title.endsWith(x.t));
      assert.deepEqual(mine.map((q) => q.id), [first, practice, untaken]);
      const of = (p: { enrolment: string }, q: string) => r.people.find((row) => row.enrolmentId === p.enrolment)!.results[q];
      assert.deepEqual(of(passed, first), { state: "passed", score: 80, attempts: 2 });
      assert.deepEqual(of(zero, first), { state: "notPassed", score: 0, attempts: 1 });
      assert.deepEqual(of(open, first), { state: "waiting", score: null, attempts: 0 });
      assert.deepEqual(of(none, first), { state: "notTaken", score: null, attempts: 0 });
      assert.deepEqual(of(zero, practice), { state: "practice", score: 100, attempts: 1 });
      assert.equal(r.people.length, 4, "her cohort's people, the withdrawn one not named");
      assert.ok(!r.people.some((p) => p.enrolmentId === elsewhere.enrolment));

      signIn({ id: await x.f.user("programme_admin", "pa"), role: "programme_admin" });
      const { default: Page } = await page();
      const html = String(((await outcome(async () => render(withAppRouter(await Page({ searchParams: Promise.resolve({ cohort: x.cohort }) }))))) as { value: unknown }).value);
      const cell = (p: { enrolment: string }, q: string) =>
        text(html.match(new RegExp(`data-result="${p.enrolment}:${q}"[^>]*>([\\s\\S]*?)</td>`))![1]!).trim();
      assert.match(cell(passed, first), /^Passed, 80%/);
      assert.match(cell(zero, first), /^Not passed, 0%/);
      assert.equal(cell(open, first), "Started, not sent");
      assert.equal(cell(none, first), "Not taken");
      assert.match(cell(zero, practice), /^Practice, 100%/);
      assert.match(text(html), /preview, not connected/);
      const sample = openingTags(html, "a").find((a) => attr(a, "download") === "quiz-sample.csv");
      assert.match(decodeURIComponent(attr(sample!, "href")!.replace(/&amp;/g, "&")), /^data:text\/csv[^,]*,Timestamp,Score,LMS username\n/);
    } finally {
      signIn(null);
      await x.finish();
    }
  });
});

test("checking a file: administrators only, nothing stored, large or wrong files refused, the audit row holds counts only", { skip }, async () => {
  const { checkQuizFileAction } = await actions();
  await withClient(async (c) => {
    const { x } = await quizWorld(c, "quiz-file");
    try {
      const person = await x.person("typed");
      // An invented username no real participant can get (the number is below 100).
      await c.query(`UPDATE ascend_participants SET access_id = $2 WHERE id = $1`, [person.participant, `quill-0${String(Math.floor(Math.random() * 90) + 10)}`]);
      const username = (await c.query(`SELECT access_id FROM ascend_participants WHERE id = $1`, [person.participant])).rows[0].access_id as string;
      const post = (fields: Record<string, string>, file?: string) => {
        const fd = new FormData();
        for (const [k, v] of Object.entries(fields)) fd.set(k, v);
        if (file !== undefined) fd.set("file", new File([file], "answers.csv", { type: "text/csv" }));
        return outcome(() => checkQuizFileAction(undefined, fd));
      };
      const value = async (run: ReturnType<typeof post>) => {
        const o = await run;
        assert.equal(o.kind, "returned", JSON.stringify(o));
        return (o as { value: NonNullable<Awaited<ReturnType<typeof checkQuizFileAction>>> }).value;
      };
      const good = `Timestamp,Score,LMS username\nt1,4 / 10,${username}\nt2,5 / 10,nobody-000\n`;
      const audits = async () => (await c.query(`SELECT metadata, entity_id FROM audit_log WHERE action = 'ascend.quiz_file_checked' AND entity_id = $1`, [x.cohort])).rows;
      const stored = async () =>
        (await c.query(`SELECT (SELECT count(*) FROM quiz_submissions) AS s, (SELECT count(*) FROM quiz_attempts) AS a, (SELECT count(*) FROM files) AS f`)).rows[0];

      for (const role of ["member", "teacher", "mentor", "observer"]) {
        signIn({ id: await x.f.user(role, `r-${role}`), role });
        assert.deepEqual(await post({ cohortId: x.cohort }, good), { kind: "redirect", location: "/forbidden" }, role);
      }
      signIn({ id: await x.f.user("programme_admin", "pa"), role: "programme_admin" });
      const before = await stored();
      const r = await value(post({ cohortId: x.cohort }, good));
      assert.ok("lines" in r, JSON.stringify(r));
      assert.deepEqual(r.lines.map((l) => l.kind), ["matched", "unmatched"]);
      assert.equal(r.sample, false);
      assert.deepEqual(await stored(), before, "nothing is stored");
      const [row] = await audits();
      assert.equal(row.metadata.rows, 2);
      assert.equal(row.metadata.counts.matched, 1);
      assert.match(row.metadata.sha256, /^[0-9a-f]{64}$/);
      assert.ok(!JSON.stringify(row.metadata).includes(username) && !JSON.stringify(row.metadata).includes(person.name), "no name, no username");

      const error = async (run: ReturnType<typeof post>) => {
        const v = await value(run);
        assert.ok("error" in v, JSON.stringify(v));
        return v.error;
      };
      assert.match(await error(post({ cohortId: x.cohort }, good + "x".repeat(600 * 1024))), /512 KB/);
      assert.match(await error(post({ cohortId: x.cohort }, "Name,Score\nA,1\n")), /Timestamp, Score and LMS username/);
      assert.match(await error(post({ cohortId: x.cohort })), /Choose a CSV file/);
      assert.match(await error(post({ cohortId: "00000000-0000-4000-8000-000000000999" }, good)), /Choose a cohort/);
      assert.equal((await audits()).length, 1, "a refused file is not a checked one");

      // No result without a record that somebody looked at it.
      const fault = `test_fault_${randomUUID().replaceAll("-", "")}`;
      const kept = console.error;
      try {
        await c.query(`CREATE FUNCTION public.${fault}() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN RAISE EXCEPTION 'fault injected by a test'; END $f$`);
        await c.query(`CREATE TRIGGER ${fault} BEFORE INSERT ON audit_log FOR EACH ROW WHEN (NEW.entity_id::text = '${x.cohort}') EXECUTE FUNCTION public.${fault}()`);
        console.error = () => undefined;
        const unseen = await value(post({ cohortId: x.cohort }, good));
        assert.deepEqual(Object.keys(unseen), ["error"], "nothing of the file is shown");
      } finally {
        console.error = kept;
        await c.query(`DROP TRIGGER IF EXISTS ${fault} ON audit_log`);
        await c.query(`DROP FUNCTION IF EXISTS public.${fault}()`);
      }

      const sample = await value(post({ cohortId: x.cohort, intent: "sample" }));
      assert.ok("lines" in sample && sample.sample === true);
      assert.equal(sample.counts.disputed, 2);
      assert.equal((await audits()).length, 1, "the built-in sample is no file of anybody's");
    } finally {
      signIn(null);
      await x.finish();
    }
  });
});
