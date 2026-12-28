// lib/learning/progress.ts against Postgres: what a teacher is offered to do
// next, and the arithmetic the lesson, subject and hub pages share.
//
// What this pins (plan s.9, s.7):
//   - lessons are walked in module order then lesson order, ties broken by id,
//     and a module with no lessons has no bar;
//   - "next" is the first lesson not marked done, then a reading, then an active
//     quiz she has not passed and has attempts left on, then a SCORM module she
//     may launch and has not completed; the subject she touched last goes first;
//   - never offered: a subject she is not shown (another zone she never began,
//     a retired subject, even one she started), a withdrawn SCORM module, an
//     inactive quiz, a passed quiz, a quiz with no attempts left;
//   - a teacher who moved keeps what she started (AP-B) and loses what she did not;
//   - staff are never offered a "next" (they have no progress to continue).
//
// Rows are made with SQL, as the app leaves them; the lib is the one under test.
// Other test files may leave programme-wide subjects in the same database, so
// every "nothing left here" assertion says "not in MY subject" rather than "done".

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { ne } from "drizzle-orm";
import { rttSubjects } from "@gml/db/schema";
import { needsDatabase } from "./_harness.js";
import { closeAppDb } from "./_server-actions.js";
import { appDb } from "./_review-world.js";
import { rttWorld, type RttWorld } from "./_rtt-world.js";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});
const lib = () => import("../../apps/web/src/lib/learning/progress.ts");
const store = () => import("../../apps/web/src/lib/scorm/store.ts");

test("lessonNeighbours, moduleCounts and rollUp: order, counts, empty modules, no lesson", async () => {
  const { lessonNeighbours, moduleCounts, rollUp } = await lib();
  const ls = [
    { id: "a", moduleId: "m1" },
    { id: "b", moduleId: "m1" },
    { id: "c", moduleId: "m2" },
  ];
  assert.deepEqual(lessonNeighbours(ls, "a"), { index: 0, total: 3, prev: null, next: ls[1] });
  assert.deepEqual(lessonNeighbours(ls, "b"), { index: 1, total: 3, prev: ls[0], next: ls[2] });
  assert.deepEqual(lessonNeighbours(ls, "c"), { index: 2, total: 3, prev: ls[1], next: null });
  assert.equal(lessonNeighbours(ls, "zzz"), null, "a lesson not in this subject has no place in it");
  assert.equal(lessonNeighbours([], "a"), null);

  const counts = moduleCounts(ls, new Set(["a", "c"]));
  assert.deepEqual([...counts.entries()], [["m1", { done: 1, total: 2 }], ["m2", { done: 1, total: 1 }]]);
  assert.equal(counts.get("m3"), undefined, "a module with no lessons has no entry, so no bar");
  assert.deepEqual([...moduleCounts(ls, new Set(["x"])).values()].map((c) => c.done), [0, 0], "ticks of other items count for nothing");

  const row = (lessonsDone: number, lessonsTotal: number) => ({ lessonsDone, lessonsTotal }) as never;
  assert.deepEqual(rollUp([row(2, 5), row(0, 0), row(3, 3)]), { lessonsDone: 5, lessonsTotal: 8, subjects: 3 });
  assert.deepEqual(rollUp([]), { lessonsDone: 0, lessonsTotal: 0, subjects: 0 });
});

test("subjectLessons walks module sequence, then lesson sequence, ties by id, and the walk is stable", { skip }, async () => {
  const { subjectLessons } = await lib();
  const w = await rttWorld("lp-order");
  try {
    const s = await w.subject();
    const m2 = await w.module(s, 2, "Second");
    const m1 = await w.module(s, 1, "First");
    const m1b = await w.module(s, 1, "First again"); // sequence is not unique
    const l = {
      m2a: await w.lesson(m2, 1),
      m1c: await w.lesson(m1, 3),
      m1a: await w.lesson(m1, 1),
      m1bx: await w.lesson(m1b, 1),
      m1bz: await w.lesson(m1b, 1), // same module, same sequence
    };
    await w.module(s, 3, "Empty");
    const got = await subjectLessons(appDb(), s);
    const ids = got.map((x) => x.id);
    assert.equal(ids.length, 5);
    // Modules of sequence 1 (two of them, ordered by id) come before the sequence-2 one; the empty module adds nothing.
    assert.equal(ids[ids.length - 1], l.m2a);
    const firstModules = got.slice(0, 4).map((x) => x.moduleId);
    assert.deepEqual(new Set(firstModules), new Set([m1, m1b]));
    assert.deepEqual(firstModules, [...firstModules].sort((a, b) => (a === b ? 0 : [m1, m1b].sort().indexOf(a) - [m1, m1b].sort().indexOf(b))), "a module's lessons are together, modules tie-broken by id");
    const inM1 = got.filter((x) => x.moduleId === m1).map((x) => x.id);
    assert.deepEqual(inM1, [l.m1a, l.m1c], "lesson sequence within a module");
    assert.deepEqual((await subjectLessons(appDb(), s)).map((x) => x.id), ids, "the same order every time");
    assert.deepEqual(await subjectLessons(appDb(), randomUUID()), [], "a subject with nothing is an empty walk");
  } finally {
    await w.cleanup();
  }
});

/** A teacher mid-way through one subject with a reading, a quiz and a SCORM module. */
async function course(w: RttWorld) {
  const { insertPackage } = await store();
  const s = await w.subject({ zoneId: w.zoneId });
  const m1 = await w.module(s, 1);
  const m2 = await w.module(s, 2);
  await w.module(s, 3, "Empty module");
  const L1 = await w.lesson(m1, 1);
  const L2 = await w.lesson(m1, 2);
  const L3 = await w.lesson(m2, 1);
  const R1 = await w.reading(s, 1);
  const quiz = await w.quiz(s, { maxAttempts: 2 });
  const pkg = await insertPackage(drizzle(w.c) as never, {
    id: randomUUID(),
    rttSubjectId: s,
    title: `Pkg ${w.T}`,
    manifestIdentifier: "x",
    launchPath: "index.html",
    launchQuery: "",
    masteryScore: null,
    launchData: null,
    uploadedByUserId: w.admin.id,
    totalBytes: 1,
    files: [],
  } as never);
  const pkgId = typeof pkg === "string" ? pkg : ((pkg as { id?: string })?.id ?? "");
  return { s, L1, L2, L3, R1, quiz, pkgId };
}

const tick = (w: RttWorld, col: "rtt_lesson_id" | "rtt_reading_id", id: string, userId = w.teacher.id) =>
  w.c.query(`INSERT INTO rtt_progress (user_id, ${col}) VALUES ($1, $2)`, [userId, id]);
const viewerOf = (w: RttWorld) => ({ id: w.teacher.id, role: "teacher" });
const hrefOf = async (next: () => Promise<unknown>) => ((await next()) as { href?: string } | null)?.href;
const inSubject = (r: unknown, s: string) => typeof r === "object" && r !== null && (r as { subjectId: string }).subjectId === s;

test("next: lesson, then reading, then quiz with attempts left, then SCORM, in order, never a withdrawn or finished one", { skip }, async () => {
  const { nextActivity } = await lib();
  const w = await rttWorld("lp-next");
  try {
    const c = await course(w);
    const next = () => nextActivity(appDb(), viewerOf(w));
    const lessonHref = (id: string) => `/rtt/subject/${c.s}/lesson/${id}`;

    // She starts: L1 done, so this subject is the one she touched last and goes first.
    await tick(w, "rtt_lesson_id", c.L1);
    assert.deepEqual(await next(), { kind: "lesson", subjectId: c.s, subjectName: (await w.c.query(`SELECT name FROM rtt_subjects WHERE id = $1`, [c.s])).rows[0].name, title: `Lesson 2 ${w.T}`, href: lessonHref(c.L2) });

    // Marking a LATER lesson does not skip the earlier one: the first not done is offered.
    await tick(w, "rtt_lesson_id", c.L3);
    assert.equal(((await next()) as { href: string }).href, lessonHref(c.L2));

    // All lessons done (the empty module is no obstacle): the reading.
    await tick(w, "rtt_lesson_id", c.L2);
    const reading = (await next()) as { kind: string; href: string };
    assert.deepEqual([reading.kind, reading.href], ["reading", `/rtt/subject/${c.s}#readings`]);

    // Reading done: the quiz. A failed attempt with one left still offers it.
    await tick(w, "rtt_reading_id", c.R1);
    assert.deepEqual([(await next() as { kind: string }).kind, (await next() as { href: string }).href], ["quiz", `/quizzes/${c.quiz.slug}`]);
    await w.submission(c.quiz.id, w.teacher.id, 30, false);
    assert.equal(((await next()) as { kind: string }).kind, "quiz", "failed once, one attempt left");
    // An inactive quiz is not offered.
    await w.c.query(`UPDATE quizzes SET active = false WHERE id = $1`, [c.quiz.id]);
    assert.ok(!inSubject(await next(), c.s) || ((await next()) as { kind: string }).kind === "scorm", "an inactive quiz is skipped");
    await w.c.query(`UPDATE quizzes SET active = true WHERE id = $1`, [c.quiz.id]);
    // Attempts spent: the quiz is no longer offered; the SCORM module is.
    await w.submission(c.quiz.id, w.teacher.id, 20, false);
    const scorm = (await next()) as { kind: string; href: string };
    assert.deepEqual([scorm.kind, scorm.href], ["scorm", `/scorm/${c.pkgId}`], "no attempts left on the quiz");

    // A withdrawn package is not offered; restored, it is.
    await w.c.query(`UPDATE scorm_packages SET active = false WHERE id = $1`, [c.pkgId]);
    assert.ok(!inSubject(await next(), c.s), "withdrawn SCORM is never offered");
    await w.c.query(`UPDATE scorm_packages SET active = true WHERE id = $1`, [c.pkgId]);
    assert.equal(((await next()) as { kind: string }).kind, "scorm");

    // In progress still counts as not finished; completed does not.
    await w.c.query(`INSERT INTO scorm_attempts (package_id, user_id, lesson_status) VALUES ($1, $2, 'incomplete')`, [c.pkgId, w.teacher.id]);
    assert.equal(((await next()) as { kind: string }).kind, "scorm");
    await w.c.query(`UPDATE scorm_attempts SET lesson_status = 'completed', completed_at = now() WHERE package_id = $1 AND user_id = $2`, [c.pkgId, w.teacher.id]);
    assert.ok(!inSubject(await next(), c.s), "everything in the subject is done: nothing in it is offered");

    // The other learner has her own state: the same subject still starts at L1 for her.
    const other = await w.addTeacher("Other");
    const theirs = await nextActivity(appDb(), { id: other.user.id, role: "teacher" });
    assert.ok(!(inSubject(theirs, c.s) && (theirs as { kind: string }).kind !== "lesson"), "her ticks did not finish anyone else's course");
  } finally {
    await w.cleanup();
  }
});

test("a passed quiz is never offered, whatever else is left", { skip }, async () => {
  const { nextActivity } = await lib();
  const w = await rttWorld("lp-passed");
  try {
    const s = await w.subject({ zoneId: w.zoneId });
    const m = await w.module(s, 1);
    const L1 = await w.lesson(m, 1);
    const q = await w.quiz(s, { maxAttempts: 3 });
    await w.submission(q.id, w.teacher.id, 20, false);
    await w.submission(q.id, w.teacher.id, 90, true);
    await tick(w, "rtt_lesson_id", L1);
    assert.ok(!inSubject(await nextActivity(appDb(), viewerOf(w)), s), "lesson done, quiz passed: nothing left here");
  } finally {
    await w.cleanup();
  }
});

test("scope: never a subject she is not shown or a retired one; she keeps what she started after moving; staff get no 'next'", { skip }, async () => {
  const { nextActivity } = await lib();
  const w = await rttWorld("lp-scope");
  try {
    const next = () => nextActivity(appDb(), viewerOf(w));
    const withLesson = async (opts: Parameters<RttWorld["subject"]>[0]) => {
      const s = await w.subject(opts);
      const l1 = await w.lesson(await w.module(s, 1), 1);
      const l2 = await w.lesson(await w.module(s, 1), 2);
      return { s, l1, l2 };
    };
    const home = await withLesson({ zoneId: w.zoneId });
    const far = await withLesson({ zoneId: w.zoneYId }); // another zone she never began
    const retired = await withLesson({ zoneId: w.zoneId, active: false });

    // She started the retired subject before it was retired, and touched it LAST: still never offered.
    await tick(w, "rtt_lesson_id", home.l1);
    await tick(w, "rtt_lesson_id", retired.l1);
    assert.deepEqual(await hrefOf(next), `/rtt/subject/${home.s}/lesson/${home.l2}`, "the retired and the far subject are skipped; her own is next");

    // She moves to a school in the other zone. What she started stays hers; what she never started in her old zone goes.
    const moved = await w.addTeacher("Mover", w.zoneYId);
    const school = (await w.c.query(`SELECT school_id FROM teachers WHERE id = $1`, [moved.teacherId])).rows[0].school_id as string;
    await w.c.query(`UPDATE teachers SET school_id = $2 WHERE id = $1`, [w.teacherId, school]);
    const untouchedHome = await withLesson({ zoneId: w.zoneId });
    assert.deepEqual(await hrefOf(next), `/rtt/subject/${home.s}/lesson/${home.l2}`, "a subject she started in her old zone is kept after the move");
    assert.ok(!inSubject(await next(), untouchedHome.s), "an untouched subject of her old zone is no longer hers");
    // Her new place's subjects are hers now: once she touches one it is offered first.
    await tick(w, "rtt_lesson_id", far.l1);
    assert.deepEqual(await hrefOf(next), `/rtt/subject/${far.s}/lesson/${far.l2}`, "a subject of her new place, last touched, is offered next");

    // Staff are not learners: nothing to continue.
    for (const u of [w.admin, w.mentor, w.observer]) assert.equal(await nextActivity(appDb(), { id: u.id, role: u.role }), null, u.role);
  } finally {
    await w.cleanup();
  }
});

test("subjects that hold nothing yet are not \"all done\"", { skip }, async () => {
  const { nextActivity } = await lib();
  const w = await rttWorld("lp-empty");
  const undo = new Error("undo");
  try {
    const s = await w.subject({ zoneId: w.zoneId });
    const m = await w.module(s, 1);
    // Only this subject, inside a transaction that is taken back.
    const only = async () => {
      let got: unknown;
      await appDb()
        .transaction(async (tx) => {
          await tx.update(rttSubjects).set({ active: false }).where(ne(rttSubjects.id, s));
          got = await nextActivity(tx as never, viewerOf(w));
          throw undo;
        })
        .catch((e) => assert.equal(e, undo));
      return got;
    };
    assert.equal(await only(), null, "nothing to do and nothing done");
    const L1 = await w.lesson(m, 1);
    assert.ok(inSubject(await only(), s));
    await tick(w, "rtt_lesson_id", L1);
    assert.equal(await only(), "done");
  } finally {
    await w.cleanup();
  }
});
