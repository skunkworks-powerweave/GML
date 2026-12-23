// Marked assessments in the database (migration 0055 and _post/032), written to
// directly: what the keys, the checks and the guards accept and refuse, and
// that a quiz of the kind that existed before is stored, answered and deleted
// as it was. All text is invented.

import { test } from "node:test";
import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Client } from "pg";
import { connect, needsDatabase, tag, withClient } from "./_harness.js";

const skip = needsDatabase();
type PgError = { code?: string; constraint?: string };

// remove-0055.sql is run by hand on a disposable copy, never by a test: it alters tables other test files are using.
test("remove-0055.sql names every table, column, check, function, trigger and ledger row that 0055 and _post/032 added", () => {
  const read = (path: string) => readFileSync(resolve(fileURLToPath(import.meta.url), "../../..", path), "utf8");
  const remove = read("specs/174-ascend-workbook/contracts/remove-0055.sql");
  const migration = read("packages/db/src/migrations/0055_quiz_versions.sql");
  const guards = read("packages/db/src/migrations/_post/032_quiz_version_guards.sql");
  const journal = JSON.parse(read("packages/db/src/migrations/meta/_journal.json")) as { entries: Array<{ when: number; tag: string }> };
  const names = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map((m) => m[1]).sort();

  assert.deepEqual(names(migration, /^CREATE TABLE "(\w+)"/gm), ["quiz_versions"]);
  assert.deepEqual(names(remove, /^DROP TABLE public\.(\w+);/gm), ["quiz_versions"]);
  assert.deepEqual(names(remove, /DROP COLUMN (\w+)/g), names(migration, /ADD COLUMN "(\w+)"/g));
  const functions = names(guards, /^CREATE OR REPLACE FUNCTION public\.(\w+)\(\)/gm);
  assert.equal(functions.length, 4);
  assert.deepEqual(names(remove.match(/^DROP FUNCTION [^;]+;/m)?.[0] ?? "", /public\.(\w+)\(\)/g), functions);
  assert.deepEqual(names(guards, /^REVOKE EXECUTE ON FUNCTION public\.(\w+)\(\) FROM PUBLIC;/gm), functions);
  const triggers = (text: string) => [...text.matchAll(/^DROP TRIGGER IF EXISTS (\w+) ON public\.(\w+);/gm)].filter((m) => m[2] !== "quiz_versions").map((m) => `${m[1]} ${m[2]}`);
  assert.equal(triggers(guards).length, 4);
  assert.deepEqual(triggers(remove), triggers(guards));
  const when = journal.entries.find((e) => e.tag === "0055_quiz_versions")?.when;
  assert.deepEqual([...new Set(remove.match(/\b\d{13}\b/g))], [String(when)]);
  // The one check 0055 replaced goes back to the words of 0014.
  const scope = (sql: string) => sql.match(/quizzes_one_scope"? CHECK \(([^;]+?)\)(,\n|;)/)?.[1]?.replace(/"quizzes"\.|"/g, "").replace(/\s+/g, " ");
  assert.ok(scope(remove));
  assert.equal(scope(remove), scope(read("packages/db/src/migrations/0014_quizzes_schema.sql")));
});

const OPTIONS = JSON.stringify(["Invented A", "Invented B", "Invented C", "Invented D"]);

/** Rows of a small invented world on `c`; `drop` takes them out again where the test committed. */
async function world(c: Client) {
  const t = tag("qver");
  const insert = async (table: string, values: Record<string, unknown>): Promise<string> => {
    const keys = Object.keys(values);
    return (await c.query(`INSERT INTO ${table} (${keys.join(", ")}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id`, Object.values(values))).rows[0].id;
  };
  const user = (label: string, role: string) => insert("users", { id: randomUUID(), email: `${label}.${t}@example.test`, name: `${label} ${t}`, role });
  const admin = await user("admin", "programme_admin");
  const learner = await user("learner", "teacher");
  const subject = await insert("subjects", { name: `Subject ${t}`, code: t.slice(-20) });
  const programme = await insert("programmes", { code: t.slice(-20), name: `Programme ${t}`, workflow: "tracking" });
  let n = 0;
  const quiz = (values: Record<string, unknown> = {}) => insert("quizzes", { slug: `${t}-${++n}`.slice(-60), title: `Quiz ${t}`, subject_id: subject, ...values });
  const question = (quizId: string, values: Record<string, unknown> = {}) =>
    insert("quiz_questions", { quiz_id: quizId, sequence: ++n, prompt: "Invented question", options: OPTIONS, correct_index: 0, ...values });
  const copy = (values: Record<string, unknown> = {}) => ({ id: randomUUID(), prompt: "Invented question", options: JSON.parse(OPTIONS) as string[], correctIndex: 0, correctIndexes: null, marks: 1, explanation: null, ...values });
  const version = (quizId: string, no: number, values: Record<string, unknown> = {}) =>
    insert("quiz_versions", { quiz_id: quizId, version_no: no, questions: JSON.stringify([copy()]), pass_threshold: 60, practice: false, content_sha256: "a".repeat(64), approved_by_user_id: admin, ...values });
  const attempt = (quizId: string, values: Record<string, unknown> = {}) => insert("quiz_attempts", { quiz_id: quizId, user_id: learner, ...values });
  const submission = (quizId: string, values: Record<string, unknown> = {}) => insert("quiz_submissions", { quiz_id: quizId, user_id: learner, score: 80, passed: true, ...values });
  const count = async (table: string, quizId: string): Promise<number> =>
    (await c.query(`SELECT count(*)::int AS n FROM ${table} WHERE ${table === "quizzes" ? "id" : "quiz_id"} = $1`, [quizId])).rows[0].n;
  const drop = async () => {
    await c.query("DELETE FROM quizzes WHERE slug LIKE $1", [`${t}%`]);
    await c.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [[admin, learner]]);
    await c.query("DELETE FROM subjects WHERE id = $1", [subject]);
    await c.query("DELETE FROM programmes WHERE id = $1", [programme]);
  };
  return { c, t, admin, learner, subject, programme, insert, user, quiz, question, copy, version, attempt, submission, count, drop };
}
type World = Awaited<ReturnType<typeof world>>;

/** Runs `body` in a transaction that is rolled back; `refused` names the rule that has to say no. */
const rolledBack = (body: (w: World, refused: (constraint: string, run: () => Promise<unknown>, message?: string) => Promise<void>) => Promise<void>) =>
  withClient(async (c) => {
    await c.query("BEGIN");
    try {
      await body(await world(c), async (constraint, run, message) => {
        await c.query("SAVEPOINT s");
        await assert.rejects(run(), (e: PgError) => e.constraint === constraint || assert.fail(`${message ?? ""}: ${e.constraint ?? String(e)}, not ${constraint}`), message ?? constraint);
        await c.query("ROLLBACK TO SAVEPOINT s");
      });
    } finally {
      await c.query("ROLLBACK");
    }
  });

/** For what needs two connections: committed rows, removed afterwards. */
const committed = (body: (w: World, other: Client) => Promise<void>) =>
  withClient(async (c) => {
    const w = await world(c);
    const other = await connect();
    try {
      await body(w, other);
    } finally {
      await other.end();
      await c.query("ROLLBACK").catch(() => undefined);
      await w.drop();
    }
  });
/** True once `pid` waits for a lock. */
const waits = async (c: Client, pid: number) => {
  for (let i = 0; i < 100; i++) {
    if ((await c.query("SELECT 1 FROM pg_stat_activity WHERE pid = $1 AND wait_event_type = 'Lock'", [pid])).rowCount) return true;
    await new Promise((r) => setTimeout(r, 30));
  }
  return false;
};

test("a quiz written as before: one right answer, one mark, no programme, no practice, no version; and the versions table is closed to the data API", { skip }, async () => {
  await rolledBack(async (w) => {
    const quiz = await w.quiz();
    const question = await w.question(quiz);
    const attempt = await w.attempt(quiz);
    const submission = await w.submission(quiz);
    const one = async (sql: string, id: string) => (await w.c.query(sql, [id])).rows[0];
    assert.deepEqual(await one("SELECT programme_id, practice, active FROM quizzes WHERE id = $1", quiz), { programme_id: null, practice: false, active: true });
    assert.deepEqual(await one("SELECT correct_index, correct_indexes, marks FROM quiz_questions WHERE id = $1", question), { correct_index: 0, correct_indexes: null, marks: 1 });
    assert.deepEqual(await one("SELECT version_id FROM quiz_attempts WHERE id = $1", attempt), { version_id: null });
    assert.deepEqual(await one("SELECT version_id FROM quiz_submissions WHERE id = $1", submission), { version_id: null });
    const { rows } = await w.c.query("SELECT relrowsecurity FROM pg_class WHERE oid = 'public.quiz_versions'::regclass");
    assert.deepEqual(rows, [{ relrowsecurity: true }]);
  });
});

test("a quiz belongs to a school subject, an RTT subject or a programme: exactly one of them", { skip }, async () => {
  await rolledBack(async (w, refused) => {
    const phase = await w.insert("phases", { label: w.t.slice(-24), sequence: 1_000_000 + randomInt(1_000_000_000) });
    const term = await w.insert("terms", { phase_id: phase, name: `Term ${w.t}`, sequence: 1 });
    const rtt = await w.insert("rtt_subjects", { term_id: term, name: `RTT ${w.t}` });
    for (let mask = 0; mask < 8; mask++) {
      const scope = { subject_id: mask & 1 ? w.subject : null, rtt_subject_id: mask & 2 ? rtt : null, programme_id: mask & 4 ? w.programme : null, active: false };
      if ([1, 2, 4].includes(mask)) await w.quiz(scope);
      else await refused("quizzes_one_scope", () => w.quiz(scope), JSON.stringify(scope));
    }
    // As a subject with a quiz (migration 0029): "still in use", which the grid can explain.
    await refused("quizzes_programme_id_programmes_id_fk", () => w.c.query("DELETE FROM programmes WHERE id = $1", [w.programme]));
  });
});

test("a practice quiz has no limit of tries and no clock", { skip }, async () => {
  await rolledBack(async (w, refused) => {
    const practice = await w.quiz({ practice: true });
    await w.quiz({ max_attempts: 2, time_limit_seconds: 600 });
    for (const limit of [{ max_attempts: 1 }, { time_limit_seconds: 60 }]) await refused("quizzes_practice_unlimited", () => w.quiz({ practice: true, ...limit }));
    await refused("quizzes_practice_unlimited", () => w.c.query("UPDATE quizzes SET max_attempts = 3 WHERE id = $1", [practice]));
  });
});

test("a question has 1 to 20 marks, and one right answer or several that can all be chosen", { skip }, async () => {
  await rolledBack(async (w, refused) => {
    const quiz = await w.quiz();
    for (const marks of [1, 20]) await w.question(quiz, { marks });
    for (const marks of [0, 21, -1]) await refused("quiz_questions_marks_range", () => w.question(quiz, { marks }), `${marks} marks`);

    // One right answer: whatever was accepted before still is, an option that is not there included.
    await w.question(quiz, { correct_index: 7 });
    for (const [correct_index, correct_indexes] of [[0, "{0,1}"], [1, "{1,3}"], [0, "{0,1,2,3}"]] as const) await w.question(quiz, { correct_index, correct_indexes });
    const wrong: [string, number, string][] = [
      ["none", 0, "{}"],
      ["only one", 0, "{0}"],
      ["not in order", 2, "{2,0}"],
      ["the later ones not in order", 0, "{0,3,1}"],
      ["one twice", 0, "{0,0}"],
      ["a later one twice", 0, "{0,2,2}"],
      ["not the first of them", 2, "{0,2}"],
      ["an option that is not there", 0, "{0,4}"],
      ["below the first option", -1, "{-1,0}"],
      ["an empty place", 0, "{0,1,NULL}"],
      ["a table", 0, "{{0,1},{2,3}}"],
      ["counted from another place", 1, "[0:1]={0,1}"],
    ];
    for (const [label, correct_index, correct_indexes] of wrong) await refused("quiz_question_answers", () => w.question(quiz, { correct_index, correct_indexes }), label);
    await refused("quiz_question_answers", () => w.question(quiz, { correct_indexes: "{0,1}", options: "[]" }), "no options at all");

    // An edit that forgets the other column is refused, not left with half a key.
    const several = await w.question(quiz, { correct_index: 1, correct_indexes: "{1,3}" });
    await refused("quiz_question_answers", () => w.c.query("UPDATE quiz_questions SET correct_index = 2 WHERE id = $1", [several]));
    await refused("quiz_question_answers", () => w.c.query(`UPDATE quiz_questions SET options = '["Invented A", "Invented B"]' WHERE id = $1`, [several]));
    await w.c.query("UPDATE quiz_questions SET correct_index = 2, correct_indexes = NULL WHERE id = $1", [several]);
  });
});

test("an approved version: numbered once in its quiz, by a person, with its questions, its hash and at most 1 MB", { skip }, async () => {
  await rolledBack(async (w, refused) => {
    const quiz = await w.quiz();
    await w.version(quiz, 1);
    await w.version(quiz, 2, { note: "Invented note" });
    await w.version(await w.quiz(), 1);
    await refused("quiz_versions_quiz_no_uq", () => w.version(quiz, 2));
    await refused("quiz_versions_no_check", () => w.version(quiz, 0));
    for (const questions of ["[]", "{}", "null", '"Invented"']) await refused("quiz_versions_questions_check", () => w.version(quiz, 3, { questions }), questions);
    for (const pass_threshold of [-1, 101]) await refused("quiz_versions_pass_threshold_range", () => w.version(quiz, 3, { pass_threshold }));
    for (const content_sha256 of ["", "a".repeat(63), "A".repeat(64)]) await refused("quiz_versions_sha_check", () => w.version(quiz, 3, { content_sha256 }));
    await refused("quiz_versions_approved_by_user_id_users_id_fk", () => w.version(quiz, 3, { approved_by_user_id: randomUUID() }));
    await w.c.query("SAVEPOINT nobody");
    await assert.rejects(w.version(quiz, 3, { approved_by_user_id: null }), (e: PgError) => e.code === "23502", "nobody approved it");
    await w.c.query("ROLLBACK TO SAVEPOINT nobody");
    await refused("quiz_versions_approved_by_user_id_users_id_fk", () => w.c.query("DELETE FROM users WHERE id = $1", [w.admin]), "who approved it stays known");

    // ["xx…"] is 4 characters around the text.
    await w.version(quiz, 3, { questions: JSON.stringify(["x".repeat(1024 * 1024 - 4)]) });
    await refused("quiz_versions_questions_check", () => w.version(quiz, 4, { questions: JSON.stringify(["x".repeat(1024 * 1024 - 3)]) }), "one byte more");
  });
});

test("a version never changes, and goes only with its quiz", { skip }, async () => {
  await rolledBack(async (w, refused) => {
    const quiz = await w.quiz();
    const version = await w.version(quiz, 1);
    const { rows } = await w.c.query("SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'quiz_versions' ORDER BY 1");
    assert.equal(rows.length, 10);
    for (const { column_name: column } of rows) await refused("quiz_version_final", () => w.c.query(`UPDATE quiz_versions SET ${column} = ${column} WHERE id = $1`, [version]), column);
    await refused("quiz_version_final", () => w.c.query("UPDATE quiz_versions SET questions = '[1]', note = 'Invented' WHERE id = $1", [version]));
    await refused("quiz_version_final", () => w.c.query("DELETE FROM quiz_versions WHERE id = $1", [version]), "nobody has answered it, and it is still kept");
    await w.c.query("DELETE FROM quizzes WHERE id = $1", [quiz]);
    assert.equal(await w.count("quiz_versions", quiz), 0);
  });
});

test("an attempt and a submission keep the version they were made with, and everything else about them works as before", { skip }, async () => {
  await rolledBack(async (w, refused) => {
    const quiz = await w.quiz();
    const [v1, v2] = [await w.version(quiz, 1), await w.version(quiz, 2)];
    const elsewhere = await w.version(await w.quiz(), 1);
    await refused("quiz_attempts_version_fk", () => w.attempt(quiz, { version_id: elsewhere }), "another quiz's version");
    await refused("quiz_submissions_version_fk", () => w.submission(quiz, { version_id: elsewhere }), "another quiz's version");

    for (const [table, make] of [["quiz_attempts", w.attempt], ["quiz_submissions", w.submission]] as const) {
      const rule = `${table.slice(0, -1)}_version_fixed`;
      const on = await make(quiz, { version_id: v1 });
      const set = (id: string, to: string | null) => w.c.query(`UPDATE ${table} SET version_id = $2 WHERE id = $1`, [id, to]);
      await refused(rule, () => set(on, v2), "a newer version");
      await refused(rule, () => set(on, null), "none");
      await set(on, v1);
      if (table === "quiz_attempts") await w.c.query("UPDATE quiz_attempts SET closed_at = now() WHERE id = $1", [on]);
      const without = await make(quiz);
      await refused(rule, () => set(without, v1), "begun before the first version");
      if (table === "quiz_attempts") await w.c.query("UPDATE quiz_attempts SET closed_at = now() WHERE id = $1", [without]);
    }

    // What the app does to them: opens, closes, links; one open attempt; a result removed leaves its attempt.
    const attempt = await w.attempt(quiz, { version_id: v2 });
    await refused("quiz_attempts_one_open_uq", () => w.attempt(quiz, { version_id: v1 }), "a second open one, on another version");
    const submission = await w.submission(quiz, { version_id: v2 });
    await w.c.query("UPDATE quiz_attempts SET closed_at = now(), submission_id = $2 WHERE id = $1", [attempt, submission]);
    await w.c.query("DELETE FROM quiz_submissions WHERE id = $1", [submission]);
    assert.deepEqual((await w.c.query("SELECT submission_id, version_id FROM quiz_attempts WHERE id = $1", [attempt])).rows, [{ submission_id: null, version_id: v2 }]);
    // Her login takes her attempts and results with it; the versions are the quiz's.
    await w.submission(quiz, { version_id: v2 });
    await w.c.query("DELETE FROM users WHERE id = $1", [w.learner]);
    assert.deepEqual([await w.count("quiz_attempts", quiz), await w.count("quiz_submissions", quiz), await w.count("quiz_versions", quiz)], [0, 0, 2]);
  });
});

const CHILDREN = ["quiz_questions", "quiz_versions", "quiz_attempts", "quiz_submissions"];

test("deleting a quiz takes everything of it and nothing of another, with versions and results or without", { skip }, async () => {
  await rolledBack(async (w) => {
    const make = async (versions: number) => {
      const quiz = await w.quiz();
      for (let i = 0; i < 2; i++) await w.question(quiz);
      const ids = [];
      for (let no = 1; no <= versions; no++) ids.push(await w.version(quiz, no));
      // A closed attempt with its result and an abandoned one, on each version and on none; then one still open.
      for (const version_id of [null, ...ids]) {
        await w.attempt(quiz, { version_id, closed_at: new Date(), submission_id: await w.submission(quiz, { version_id }) });
        await w.attempt(quiz, { version_id, closed_at: new Date() });
      }
      await w.attempt(quiz, { version_id: ids.at(-1) ?? null });
      return quiz;
    };
    const counts = (quiz: string) => Promise.all(["quizzes", ...CHILDREN].map((table) => w.count(table, quiz)));
    const [old, one, three, kept] = [await make(0), await make(1), await make(3), await make(2)];
    assert.deepEqual(await counts(old), [1, 2, 0, 3, 1]);
    assert.deepEqual(await counts(three), [1, 2, 3, 9, 4]);
    for (const quiz of [old, one]) await w.c.query("DELETE FROM quizzes WHERE id = $1", [quiz]);
    // Several in one statement, and one of them again: nothing left, no error.
    assert.equal((await w.c.query("DELETE FROM quizzes WHERE id = ANY($1::uuid[])", [[three, old]])).rowCount, 1);
    for (const quiz of [old, one, three]) assert.deepEqual(await counts(quiz), [0, 0, 0, 0, 0]);
    assert.deepEqual(await counts(kept), [1, 2, 2, 7, 3]);
  });
});

test("a quiz deleted while somebody starts it on its version waits for her, and then takes that attempt too", { skip }, async () => {
  await committed(async (w, other) => {
    const quiz = await w.quiz();
    const version = await w.version(quiz, 1);
    const pid = (await other.query("SELECT pg_backend_pid() AS pid")).rows[0].pid as number;
    await w.c.query("BEGIN");
    await w.attempt(quiz, { version_id: version });
    const deleting = other.query("DELETE FROM quizzes WHERE id = $1", [quiz]);
    assert.ok(await waits(w.c, pid), "the delete waits");
    await w.c.query("COMMIT");
    assert.equal((await deleting).rowCount, 1);
    for (const table of CHILDREN) assert.equal(await w.count(table, quiz), 0, table);
  });
});

test("approving does not wait for a learner, nor she for it: an attempt begun before the first version is submitted without one", { skip }, async () => {
  await committed(async (w, other) => {
    const quiz = await w.quiz();
    const attempt = await w.attempt(quiz);
    await other.query("SET lock_timeout = '2s'");
    // She submits in one transaction (lib/quizzes/submit.ts); the version is approved in the middle of it.
    await w.c.query("BEGIN");
    await w.c.query("UPDATE quiz_attempts SET closed_at = now() WHERE id = $1", [attempt]);
    const approved = await other.query(
      `INSERT INTO quiz_versions (quiz_id, version_no, questions, pass_threshold, practice, content_sha256, approved_by_user_id) VALUES ($1, 1, '[{}]', 60, false, $2, $3) RETURNING id`,
      [quiz, "a".repeat(64), w.admin],
    );
    const submission = await w.submission(quiz);
    await w.c.query("UPDATE quiz_attempts SET submission_id = $2 WHERE id = $1", [attempt, submission]);
    await w.c.query("COMMIT");
    const { rows } = await w.c.query("SELECT a.version_id AS attempt, s.version_id AS submission FROM quiz_attempts a JOIN quiz_submissions s ON s.id = a.submission_id WHERE a.quiz_id = $1", [quiz]);
    assert.deepEqual(rows, [{ attempt: null, submission: null }]);
    // Two people approving at once: one number, one version.
    const again = (c: Client) => c.query("INSERT INTO quiz_versions (quiz_id, version_no, questions, pass_threshold, practice, content_sha256, approved_by_user_id) SELECT quiz_id, 2, questions, 60, false, content_sha256, approved_by_user_id FROM quiz_versions WHERE id = $1", [approved.rows[0].id]);
    const both = await Promise.allSettled([again(w.c), again(other)]);
    assert.deepEqual(both.map((r) => (r.status === "fulfilled" ? "approved" : (r.reason as PgError).constraint)).sort(), ["approved", "quiz_versions_quiz_no_uq"]);
  });
});

test("a quiz of a programme is switched on only with an approved version; every other quiz as before", { skip }, async () => {
  await rolledBack(async (w, refused) => {
    const scope = { subject_id: null, programme_id: w.programme };
    await refused("quiz_programme_approved", () => w.quiz(scope), "active is the default");
    const quiz = await w.quiz({ ...scope, active: false });
    const on = (id: string) => w.c.query("UPDATE quizzes SET active = true WHERE id = $1", [id]);
    await refused("quiz_programme_approved", () => on(quiz));
    await w.c.query("UPDATE quizzes SET title = 'Invented', practice = true WHERE id = $1", [quiz]);
    await refused("quiz_programme_approved", () => on(quiz), "practice too");
    await w.version(quiz, 1, { practice: true });
    await on(quiz);
    await w.c.query("UPDATE quizzes SET title = 'Invented again' WHERE id = $1", [quiz]);

    // A subject's quiz needs none, switched off and on again; to move to a programme while it is on, it does.
    const school = await w.quiz();
    await w.c.query("UPDATE quizzes SET active = false WHERE id = $1", [school]);
    await on(school);
    const move = () => w.c.query("UPDATE quizzes SET subject_id = NULL, programme_id = $2 WHERE id = $1", [school, w.programme]);
    await refused("quiz_programme_approved", move);
    await w.version(school, 1);
    await move();
  });
});
