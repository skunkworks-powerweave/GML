// The assessment editor, the approval screen, the question report and the cohort
// result (WP 8.2). The pure checks need no database; the rest runs the real
// actions, pages and routes. All text is invented (demo).

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { closeAppDb, outcome, signIn } from "./_server-actions.js";
import { decodeEntities, h, renderSync, withAppRouter, render } from "./_ui.js";
import { needsDatabase, withClient } from "./_harness.js";
import { ASCEND, melWorld, type Person } from "./_mel-world.js";
import { appDb } from "./_review-world.js";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const WEB = "../../apps/web/src";
const ADMIN = `${WEB}/app/(authenticated)/admin/quizzes`;
const checks = () => import("../../apps/web/src/lib/quizzes/checks.ts");
const report = () => import("../../apps/web/src/lib/quizzes/report.ts");

// ── pure ────────────────────────────────────────────────────────────────────

const q = (more: Record<string, unknown> = {}) => ({ id: "a", prompt: "Demo question", options: ["A", "B", "C"], correctIndex: 0, correctIndexes: null as number[] | null, marks: 1, explanation: null as string | null, ...more });
const QUIZ = { practice: false, maxAttempts: null, timeLimitSeconds: null, rttSubjectId: null, programmeId: null, workflow: null, approved: false };

test("what is wrong first: each fault is named with its question", async () => {
  const { quizProblems, blocking } = await checks();
  const codes = (quiz: object, questions: unknown[]) => quizProblems({ ...QUIZ, ...quiz } as never, questions as never).map((p) => (p.question ? `${p.code}:${p.question}` : p.code));
  assert.deepEqual(codes({}, [q()]), []);
  assert.deepEqual(codes({}, []), ["no_questions"]);
  assert.deepEqual(codes({}, [q({ options: ["A"] })]), ["few_options:1"]);
  assert.deepEqual(codes({}, [q(), q({ prompt: "  " })]), ["empty_prompt:2"]);
  assert.deepEqual(codes({}, [q({ options: ["A", " ", "C"] })]), ["empty_option:1"]);
  assert.deepEqual(codes({}, [q({ options: ["A", "B", "A "] })]), ["equal_options:1"]);
  assert.deepEqual(codes({}, [q({ correctIndex: 3 })]), ["no_answer:1"]);
  assert.deepEqual(codes({}, [q({ correctIndex: -1 })]), ["no_answer:1"]);
  assert.deepEqual(codes({}, [q({ correctIndexes: [0] })]), ["no_answer:1"]);
  assert.deepEqual(codes({}, [q({ explanation: "x".repeat(1_048_576) })]), ["too_large"]);
  assert.deepEqual(codes({ practice: true, maxAttempts: 2 }, [q()]), ["practice_limited"]);
  assert.deepEqual(codes({ practice: true, timeLimitSeconds: 60 }, [q()]), ["practice_limited"]);
  assert.deepEqual(codes({ practice: true, rttSubjectId: randomUUID() }, [q()]), ["practice_rtt"]);
  assert.deepEqual(codes({ programmeId: ASCEND, workflow: "teaching", approved: true }, [q()]), ["not_tracking"]);
  assert.deepEqual(codes({ programmeId: ASCEND, workflow: "tracking" }, [q()]), ["needs_approval"]);
  // A programme quiz without approval is said, and does not stop the approval.
  assert.deepEqual(blocking(quizProblems({ ...QUIZ, programmeId: ASCEND, workflow: "tracking" }, [q()])), []);
});

test("edited since the last version: added, removed, changed, moved and the pass mark", async () => {
  const { changesSince } = await checks();
  const version = { passThreshold: 60, questions: [q(), q({ id: "b" }), q({ id: "c" })] };
  const none = { added: [], removed: 0, changed: [], moved: false, passMark: false };
  assert.deepEqual(changesSince(version, 60, version.questions), none);
  assert.deepEqual(changesSince(version, 70, version.questions), { ...none, passMark: true });
  // A row without an explanation is null or the empty string: the same.
  assert.deepEqual(changesSince(version, 60, [q({ explanation: "" }), q({ id: "b" }), q({ id: "c" })]), none);
  assert.deepEqual(changesSince(version, 60, [q(), q({ id: "c", marks: 2 }), q({ id: "d" })]), { added: [3], removed: 1, changed: [2], moved: false, passMark: false });
  assert.deepEqual(changesSince(version, 60, [q({ id: "b" }), q(), q({ id: "c" })]), { ...none, moved: true });
});

// 0 = the right answer of q(), 1 and 2 are wrong; null = skipped.
const picks = (right: number, one = 0, two = 0, skipped = 0) => [...Array<number>(right).fill(0), ...Array<number>(one).fill(1), ...Array<number>(two).fill(2), ...Array<null>(skipped).fill(null)];

test("nothing under 5: the figures, their complements, and the wrong option", async () => {
  const { reportCells } = await report();
  const cells = (p: (number | null)[]) => reportCells(q(), p);
  // 4 people: the caller shows no table at all; the cells themselves give nothing either.
  assert.deepEqual(cells(picks(4)), { right: { kind: "few_right" }, wrong: { kind: "none" } });
  assert.deepEqual(cells(picks(5)), { right: { kind: "percent", percent: 100 }, wrong: { kind: "none" } });
  assert.deepEqual(cells(picks(0, 5)), { right: { kind: "percent", percent: 0 }, wrong: { kind: "option", index: 1 } });
  // 6: one wrong is not told, and no percentage from which it follows.
  assert.deepEqual(cells(picks(5, 1)), { right: { kind: "few_wrong" }, wrong: { kind: "few" } });
  assert.deepEqual(cells(picks(1, 5)), { right: { kind: "few_right" }, wrong: { kind: "option", index: 1 } });
  assert.deepEqual(cells(picks(3, 3)), { right: { kind: "few_right" }, wrong: { kind: "few" } });
  // 9: four wrong.
  assert.deepEqual(cells(picks(5, 4)), { right: { kind: "few_wrong" }, wrong: { kind: "few" } });
  // 20: shown; the wrong option only when 5 or more chose it.
  assert.deepEqual(cells(picks(10, 7, 3)), { right: { kind: "percent", percent: 50 }, wrong: { kind: "option", index: 1 } });
  assert.deepEqual(cells(picks(12, 4, 4)), { right: { kind: "percent", percent: 60 }, wrong: { kind: "few" } });
  assert.deepEqual(cells(picks(15, 0, 0, 5)), { right: { kind: "percent", percent: 75 }, wrong: { kind: "none" } });
  // Several right answers: all or nothing, and only wrong options are "chosen wrong".
  const several = q({ options: ["A", "B", "C"], correctIndex: 0, correctIndexes: [0, 1] });
  assert.deepEqual(reportCells(several, [...Array(5).fill([0, 1]), ...Array(6).fill([0, 2])]), { right: { kind: "percent", percent: 45 }, wrong: { kind: "option", index: 2 } });
});

// ── the form ────────────────────────────────────────────────────────────────

test("the form's state becomes the payload of saveQuizSchema and nothing else", async () => {
  const { fromQuestions, toPayload } = await import(`${ADMIN}/[id]/question-form.tsx`);
  const state = fromQuestions([q({ id: "one", correctIndexes: [0, 2], correctIndex: 0, marks: 3, explanation: "Why" }), q({ id: "two", correctIndex: 1 })]);
  assert.deepEqual(toPayload(state), {
    questions: [
      { id: "one", prompt: "Demo question", options: ["A", "B", "C"], correctIndex: 0, correctIndexes: [0, 2], marks: 3, explanation: "Why" },
      { id: "two", prompt: "Demo question", options: ["A", "B", "C"], correctIndex: 1, correctIndexes: null, marks: 1, explanation: null },
    ],
  });
  // Nothing ticked: -1, which quizProblems names and the server refuses.
  state[0].options.forEach((o: { right: boolean }) => (o.right = false));
  assert.equal(toPayload(state).questions[0].correctIndex, -1);
});

test("the form is labelled and operable: every field has a label, move buttons are named, targets are 44 px", async () => {
  const { QuestionForm } = await import(`${ADMIN}/[id]/question-form.tsx`);
  const html = renderSync(withAppRouter(h(QuestionForm as never, { quizId: randomUUID(), initial: [q({ id: "one" }), q({ id: "two" })] } as never)));
  assert.equal((html.match(/<fieldset/g) ?? []).length >= 2, true);
  assert.match(html, /aria-label="Move question 2 up"/);
  assert.match(html, /aria-label="Move question 1 down"/);
  for (const tag of html.match(/<(button|input|textarea)\b[^>]*>/g) ?? []) assert.match(tag, /min-height:44px|type="checkbox"/, tag);
  // Each checkbox sits in its 44 px label, and says what it does in words.
  assert.match(html, /<label[^>]*min-height:44px[^>]*><input type="checkbox"/);
  assert.match(decodeEntities(html), /Right answer/);
});

// ── with the database ───────────────────────────────────────────────────────

async function world(c: Client) {
  const m = await melWorld(c, "qrep");
  const admin = await m.f.user("programme_admin", "qrep-admin");
  await c.query("UPDATE users SET name = $2 WHERE id = $1", [admin, `Approver ${m.t}`]);
  signIn({ id: admin, role: "programme_admin" });
  let n = 0;
  const quiz = async (questions: object[] = [{}], scope: Record<string, unknown> = { programme_id: ASCEND }) => {
    const slug = `${m.t}-${++n}`;
    const { rows } = await c.query(
      `INSERT INTO quizzes (slug, title, active, programme_id, rtt_subject_id) VALUES ($1, $2, false, $3, $4) RETURNING id`,
      [slug, `Demo quiz ${slug}`, scope.programme_id ?? null, scope.rtt_subject_id ?? null],
    );
    const id = rows[0].id as string;
    for (const [i, more] of questions.entries()) {
      await c.query("INSERT INTO quiz_questions (quiz_id, sequence, prompt, options, correct_index) VALUES ($1, $2, $3, $4, 0)", [id, i + 1, (more as { prompt?: string }).prompt ?? `Demo question ${i + 1}`, JSON.stringify((more as { options?: string[] }).options ?? ["Alpha", "Bravo", "Charlie"])]);
    }
    return { id, slug };
  };
  const approve = async (quizId: string) => {
    const { approveQuiz } = await import("../../apps/web/src/lib/quizzes/versions.ts");
    const r = await approveQuiz(appDb(), { id: admin, role: "programme_admin" }, quizId);
    assert.ok(r.kind === "approved", r.kind);
    return r.versionId;
  };
  const ids = async (quizId: string) => (await c.query("SELECT id, prompt FROM quiz_questions WHERE quiz_id = $1 ORDER BY sequence", [quizId])).rows as { id: string; prompt: string }[];
  /** A stored result of this user: one pick for each question, in order. */
  let minute = 0;
  const result = async (userId: string, quizId: string, versionId: string, pick: (number | null)[], score = 0, passed = false) => {
    const asked = await ids(quizId);
    await c.query(
      `INSERT INTO quiz_submissions (quiz_id, user_id, version_id, answers, score, passed, submitted_at)
       VALUES ($1, $2, $3, $4, $5, $6, timestamptz '2026-12-01' + make_interval(mins => $7))`,
      [quizId, userId, versionId, JSON.stringify(asked.map((x, i) => ({ questionId: x.id, selectedIndex: pick[i] ?? null }))), score, passed, ++minute],
    );
  };
  const people = async (count: number, label: string, opts: Parameters<typeof m.person>[1] = {}) => {
    const out: Person[] = [];
    for (let i = 0; i < count; i++) out.push(await m.person(`${label}${i}`, opts));
    return out;
  };
  const finish = async () => {
    // Before the world goes into replica mode: versions and results go with their quiz.
    await c.query("DELETE FROM quizzes WHERE slug LIKE $1", [`${m.t}%`]);
    await m.finish();
  };
  return { ...m, admin, quiz, approve, ids, result, people, finish };
}
type World = Awaited<ReturnType<typeof world>>;
const withWorld = (body: (w: World) => Promise<void>) =>
  withClient(async (c) => {
    const w = await world(c);
    try {
      await body(w);
    } finally {
      await w.finish();
    }
  });

const save = async (quizId: string, payload: object) => {
  const { saveQuizSchema } = await import("../../apps/web/src/app/(authenticated)/admin/quizzes/[id]/actions.ts");
  return (await saveQuizSchema(quizId, JSON.stringify(payload))) as { ok: boolean; error?: string; message?: string };
};
const item = (prompt: string, more: object = {}) => ({ prompt, options: ["Alpha", "Bravo"], correctIndex: 0, ...more });

test("a question keeps its id when it is edited or moved, and only a removed one loses it", { skip }, async () => {
  await withWorld(async (w) => {
    const quiz = await w.quiz([{ prompt: "one" }, { prompt: "two" }, { prompt: "three" }]);
    const [one, two, three] = (await w.ids(quiz.id)).map((x) => x.id);

    // Moved and reworded.
    assert.equal((await save(quiz.id, { questions: [item("three", { id: three }), item("one, again", { id: one }), item("two", { id: two })] })).ok, true);
    assert.deepEqual(await w.ids(quiz.id), [{ id: three, prompt: "three" }, { id: one, prompt: "one, again" }, { id: two, prompt: "two" }]);

    // The middle one removed, a new one added at the end: the others keep theirs, the new one gets its own.
    assert.equal((await save(quiz.id, { questions: [item("three", { id: three }), item("two", { id: two }), item("four", { id: null })] })).ok, true);
    const after = await w.ids(quiz.id);
    assert.deepEqual(after.slice(0, 2), [{ id: three, prompt: "three" }, { id: two, prompt: "two" }]);
    assert.ok(![one, two, three].includes(after[2]!.id));

    // Every one new: none inherits the id of the question that stood there.
    assert.equal((await save(quiz.id, { questions: [item("five", { id: null }), item("six", { id: "not-a-row" })] })).ok, true);
    assert.ok((await w.ids(quiz.id)).every((x) => ![two, three, after[2]!.id].includes(x.id)));

    // The same id twice: the second is a new question.
    const [five] = (await w.ids(quiz.id)).map((x) => x.id);
    assert.equal((await save(quiz.id, { questions: [item("five", { id: five }), item("copy", { id: five })] })).ok, true);
    const copied = await w.ids(quiz.id);
    assert.equal(copied[0]!.id, five);
    assert.notEqual(copied[1]!.id, five);

    // JSON without ids, as before: by position.
    assert.equal((await save(quiz.id, { questions: [item("copy"), item("five")] })).ok, true);
    assert.deepEqual((await w.ids(quiz.id)).map((x) => x.id), copied.map((x) => x.id));
  });
});

const PAGE = async (name: string, params: Record<string, string>, search: Record<string, string> = {}) => {
  const { default: Page } = await import(`${ADMIN}/[id]/${name}page.tsx`);
  return decodeEntities(await render(withAppRouter(await Page({ params: Promise.resolve(params), searchParams: Promise.resolve(search) }))));
};

const approveForm = async (quizId: string, fields: Record<string, string>) => {
  const { approveQuizAction } = await import(`${ADMIN}/[id]/approve/actions.ts`);
  const fd = new FormData();
  for (const [k, v] of Object.entries({ quizId, ...fields })) fd.set(k, v);
  return (await approveQuizAction(undefined, fd)) as { ok: boolean; message: string };
};
const seenOn = (html: string) => /name="seen" value="([0-9a-f]{64})"/.exec(html)![1]!;

test("the approval screen: what is wrong first, what changed, the approver and date, and only what was shown is approved", { skip }, async () => {
  await withWorld(async (w) => {
    const quiz = await w.quiz([{ options: ["Alpha", "Alpha"] }]);
    const versions = async () => (await w.c.query("SELECT version_no, note FROM quiz_versions WHERE quiz_id = $1 ORDER BY version_no", [quiz.id])).rows;

    let page = await PAGE("approve/", { id: quiz.id });
    assert.match(page, /Question 1: two options say the same/);
    assert.match(page, /learners cannot take it/i);
    const refused = await approveForm(quiz.id, { seen: seenOn(page), note: "" });
    assert.equal(refused.ok, false);
    assert.match(refused.message, /two options say the same/);
    assert.deepEqual(await versions(), []);

    await w.c.query("UPDATE quiz_questions SET options = '[\"Alpha\",\"Bravo\"]' WHERE quiz_id = $1", [quiz.id]);
    page = await PAGE("approve/", { id: quiz.id });
    assert.match(page, /Alpha/);
    assert.match(page, /Right answer/);
    assert.match(page, new RegExp(`Approver ${w.t}`));
    assert.match(page, /Approve as version 1/);

    // Edited after it was shown: not approved.
    const seen = seenOn(page);
    await w.c.query("UPDATE quiz_questions SET prompt = 'Demo question, edited' WHERE quiz_id = $1", [quiz.id]);
    const stale = await approveForm(quiz.id, { seen, note: "" });
    assert.equal(stale.ok, false);
    assert.match(stale.message, /changed/i);
    assert.deepEqual(await versions(), []);

    page = await PAGE("approve/", { id: quiz.id });
    const done = await approveForm(quiz.id, { seen: seenOn(page), note: "Demo note" });
    assert.deepEqual([done.ok, (await versions())], [true, [{ version_no: 1, note: "Demo note" }]]);
    assert.match(done.message, /version 1/);

    await w.c.query("UPDATE quiz_questions SET marks = 2 WHERE quiz_id = $1", [quiz.id]);
    page = await PAGE("approve/", { id: quiz.id });
    assert.match(page, /Changed since version 1: question 1/);
    assert.match(page, /Learners keep getting version 1/);
    assert.match(page, /Approve as version 2/);
    assert.match(page, new RegExp(`Version 1[\\s\\S]*Approver ${w.t}[\\s\\S]*Demo note`));
    assert.match(await PAGE("", { id: quiz.id }), /Learners keep getting version 1/);

    // Each refusal of approveQuiz has a sentence.
    const { loadMessages } = await import("../../apps/web/src/i18n/config.ts");
    for (const locale of ["en", "hi", "bo"] as const) {
      const said = (loadMessages(locale) as unknown as { adminData: { quizzes: { approve: { refused: Record<string, string> } } } }).adminData.quizzes.approve.refused;
      for (const kind of ["forbidden", "not_found", "no_questions", "not_tracking", "practice_rtt", "practice_limited", "bad_note", "too_large", "changed"]) assert.ok(said[kind]?.trim(), `${locale} ${kind}`);
    }
    assert.match((await approveForm(quiz.id, { seen: seenOn(page), note: "x".repeat(501) })).message, /500/);
  });
});

test("the approval screen says how many have the quiz open, and what an approval does to them", { skip }, async () => {
  await withWorld(async (w) => {
    const quiz = await w.quiz();
    const opens = async (label: string, versionId: string | null, seconds = 0) =>
      w.c.query("INSERT INTO quiz_attempts (quiz_id, user_id, version_id, started_at) VALUES ($1, $2, $3, now() - make_interval(secs => $4))", [quiz.id, (await w.person(label)).user, versionId, seconds]);
    const open = async () => /data-testid="approve-open"[^>]*>([^<]*)/.exec(await PAGE("approve/", { id: quiz.id }))?.[1];
    assert.equal(await open(), undefined, "nobody: nothing is said");
    await opens("early", null);
    assert.match((await open())!, /1 person has this quiz open.*start again/);
    const v = await w.approve(quiz.id);
    assert.equal(await open(), undefined, "not one that starts again anyway");
    await opens("later", v, 3600);
    await opens("now", v);
    assert.match((await open())!, /2 people have this quiz open.*started with/);
    await w.c.query("UPDATE quizzes SET time_limit_seconds = 600 WHERE id = $1", [quiz.id]);
    assert.match((await open())!, /1 person has/, "not the one whose time is over");
  });
});

test("a change of practice goes through an approval", { skip }, async () => {
  await withWorld(async (w) => {
    const quiz = await w.quiz();
    await w.approve(quiz.id);
    const page = await PAGE("approve/", { id: quiz.id });
    assert.equal((await approveForm(quiz.id, { seen: seenOn(page), practice: "on", note: "" })).ok, true);
    const row = (await w.c.query("SELECT practice FROM quizzes WHERE id = $1", [quiz.id])).rows[0];
    assert.equal(row.practice, true);
  });
});

test("the pages and the CSV files are for administrators only", { skip }, async () => {
  await withWorld(async (w) => {
    const quiz = await w.quiz();
    await w.approve(quiz.id);
    const p = await w.person("learner");
    signIn({ id: p.user, role: "member" });
    for (const name of ["approve/", "report/", "results/"]) {
      const out = await outcome(() => PAGE(name, { id: quiz.id }));
      assert.equal(out.kind, "redirect", name);
    }
    const { approveQuizAction } = await import(`${ADMIN}/[id]/approve/actions.ts`);
    assert.equal((await outcome(() => approveQuizAction(undefined, new FormData()))).kind, "redirect");
    for (const name of ["report", "results"]) {
      const { GET } = await import(`${WEB}/app/api/admin/quizzes/[id]/${name}/export/route.ts`);
      assert.equal((await GET(new Request("http://test/x"), { params: Promise.resolve({ id: quiz.id }) })).status, 403, name);
    }
  });
});

const csv = async (name: "report" | "results", quizId: string, search = "") => {
  const { GET } = await import(`${WEB}/app/api/admin/quizzes/[id]/${name}/export/route.ts`);
  const res: Response = await GET(new Request(`http://test/x${search}`), { params: Promise.resolve({ id: quizId }) });
  return { status: res.status, text: await res.text() };
};

test("the question report: people of the programme once each, the first try, nothing under 5, no all-versions", { skip }, async () => {
  await withWorld(async (w) => {
    const { questionReport } = await report();
    const quiz = await w.quiz([{ prompt: "Demo first" }, { prompt: "Demo second" }]);
    const v1 = await w.approve(quiz.id);
    const read = (version?: number) => questionReport(appDb(), quiz.id, version);

    const four = await w.people(4, "four");
    for (const p of four) await w.result(p.user, quiz.id, v1, [0, 1]);
    // None of these counts: a second try of the same person, the administrator, somebody outside the programme.
    await w.result(four[0]!.user, quiz.id, v1, [1, 0]);
    await w.result(w.admin, quiz.id, v1, [0, 0]);
    await w.result(await w.f.user("member", "qrep-outsider"), quiz.id, v1, [0, 0]);
    let r = await read();
    assert.deepEqual([r.version!.versionNo, r.people, r.rows], [1, "few", []]);
    let page = await PAGE("report/", { id: quiz.id });
    assert.match(page, /Fewer than 5 people/);
    assert.ok(!page.includes("Demo first"));
    let file = await csv("report", quiz.id);
    assert.equal(file.status, 200);
    assert.equal(file.text.trim().split("\n").length, 1, "the header only");

    // The fifth, since withdrawn, still counts as a number.
    const [fifth] = await w.people(1, "fifth");
    await w.result(fifth!.user, quiz.id, v1, [0, 1]);
    await w.c.query("UPDATE programme_enrolments SET status = 'withdrawn', ended_on = current_date, status_reason = 'demo' WHERE id = $1", [fifth!.enrolment]);
    r = await read();
    assert.deepEqual(r.people, 5);
    assert.deepEqual(r.rows.map((x) => [x.number, x.prompt, x.right, x.wrong]), [
      [1, "Demo first", { kind: "percent", percent: 100 }, { kind: "none" }],
      [2, "Demo second", { kind: "percent", percent: 0 }, { kind: "option", index: 1 }],
    ]);

    // A sixth who differs: now neither figure may be told.
    const [sixth] = await w.people(1, "sixth");
    await w.result(sixth!.user, quiz.id, v1, [2, 0]);
    page = await PAGE("report/", { id: quiz.id });
    assert.match(page, /Fewer than 5 wrong/);
    assert.match(page, /Fewer than 5 right/);
    // The wrong option of the first question was chosen by one person: its cell says so, briefly.
    assert.match(page, /<td>Fewer than 5<\/td>/);
    assert.ok(!/8[0-9] ?%|1[0-9] ?%/.test(page), "no percentage from which 1 of 6 follows");
    file = await csv("report", quiz.id, "?version=1");
    assert.match(file.text, /Demo first/);
    assert.match(file.text, /fewer than 5 wrong/);
    assert.ok(!file.text.includes(four[0]!.name), "no names");

    // A newer version is its own report: the one who took only the old one is not in it, and there is no sum of the two.
    await w.c.query("UPDATE quiz_questions SET prompt = 'Demo first, reworded' WHERE quiz_id = $1 AND sequence = 1", [quiz.id]);
    const v2 = await w.approve(quiz.id);
    for (const p of [...four, fifth!]) await w.result(p.user, quiz.id, v2, [0, 0]);
    r = await read();
    assert.deepEqual([r.version!.versionNo, r.people, r.rows[0]!.prompt], [2, 5, "Demo first, reworded"]);
    assert.equal((await read(1)).people, 6);
    for (const bad of ["?version=all", "?version=3", "?version=1&cohort=x"]) assert.ok((await csv("report", quiz.id, bad)).status >= 400, bad);
    assert.match(await PAGE("report/", { id: quiz.id }, { version: "all" }), /Demo first, reworded/);

    const audit = (await w.c.query("SELECT metadata FROM audit_log WHERE action = 'quiz.report_export' AND entity_id = $1 ORDER BY created_at", [quiz.id])).rows;
    assert.deepEqual(audit.map((a) => a.metadata), [{ versionNo: 1, rows: 0 }, { versionNo: 1, rows: 2 }]);
  });
});

test("a school or RTT quiz counts teachers only", { skip }, async () => {
  await withWorld(async (w) => {
    const { questionReport } = await report();
    const phase = await w.f.row("phases", { label: `P ${w.t}`.slice(0, 24), sequence: 1_100_000_000 + Math.floor(Math.random() * 300_000_000) });
    const term = await w.f.row("terms", { phase_id: phase, name: `Term ${w.t}`, sequence: 1 });
    const subject = await w.f.row("rtt_subjects", { term_id: term, name: `RTT ${w.t}` });
    const quiz = await w.quiz([{}], { rtt_subject_id: subject });
    const v = await w.approve(quiz.id);
    const { zone1 } = await w.place();
    const school = await w.f.row("schools", { zone_id: zone1, name: `School ${w.t}`, code: w.t.slice(-12) });
    for (let i = 0; i < 5; i++) {
      const user = await w.f.user("teacher", `qrep-teacher${i}`);
      await w.f.row("teachers", { school_id: school, full_name: `Teacher ${i} ${w.t}`, user_id: user });
      await w.result(user, quiz.id, v, [0]);
    }
    await w.result(await w.f.user("mentor", "qrep-mentor"), quiz.id, v, [1]);
    const r = await questionReport(appDb(), quiz.id);
    assert.deepEqual([r.people, r.rows[0]!.right], [5, { kind: "percent", percent: 100 }]);
    // The named cohort result is a programme quiz's: rtt/progress has the teachers'.
    assert.equal((await outcome(() => PAGE("results/", { id: quiz.id }))).kind, "notFound");
    assert.equal((await csv("results", quiz.id)).status, 404);
  });
});

test("the cohort result: named, best score, attempts, one cohort or all, audited", { skip }, async () => {
  await withWorld(async (w) => {
    const quiz = await w.quiz();
    const v = await w.approve(quiz.id);
    const other = await w.newCohort("other");
    const [first] = await w.people(1, "asha");
    const [second] = await w.people(1, "bina", { cohortId: other });
    const [gone] = await w.people(1, "gone");
    await w.c.query("UPDATE programme_enrolments SET status = 'withdrawn', ended_on = current_date, status_reason = 'demo' WHERE id = $1", [gone!.enrolment]);
    await w.result(first!.user, quiz.id, v, [1], 40, false);
    await w.result(first!.user, quiz.id, v, [0], 100, true);
    await w.result(second!.user, quiz.id, v, [1], 0, false);
    await w.result(gone!.user, quiz.id, v, [0], 100, true);
    await w.result(w.admin, quiz.id, v, [0], 100, true);

    const { cohortResult } = await report();
    const all = await cohortResult(appDb(), { id: quiz.id, programmeId: ASCEND }, null);
    assert.deepEqual(all.map((r) => [r.name, r.attempts, r.bestScore, r.passed]), [
      [first!.name, 2, 100, true],
      [second!.name, 1, 0, false],
    ]);
    const page = await PAGE("results/", { id: quiz.id }, { cohort: other });
    assert.ok(page.includes(second!.name) && !page.includes(first!.name));
    const file = await csv("results", quiz.id);
    assert.ok(file.text.includes(first!.name) && file.text.includes(second!.name) && !file.text.includes(gone!.name));
    assert.ok(!file.text.includes("@"), "no addresses");
    assert.equal((await csv("results", quiz.id, "?cohort=nonsense")).status, 400);
    assert.equal((await csv("results", quiz.id, "?district=x")).status, 400);
    const audit = (await w.c.query("SELECT metadata FROM audit_log WHERE action = 'quiz.results_export' AND entity_id = $1", [quiz.id])).rows;
    assert.deepEqual(audit.map((a) => a.metadata), [{ rows: 2, cohortId: null }]);
  });
});
