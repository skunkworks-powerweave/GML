// The rules of marked assessments (spec 174, D9; WP 8.1b), run against a real
// database through lib/quizzes: which version an attempt has, what it is scored
// by, practice, and who a programme quiz is for. The pages and routes are in
// quiz-programme-web.test.ts. All text is invented.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import type { Client } from "pg";
import { closeAppDb } from "./_server-actions.js";
import { connect, needsDatabase, withClient } from "./_harness.js";
import { ASCEND, melWorld, type Person } from "./_mel-world.js";
import { appDb } from "./_review-world.js";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const RTT = "00000000-0000-0000-0000-000000000101";
const MARKER = "ZQXWHY";
const lib = async () => ({
  ...(await import("../../apps/web/src/lib/quizzes/start.ts")),
  ...(await import("../../apps/web/src/lib/quizzes/submit.ts")),
  ...(await import("../../apps/web/src/lib/quizzes/scope.ts")),
  ...(await import("../../apps/web/src/lib/quizzes/versions.ts")),
  ...(await import("../../apps/web/src/lib/quizzes/practice.ts")),
});

// ── the old formula, as submit.ts had it before this package ───────────────
type OldQ = { id: string; options: string[]; correctIndex: number };
function oldScore(qs: OldQ[], answers: unknown) {
  const posted = new Map<string, unknown>();
  for (const a of Array.isArray(answers) ? (answers as unknown[]) : []) {
    if (a && typeof a === "object" && typeof (a as { questionId?: unknown }).questionId === "string") {
      const entry = a as { questionId: string; selectedIndex?: unknown };
      posted.set(entry.questionId, entry.selectedIndex);
    }
  }
  const recorded = qs.map((q) => {
    const raw = posted.get(q.id);
    const optionCount = q.options.length;
    const selectedIndex = typeof raw === "number" && Number.isInteger(raw) && raw >= 0 && raw < optionCount ? raw : null;
    return { questionId: q.id, selectedIndex };
  });
  const answerMap = new Map(recorded.map((a) => [a.questionId, a.selectedIndex] as const));
  let correct = 0;
  let answeredCount = 0;
  for (const q of qs) {
    const picked = answerMap.get(q.id);
    if (picked !== undefined && picked !== null) {
      answeredCount += 1;
      if (picked === q.correctIndex) correct += 1;
    }
  }
  return { recorded, answeredCount, score: qs.length === 0 ? 0 : Math.round((correct / qs.length) * 100) };
}

/** Seeded, so that a failure comes back. */
function random(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** An old-style quiz and answers to it, as a runner or anything else might post them. */
function randomOld(rnd: () => number) {
  const int = (n: number) => Math.floor(rnd() * n);
  const qs = Array.from({ length: 1 + int(30) }, (_, i) => {
    const options = Array.from({ length: 2 + int(5) }, (_, j) => `Invented ${j}`);
    return { id: `q${i}`, options, correctIndex: int(options.length) };
  });
  const junk: unknown[] = [null, -1, 9, 1.5, "1", [0], {}, undefined, true];
  const posted: unknown[] = [];
  for (const q of qs) {
    const how = int(8);
    if (how === 0) continue;
    if (how === 1) posted.push({ questionId: q.id, selectedIndex: junk[int(junk.length)] });
    else if (how === 2) posted.push({ questionId: q.id, selectedIndexes: [q.correctIndex] });
    else if (how === 3) posted.push({ questionId: q.id, selectedIndex: int(q.options.length) }, { questionId: q.id, selectedIndex: q.correctIndex });
    else posted.push({ questionId: q.id, selectedIndex: rnd() < 0.6 ? q.correctIndex : int(q.options.length) });
  }
  posted.push({ questionId: "not-a-question", selectedIndex: 0 }, null, "junk");
  return { qs, posted: int(20) === 0 ? "not an array" : posted };
}

test("one mark and one right answer: 5000 random quizzes are scored and recorded as the old formula did", { skip }, async () => {
  const { scoreAnswers } = await lib();
  const rnd = random(20261223);
  for (let n = 0; n < 5000; n++) {
    const { qs, posted } = randomOld(rnd);
    assert.deepEqual(scoreAnswers(qs, posted), oldScore(qs, posted), `quiz ${n}`);
  }
});

test("marks earned of all marks; several right answers are all or nothing", { skip }, async () => {
  const { scoreAnswers } = await lib();
  const options = ["A", "B", "C"];
  const qs = [
    { id: "a", options, correctIndex: 1, marks: 3 },
    { id: "b", options, correctIndex: 0, correctIndexes: [0, 2], marks: 2 },
    { id: "c", options, correctIndex: 2 },
  ];
  const score = (a: unknown, b: unknown, c: unknown = null) =>
    scoreAnswers(qs, [
      { questionId: "a", selectedIndex: a },
      Array.isArray(b) ? { questionId: "b", selectedIndexes: b } : { questionId: "b", selectedIndex: b },
      { questionId: "c", selectedIndex: c },
    ]);
  assert.equal(score(1, [0, 2], 2).score, 100);
  assert.equal(score(1, null).score, 50);
  assert.equal(score(0, [0, 2]).score, 33);
  assert.equal(score(0, [2, 0]).score, 33, "the order picked in does not matter");
  assert.equal(score(0, [0, 2, 0]).score, 33, "the same option twice is one pick");
  for (const [wrong, why] of [[[0], "one of two"], [[0, 1, 2], "one too many"], [[0, 1], "one right, one wrong"], [[0, 2, "2"], "junk"], [[0, 2, 3], "an option that is not there"], [0, "one answer where several are asked"]] as const) {
    assert.equal(score(0, wrong).score, 0, why);
  }
  assert.deepEqual(score(1, [2, 0]).recorded, [
    { questionId: "a", selectedIndex: 1 },
    { questionId: "b", selectedIndexes: [0, 2] },
    { questionId: "c", selectedIndex: null },
  ]);
  assert.equal(score(1, [0]).answeredCount, 2);
  assert.equal(score(1, []).answeredCount, 1, "nothing picked is skipped");
});

// ── a committed world ──────────────────────────────────────────────────────

/** An ended status has its date (programme_enrolments_open_check). */
const setStatus = (c: Client, enrolment: string, status: string) =>
  c.query("UPDATE programme_enrolments SET status = $2, ended_on = CASE WHEN $3::boolean THEN NULL ELSE current_date END WHERE id = $1", [enrolment, status, status === "active" || status === "paused"]);

type Q = { options?: string[]; correctIndex?: number; correctIndexes?: number[] | null; marks?: number; prompt?: string };
type Made = { id: string; slug: string; questionIds: string[] };

async function world(c: Client) {
  const m = await melWorld(c, "qrules");
  const admin = { id: await m.f.user("programme_admin", "qadmin"), role: "programme_admin" };
  const subject = await m.f.row("subjects", { name: `Subject ${m.t}`, code: m.t.slice(-20) });
  let n = 0;
  const make = async (o: { values?: Record<string, unknown>; school?: boolean; questions?: Q[]; approve?: boolean; practice?: boolean } = {}): Promise<Made> => {
    const slug = `${m.t}-${++n}`;
    const scope = o.school ? { subject_id: subject } : { programme_id: ASCEND, active: false };
    const id = await m.f.row("quizzes", { slug, title: `Quiz ${slug}`, ...scope, ...(o.values ?? {}) });
    const questionIds: string[] = [];
    for (const [i, q] of (o.questions ?? [{}, {}]).entries()) {
      const row = await c.query(
        `INSERT INTO quiz_questions (quiz_id, sequence, prompt, options, correct_index, correct_indexes, marks, explanation)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [id, i + 1, q.prompt ?? `Invented question ${i + 1}`, JSON.stringify(q.options ?? ["First", "Second", "Third"]), q.correctIndex ?? 1, q.correctIndexes ?? null, q.marks ?? 1, `${MARKER} invented explanation ${i + 1}`],
      );
      questionIds.push(row.rows[0].id as string);
    }
    if (o.approve ?? !o.school) {
      const { approveQuiz } = await lib();
      const r = await approveQuiz(appDb(), admin, id, "invented", o.practice);
      assert.equal(r.kind, "approved");
      if (!o.school) await c.query("UPDATE quizzes SET active = true WHERE id = $1", [id]);
    }
    return { id, slug, questionIds };
  };
  const row = async (id: string) => {
    const { db, quizzes, eq } = await quizTables();
    const [q] = await db.select().from(quizzes).where(eq(quizzes.id, id));
    return q!;
  };
  const member = async (name: string, status = "active", role = "member") => {
    const p = await m.person(name, { role });
    if (status !== "active") await setStatus(c, p.enrolment, status);
    return { ...p, actor: { id: p.user, role } };
  };
  const attempts = async (quizId: string, userId: string) =>
    (await c.query("SELECT id, version_id, closed_at, submission_id FROM quiz_attempts WHERE quiz_id = $1 AND user_id = $2 ORDER BY started_at, id", [quizId, userId])).rows as Array<{ id: string; version_id: string | null; closed_at: Date | null; submission_id: string | null }>;
  const stored = async (quizId: string) =>
    (await c.query(
      `SELECT (SELECT count(*)::int FROM quiz_attempts WHERE quiz_id = $1) AS attempts,
              (SELECT count(*)::int FROM quiz_submissions WHERE quiz_id = $1) AS results,
              (SELECT count(*)::int FROM audit_log WHERE entity_id = $1::text) AS audit`,
      [quizId],
    )).rows[0] as { attempts: number; results: number; audit: number };
  return { ...m, admin, subject, make, row, member, attempts, stored };
}
type World = Awaited<ReturnType<typeof world>>;

let tables: Promise<{ db: ReturnType<typeof appDb>; quizzes: (typeof import("../../packages/db/src/schema/quizzes.ts"))["quizzes"]; eq: (typeof import("drizzle-orm"))["eq"] }>;
async function quizTables() {
  return (tables ??= (async () => {
    const { createRequire } = await import("node:module");
    const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
    return { db: appDb(), quizzes: web("@gml/db/schema").quizzes, eq: web("drizzle-orm").eq };
  })());
}

const withWorld = (body: (w: World) => Promise<void>) =>
  withClient(async (c) => {
    const w = await world(c);
    try {
      await body(w);
    } finally {
      await c.query("ROLLBACK").catch(() => undefined);
      // Attempts and results point at a version: they go with their quiz, before the versions' approver.
      await w.finish();
    }
  });

type Ready = Extract<Awaited<ReturnType<Awaited<ReturnType<typeof lib>>["startAttempt"]>>, { kind: "ready" }>;
async function started(w: World, quiz: Made, actor: { id: string; role: string }): Promise<Ready & { attempt: NonNullable<Ready["attempt"]> }> {
  const { startAttempt } = await lib();
  const r = await startAttempt(appDb(), actor, await w.row(quiz.id));
  assert.equal(r.kind, "ready");
  return r as Ready & { attempt: NonNullable<Ready["attempt"]> };
}
async function send(w: World, quiz: Made, actor: { id: string; role: string }, attemptId: string, picks: Array<number | number[] | null>) {
  const { submitAttempt } = await lib();
  const answers = quiz.questionIds.map((questionId, i) =>
    Array.isArray(picks[i]) ? { questionId, selectedIndexes: picks[i] } : { questionId, selectedIndex: picks[i] ?? null },
  );
  return submitAttempt(appDb(), actor, await w.row(quiz.id), attemptId, answers);
}
const submissionOf = async (w: World, id: string) =>
  (await w.c.query("SELECT answers, question_snapshot AS snapshot, version_id, score, passed FROM quiz_submissions WHERE id = $1", [id])).rows[0];

test("a quiz without versions is asked, scored and kept as before", { skip }, async () => {
  await withWorld(async (w) => {
    const quiz = await w.make({ school: true });
    const teacher = { id: await w.f.user("teacher", "old"), role: "teacher" };
    const r = await started(w, quiz, teacher);
    assert.deepEqual(r.questions.map((q) => Object.keys(q).sort()), [["id", "options", "prompt"], ["id", "options", "prompt"]]);
    const sent = await send(w, quiz, teacher, r.attempt.id, [1, 0]);
    assert.ok(sent.kind === "submitted");
    assert.equal(sent.score, 50);
    const s = await submissionOf(w, sent.submissionId);
    assert.equal(s.version_id, null);
    assert.deepEqual(s.answers, [{ questionId: quiz.questionIds[0], selectedIndex: 1 }, { questionId: quiz.questionIds[1], selectedIndex: 0 }]);
    assert.deepEqual(s.snapshot.map((q: object) => Object.keys(q).sort()), Array(2).fill(["correctIndex", "explanation", "id", "options", "prompt"]));
    assert.deepEqual((await w.attempts(quiz.id, teacher.id)).map((a) => a.version_id), [null]);
  });
});

test("approving: administrators only; refuses what cannot be a version; numbers, hashes and audits each one", { skip }, async () => {
  await withWorld(async (w) => {
    const { approveQuiz } = await lib();
    const { sha256 } = await import("../../apps/web/src/lib/workbook/curriculum.ts");
    const quiz = await w.make({ approve: false, questions: [{ marks: 2 }, { correctIndex: 0, correctIndexes: [0, 2] }] });
    const teacher = { id: await w.f.user("teacher", "no"), role: "teacher" };
    const kind = async (id: string, by = w.admin, note?: string, practice?: boolean) => (await approveQuiz(appDb(), by, id, note, practice)).kind;

    assert.equal(await kind(quiz.id, teacher), "forbidden");
    assert.equal(await kind("00000000-0000-0000-0000-00000000dead"), "not_found");
    assert.equal(await kind("not-an-id"), "not_found");
    assert.equal(await kind((await w.make({ approve: false, questions: [] })).id), "no_questions");
    assert.equal(await kind((await w.make({ approve: false, values: { programme_id: RTT } })).id), "not_tracking");
    assert.equal(await kind((await w.make({ approve: false, values: { max_attempts: 2 } })).id, w.admin, undefined, true), "practice_limited");
    assert.equal(await kind((await w.make({ approve: false, values: { time_limit_seconds: 600 } })).id, w.admin, undefined, true), "practice_limited");
    assert.equal(await kind(quiz.id, w.admin, "x".repeat(501)), "bad_note");
    assert.equal((await w.stored(quiz.id)).audit, 0);

    const first = await approveQuiz(appDb(), w.admin, quiz.id, "first approval");
    assert.ok(first.kind === "approved" && first.versionNo === 1);
    const second = await approveQuiz(appDb(), w.admin, quiz.id, null, true);
    assert.ok(second.kind === "approved" && second.versionNo === 2);
    const { rows } = await w.c.query("SELECT version_no, questions, pass_threshold, practice, content_sha256, note, approved_by_user_id FROM quiz_versions WHERE quiz_id = $1 ORDER BY version_no", [quiz.id]);
    assert.deepEqual(rows.map((v) => [v.version_no, v.practice, v.note, v.pass_threshold, v.approved_by_user_id]), [[1, false, "first approval", 60, w.admin.id], [2, true, null, 60, w.admin.id]]);
    assert.deepEqual(rows[0].questions, [
      { id: quiz.questionIds[0], prompt: "Invented question 1", options: ["First", "Second", "Third"], correctIndex: 1, correctIndexes: null, marks: 2, explanation: `${MARKER} invented explanation 1` },
      { id: quiz.questionIds[1], prompt: "Invented question 2", options: ["First", "Second", "Third"], correctIndex: 0, correctIndexes: [0, 2], marks: 1, explanation: `${MARKER} invented explanation 2` },
    ]);
    for (const v of rows) assert.equal(v.content_sha256, sha256(v.questions), "the hash is of the questions as stored");
    assert.equal((await w.row(quiz.id)).practice, true, "the quiz says what its newest version says");
    const audit = await w.c.query("SELECT action, user_id, metadata FROM audit_log WHERE entity_id = $1 ORDER BY created_at", [quiz.id]);
    assert.deepEqual(audit.rows.map((r) => [r.action, r.user_id, r.metadata.versionNo]), [["quiz.version.approve", w.admin.id, 1], ["quiz.version.approve", w.admin.id, 2]]);
    assert.ok(!JSON.stringify(audit.rows).includes(MARKER));
  });
});

test("an RTT quiz is not approved as practice, and approving an active quiz does not switch it off", { skip }, async () => {
  await withWorld(async (w) => {
    const { approveQuiz } = await lib();
    const phase = await w.f.row("phases", { label: `P ${w.t}`.slice(0, 24), sequence: 1_500_000_000 + Math.floor(Math.random() * 400_000_000) });
    const term = await w.f.row("terms", { phase_id: phase, name: `Term ${w.t}`, sequence: 1 });
    const rttSubject = await w.f.row("rtt_subjects", { term_id: term, name: `RTT ${w.t}` });
    const quiz = await w.make({ approve: false, values: { programme_id: null, rtt_subject_id: rttSubject, active: true } });
    assert.equal((await approveQuiz(appDb(), w.admin, quiz.id, null, true)).kind, "practice_rtt");
    assert.equal((await approveQuiz(appDb(), w.admin, quiz.id)).kind, "approved");
    assert.equal((await w.row(quiz.id)).active, true);
  });
});

test("the list of an RTT subject shows the pass mark that counts: the approved one", { skip }, async () => {
  await withWorld(async (w) => {
    const { listSubjectAssessments } = await import("../../apps/web/src/lib/rtt/assessments.ts");
    const { approveQuiz } = await lib();
    const phase = await w.f.row("phases", { label: `M ${w.t}`.slice(0, 24), sequence: 1_500_000_000 + Math.floor(Math.random() * 400_000_000) });
    const term = await w.f.row("terms", { phase_id: phase, name: `Term ${w.t}`, sequence: 1 });
    const subject = await w.f.row("rtt_subjects", { term_id: term, name: `RTT mark ${w.t}` });
    const quiz = await w.make({ approve: false, values: { programme_id: null, rtt_subject_id: subject, active: true, pass_threshold: 40 } });
    const shown = async () => (await listSubjectAssessments(appDb(), subject, w.admin.id)).map((q) => q.passThreshold);
    assert.deepEqual(await shown(), [40], "no version: the quiz's own");
    await approveQuiz(appDb(), w.admin, quiz.id);
    await w.c.query("UPDATE quizzes SET pass_threshold = 90 WHERE id = $1", [quiz.id]);
    assert.deepEqual(await shown(), [40], "raised, and not yet approved");
    await approveQuiz(appDb(), w.admin, quiz.id);
    assert.deepEqual(await shown(), [90]);
  });
});

test("an attempt keeps the version it was started on: its questions, its key and its pass mark", { skip }, async () => {
  await withWorld(async (w) => {
    const { approveQuiz } = await lib();
    const quiz = await w.make({ questions: [{ marks: 3 }, { correctIndex: 0, correctIndexes: [0, 2] }] });
    const p = await w.member("kept");
    const first = await started(w, quiz, p.actor);
    assert.deepEqual(first.questions.map((q) => [Object.keys(q).sort().join(), q.multiple]), [["id,options,prompt", undefined], ["id,multiple,options,prompt", true]]);
    assert.ok(!JSON.stringify(first).includes(MARKER) && !JSON.stringify(first).includes("correct"), "no key goes to a runner");

    // Edited and approved again while she is answering: another key, another wording, another pass mark.
    await w.c.query("UPDATE quiz_questions SET prompt = 'Reworded', correct_index = 0, correct_indexes = NULL WHERE id = $1", [quiz.questionIds[0]]);
    await w.c.query("UPDATE quizzes SET pass_threshold = 100 WHERE id = $1", [quiz.id]);
    assert.equal((await approveQuiz(appDb(), w.admin, quiz.id)).kind, "approved");

    const again = await started(w, quiz, p.actor);
    assert.equal(again.attempt.id, first.attempt.id);
    assert.equal(again.questions[0]!.prompt, "Invented question 1");
    const sent = await send(w, quiz, p.actor, first.attempt.id, [1, [0]]);
    assert.ok(sent.kind === "submitted");
    assert.deepEqual([sent.score, sent.passed, sent.questionCount, sent.answeredCount], [75, true, 2, 2], "against version 1: 3 of 4 marks, pass mark 60");
    const s = await submissionOf(w, sent.submissionId);
    const { rows } = await w.c.query("SELECT id FROM quiz_versions WHERE quiz_id = $1 ORDER BY version_no", [quiz.id]);
    assert.equal(s.version_id, rows[0].id);
    assert.deepEqual(s.answers, [{ questionId: quiz.questionIds[0], selectedIndex: 1 }, { questionId: quiz.questionIds[1], selectedIndexes: [0] }]);
    assert.deepEqual([s.snapshot[0].correctIndex, s.snapshot[0].marks, s.snapshot[1].correctIndexes, s.snapshot[1].marks], [1, 3, [0, 2], undefined]);

    // Sent again: nothing more is recorded, and what was recorded is the answer.
    assert.equal((await send(w, quiz, p.actor, first.attempt.id, [1, [0, 2]])).kind, "attempt_closed");
    const { recordedFor } = await lib();
    assert.deepEqual(await recordedFor(appDb(), p.user, quiz.id, first.attempt.id), { submissionId: sent.submissionId, score: 75, passed: true, questionCount: 2, answeredCount: 2 });

    const next = await started(w, quiz, p.actor);
    assert.equal(next.questions[0]!.prompt, "Reworded", "the next attempt has the newest version");
    const full = await send(w, quiz, p.actor, next.attempt.id, [0, [2, 0]]);
    assert.ok(full.kind === "submitted");
    assert.deepEqual([full.score, full.passed], [100, true]);
    assert.equal((await submissionOf(w, full.submissionId)).version_id, rows[1].id);
  });
});

test("an attempt begun before the first version is replaced at the next start; sent without one it is scored from the rows", { skip }, async () => {
  await withWorld(async (w) => {
    const { approveQuiz, startAttempt } = await lib();
    const quiz = await w.make({ school: true, values: { max_attempts: 1 } });
    const reopens = { id: await w.f.user("teacher", "reopens"), role: "teacher" };
    const sends = { id: await w.f.user("teacher", "sends"), role: "teacher" };
    const old = await started(w, quiz, reopens);
    const held = await started(w, quiz, sends);
    assert.equal((await approveQuiz(appDb(), w.admin, quiz.id)).kind, "approved");
    await w.c.query("UPDATE quiz_questions SET correct_index = 2 WHERE quiz_id = $1", [quiz.id]);

    const sent = await send(w, quiz, sends, held.attempt.id, [2, 2]);
    assert.ok(sent.kind === "submitted");
    assert.equal(sent.score, 100, "from the rows, as today");
    assert.equal((await submissionOf(w, sent.submissionId)).version_id, null);

    const now = await started(w, quiz, reopens);
    assert.notEqual(now.attempt.id, old.attempt.id);
    const rows = await w.attempts(quiz.id, reopens.id);
    assert.deepEqual(rows.map((a) => [a.id, a.version_id === null, a.closed_at === null, a.submission_id]), [[old.attempt.id, true, false, null], [now.attempt.id, false, true, null]]);
    const onVersion = await send(w, quiz, reopens, now.attempt.id, [1, 1]);
    assert.ok(onVersion.kind === "submitted", "the one try she has is not lost");
    assert.equal(onVersion.score, 100, "the version's key");
    assert.equal((await startAttempt(appDb(), reopens, await w.row(quiz.id))).kind, "attempts_exhausted");
    assert.equal((await send(w, quiz, reopens, old.attempt.id, [1, 1])).kind, "attempt_closed");
  });
});

test("an old attempt with no time left is not replaced: the answers already on their way are still scored", { skip }, async () => {
  await withWorld(async (w) => {
    const { approveQuiz, startAttempt } = await lib();
    const quiz = await w.make({ school: true, values: { time_limit_seconds: 600 } });
    const teacher = { id: await w.f.user("teacher", "late"), role: "teacher" };
    const old = await started(w, quiz, teacher);
    assert.equal((await approveQuiz(appDb(), w.admin, quiz.id)).kind, "approved");
    await w.c.query("UPDATE quiz_attempts SET started_at = now() - interval '605 seconds' WHERE id = $1", [old.attempt.id]);
    assert.equal((await startAttempt(appDb(), teacher, await w.row(quiz.id))).kind, "time_up");
    assert.equal((await send(w, quiz, teacher, old.attempt.id, [1, 1])).kind, "submitted");
  });
});

/** Holds rows in a second connection until `n` statements wait for them, then lets them go. */
async function together<T>(lock: string, id: string, waiting: string, runs: Array<() => Promise<T>>): Promise<T[]> {
  const holder = await connect();
  try {
    await holder.query("BEGIN");
    await holder.query(lock, [id]);
    const going = runs.map((run) => run());
    let seen = 0;
    for (let i = 0; i < 300 && seen < runs.length; i++) {
      await new Promise((r) => setTimeout(r, 20));
      // Inside the holder's transaction the activity view is a snapshot until cleared.
      await holder.query("SELECT pg_stat_clear_snapshot()");
      seen = (await holder.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE $1", [waiting])).rows[0].n;
    }
    await holder.query("ROLLBACK");
    const done = await Promise.all(going);
    assert.equal(seen, runs.length, `both were waiting on ${waiting}`);
    return done;
  } finally {
    await holder.end();
  }
}

test("two tabs: one new attempt replaces the old one, and one of two submissions is recorded; two approvals get two numbers", { skip }, async () => {
  await withWorld(async (w) => {
    const { approveQuiz } = await lib();
    const quiz = await w.make({ school: true });
    const teacher = { id: await w.f.user("teacher", "tabs"), role: "teacher" };
    const old = await started(w, quiz, teacher);
    const approve = () => approveQuiz(appDb(), w.admin, quiz.id);
    const both = await together("SELECT 1 FROM quizzes WHERE id = $1 FOR UPDATE", quiz.id, '%from "quizzes"%for no key update%', [approve, approve]);
    assert.deepEqual(both.map((r) => (r.kind === "approved" ? r.versionNo : r.kind)).sort(), [1, 2]);

    const opened = await together("SELECT 1 FROM quiz_attempts WHERE id = $1 FOR UPDATE", old.attempt.id, '%"quiz_attempts"%', [() => started(w, quiz, teacher), () => started(w, quiz, teacher)]);
    assert.equal(opened[0]!.attempt.id, opened[1]!.attempt.id);
    assert.notEqual(opened[0]!.attempt.id, old.attempt.id);
    assert.equal((await w.attempts(quiz.id, teacher.id)).filter((a) => a.closed_at === null).length, 1);

    const attempt = opened[0]!.attempt.id;
    const sent = await together("SELECT 1 FROM quiz_attempts WHERE id = $1 FOR UPDATE", attempt, 'update "quiz_attempts"%', [() => send(w, quiz, teacher, attempt, [1, 1]), () => send(w, quiz, teacher, attempt, [1, 1])]);
    assert.deepEqual(sent.map((r) => r.kind).sort(), ["attempt_closed", "submitted"]);
    assert.equal((await w.stored(quiz.id)).results, 1);
  });
});

test("practice: answered with the explanation at once, and nothing is stored", { skip }, async () => {
  await withWorld(async (w) => {
    const { approveQuiz, checkAnswer, startAttempt, submitAttempt } = await lib();
    const quiz = await w.make({ practice: true, questions: [{}, { correctIndex: 0, correctIndexes: [0, 2] }] });
    const p = await w.member("practises");
    const before = await w.stored(quiz.id);
    const r = await startAttempt(appDb(), p.actor, await w.row(quiz.id));
    assert.ok(r.kind === "practice");
    assert.deepEqual(r.questions.map((q) => Object.keys(q).sort().join()), ["id,options,prompt", "id,multiple,options,prompt"]);
    assert.ok(!JSON.stringify(r).includes(MARKER) && !JSON.stringify(r).includes("correct"));
    const check = async (i: number, picks: unknown, actor = p.actor, versionId = r.versionId) =>
      checkAnswer(appDb(), actor, await w.row(quiz.id), versionId, quiz.questionIds[i]!, picks);

    assert.deepEqual(await check(0, [1]), { correct: true, rightIndexes: [1], explanation: `${MARKER} invented explanation 1` });
    assert.deepEqual(await check(0, [0]), { correct: false, rightIndexes: [1], explanation: `${MARKER} invented explanation 1` });
    assert.deepEqual((await check(1, [2, 0]))?.correct, true);
    assert.deepEqual((await check(1, [0]))?.correct, false);
    for (const nothing of [[], null, "1", [9], [1, "x"]]) assert.equal(await check(0, nothing), null, `no answer, no key: ${JSON.stringify(nothing)}`);
    assert.equal((await submitAttempt(appDb(), p.actor, await w.row(quiz.id), "00000000-0000-0000-0000-00000000dead", [])).kind, "practice");

    const stranger = { id: await w.f.user("member", "stranger"), role: "member" };
    const done = await w.member("finished", "completed");
    for (const who of [stranger, done.actor]) assert.equal(await check(0, [1], who), null);
    assert.equal(await check(0, [1], p.actor, "00000000-0000-0000-0000-00000000dead"), null);
    const other = await w.make({ practice: true });
    const theirs = (await w.c.query("SELECT id FROM quiz_versions WHERE quiz_id = $1", [other.id])).rows[0].id;
    assert.equal(await check(0, [1], p.actor, theirs), null, "another quiz's version");
    assert.deepEqual(await w.stored(quiz.id), before, "no attempt, no result, no audit row");

    // Made into a marked quiz: its key is no longer handed out, not even by the practice version's number.
    assert.equal((await approveQuiz(appDb(), w.admin, quiz.id, null, false)).kind, "approved");
    assert.equal(await check(0, [1]), null);
    const marked = (await w.c.query("SELECT id FROM quiz_versions WHERE quiz_id = $1 AND NOT practice", [quiz.id])).rows[0].id;
    assert.equal(await check(0, [1], p.actor, marked), null);
    // And back to practice: the marked version's key is not given by naming it.
    assert.equal((await approveQuiz(appDb(), w.admin, quiz.id, null, true)).kind, "approved");
    assert.equal(await check(0, [1], p.actor, marked), null);
    assert.equal((await check(0, [1]))?.correct, true);
    await w.c.query("UPDATE quizzes SET active = false WHERE id = $1", [quiz.id]);
    assert.equal(await check(0, [1]), null);
  });
});

test("a marked quiz hands out no key through the practice check", { skip }, async () => {
  await withWorld(async (w) => {
    const { checkAnswer } = await lib();
    const marked = await w.make();
    const old = await w.make({ school: true });
    const p = await w.member("asks");
    const teacher = { id: await w.f.user("teacher", "asks-too"), role: "teacher" };
    assert.equal(await checkAnswer(appDb(), p.actor, await w.row(marked.id), null, marked.questionIds[0]!, [1]), null);
    assert.equal(await checkAnswer(appDb(), teacher, await w.row(old.id), null, old.questionIds[0]!, [1]), null);
  });
});

test("who a programme quiz is for: administrators, and her active, paused or completed enrolment (completed: results only)", { skip }, async () => {
  await withWorld(async (w) => {
    const { quizAccess, quizShownTo, startAttempt, submitAttempt } = await lib();
    const quiz = await w.make();
    const row = await w.row(quiz.id);
    const access = (actor: { id: string; role: string }) => quizAccess(appDb(), actor, row);
    const people: Array<[string, { id: string; role: string }, "take" | "results" | null]> = [
      ["programme administrator", w.admin, "take"],
      ["super administrator", { id: await w.f.user("super_admin", "super"), role: "super_admin" }, "take"],
      ["active", (await w.member("act")).actor, "take"],
      ["paused", (await w.member("pau", "paused")).actor, "take"],
      ["completed", (await w.member("com", "completed")).actor, "results"],
      ["withdrawn", (await w.member("wit", "withdrawn")).actor, null],
      ["not completed", (await w.member("not", "not_completed")).actor, null],
      ["a teacher login with an enrolment", (await w.member("tea", "active", "teacher")).actor, "take"],
      ["a teacher without one", { id: await w.f.user("teacher", "plain"), role: "teacher" }, null],
      ["a member without one", { id: await w.f.user("member", "none"), role: "member" }, null],
    ];
    const off = await w.member("off");
    await w.c.query("UPDATE ascend_participants SET active = false WHERE id = $1", [off.participant]);
    people.push(["a deactivated participant", off.actor, null]);
    const unused = await w.member("unused");
    await w.c.query("UPDATE users SET active = false WHERE id = $1", [unused.user]);
    people.push(["an inactive login", unused.actor, null]);
    for (const [who, actor, expected] of people) {
      assert.equal(await access(actor), expected, who);
      assert.equal(await quizShownTo(appDb(), actor, row), expected === "take", who);
      assert.equal((await startAttempt(appDb(), actor, row)).kind, expected === "take" ? "ready" : "gone", who);
      if (expected !== "take") assert.equal((await submitAttempt(appDb(), actor, row, "00000000-0000-0000-0000-00000000dead", [])).kind, "gone", who);
    }

    // Withdrawn after the start: her answers are refused and nothing is scored.
    const p = await w.member("leaves");
    const open = await started(w, quiz, p.actor);
    await setStatus(w.c, p.enrolment, "withdrawn");
    assert.equal((await send(w, quiz, p.actor, open.attempt.id, [1, 1])).kind, "gone");

    // A quiz put on a programme that is not tracked is shown to nobody.
    const wrong = await w.make({ approve: false, values: { programme_id: RTT } });
    assert.equal(await quizAccess(appDb(), w.admin, await w.row(wrong.id)), null);
    // Quizzes on a subject are as they were.
    const school = await w.make({ school: true });
    assert.equal(await quizShownTo(appDb(), { id: off.user, role: "teacher" }, await w.row(school.id)), true);
  });
});

test("an attempt begun as a marked one is still scored by its version when the quiz is made practice meanwhile", { skip }, async () => {
  await withWorld(async (w) => {
    const { approveQuiz } = await lib();
    const quiz = await w.make({});
    const p = await w.member("begun");
    const r = await started(w, quiz, p.actor);
    const [marked] = await w.attempts(quiz.id, p.user);
    assert.equal((await approveQuiz(appDb(), w.admin, quiz.id, null, true)).kind, "approved");
    const sent = await send(w, quiz, p.actor, r.attempt.id, [1, 1]);
    assert.ok(sent.kind === "submitted", sent.kind);
    assert.equal(sent.score, 100);
    assert.equal((await submissionOf(w, sent.submissionId)).version_id, marked!.version_id);
    // Sent again: that attempt takes no more. Anything that is not such an attempt is practice, and nothing is stored.
    assert.equal((await send(w, quiz, p.actor, r.attempt.id, [1, 1])).kind, "attempt_closed");
    assert.equal((await send(w, quiz, p.actor, "00000000-0000-0000-0000-00000000dead", [1, 1])).kind, "practice");
  });
});
