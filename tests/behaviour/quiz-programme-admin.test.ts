// The administrator's side of marked assessments (WP 8.1b): the editor's save
// writes marks and several right answers together, practice and programme have
// their rules, and a quiz is made for a programme. The real actions and pages
// against a real database. All text is invented.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import type { Client } from "pg";
import { closeAppDb, outcome, signIn } from "./_server-actions.js";
import { decodeEntities, h, renderSync, withAppRouter } from "./_ui.js";
import { connect, needsDatabase, withClient } from "./_harness.js";
import { form } from "./_admin-fixture.js";
import { ASCEND, melWorld } from "./_mel-world.js";
import { appDb } from "./_review-world.js";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const RTT = "00000000-0000-0000-0000-000000000101";
const APP = "../../apps/web/src/app/(authenticated)/admin";

type Saved = { ok: boolean; error?: string; message?: string };
const save = async (quizId: string, payload: object): Promise<Saved> => {
  const { saveQuizSchema } = await import("../../apps/web/src/app/(authenticated)/admin/quizzes/[id]/actions.ts");
  return (await saveQuizSchema(quizId, JSON.stringify(payload))) as Saved;
};
const approve = async (admin: string, quizId: string, practice?: boolean) => {
  const { approveQuiz } = await import("../../apps/web/src/lib/quizzes/versions.ts");
  return approveQuiz(appDb(), { id: admin, role: "programme_admin" }, quizId, null, practice);
};

async function world(c: Client) {
  const m = await melWorld(c, "qadm");
  const admin = await m.f.user("programme_admin", "qadm-admin");
  signIn({ id: admin, role: "programme_admin" });
  const subject = await m.f.row("subjects", { name: `Subject ${m.t}`, code: m.t.slice(-20) });
  const phase = await m.f.row("phases", { label: `P ${m.t}`.slice(0, 24), sequence: 1_100_000_000 + randomInt(300_000_000) });
  const term = await m.f.row("terms", { phase_id: phase, name: `Term ${m.t}`, sequence: 1 });
  const rttSubject = await m.f.row("rtt_subjects", { term_id: term, name: `RTT ${m.t}` });
  // Quizzes made through the actions are not registered by f.row.
  m.f.defer("DELETE FROM quizzes WHERE slug LIKE $1", [`${m.t}%`]);
  let n = 0;
  const quiz = async (scope: Record<string, unknown>) => {
    const slug = `${m.t}-${++n}`;
    const id = await m.f.row("quizzes", { slug, title: `Quiz ${slug}`, active: false, ...scope });
    await c.query("INSERT INTO quiz_questions (quiz_id, sequence, prompt, options, correct_index) VALUES ($1, 1, 'Invented', '[\"A\",\"B\",\"C\"]', 0)", [id]);
    return { id, slug };
  };
  const row = async (id: string) => (await c.query("SELECT title, programme_id, subject_id, rtt_subject_id, practice, active, max_attempts, time_limit_seconds FROM quizzes WHERE id = $1", [id])).rows[0];
  const questions = async (id: string) => (await c.query("SELECT correct_index, correct_indexes, marks FROM quiz_questions WHERE quiz_id = $1 ORDER BY sequence", [id])).rows;
  return { ...m, admin, subject, rttSubject, quiz, row, questions };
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

async function exported(quizId: string): Promise<Record<string, unknown> & { questions: Array<Record<string, unknown>> }> {
  const { default: Editor } = await import(`${APP}/quizzes/[id]/page.tsx`);
  type El = { props: Record<string, unknown> };
  const find = (node: unknown): El | undefined => {
    if (Array.isArray(node)) return node.map(find).find(Boolean);
    if (!node || typeof node !== "object" || !("props" in node)) return undefined;
    const el = node as El;
    return typeof el.props.initialJson === "string" ? el : find(el.props.children);
  };
  return JSON.parse(find(await Editor({ params: Promise.resolve({ id: quizId }) }))!.props.initialJson as string);
}

const q = (more: object = {}) => ({ prompt: "Invented", options: ["A", "B", "C"], correctIndex: 0, ...more });

test("the editor saves marks and several right answers together with correct_index, and exports them again", { skip }, async () => {
  await withWorld(async (w) => {
    const quiz = await w.quiz({ subject_id: w.subject });
    assert.deepEqual(await save(quiz.id, { questions: [q({ correctIndex: 1, correctIndexes: [2, 1], marks: 4 }), q()] }), { ok: true, questionCount: 2 });
    assert.deepEqual(await w.questions(quiz.id), [{ correct_index: 1, correct_indexes: [1, 2], marks: 4 }, { correct_index: 0, correct_indexes: null, marks: 1 }]);
    const out = await exported(quiz.id);
    assert.deepEqual([out.questions[0]!.correctIndexes, out.questions[0]!.marks, "correctIndexes" in out.questions[1]!, "marks" in out.questions[1]!, "practice" in out], [[1, 2], 4, false, false, false]);
    assert.equal((await save(quiz.id, out)).ok, true, "its own export saves");
    assert.deepEqual((await w.questions(quiz.id))[0], { correct_index: 1, correct_indexes: [1, 2], marks: 4 });

    for (const [bad, error] of [
      [q({ correctIndexes: [0] }), "invalid_correct_indexes"],
      [q({ correctIndexes: [0, 0] }), "invalid_correct_indexes"],
      [q({ correctIndexes: [0, 3] }), "invalid_correct_indexes"],
      [q({ correctIndexes: [0, "1"] }), "invalid_correct_indexes"],
      [q({ correctIndexes: "0,1" }), "invalid_correct_indexes"],
      [q({ correctIndex: 2, correctIndexes: [0, 2] }), "invalid_correct_indexes"],
      [q({ marks: 0 }), "invalid_marks"],
      [q({ marks: 21 }), "invalid_marks"],
      [q({ marks: 1.5 }), "invalid_marks"],
    ] as const) {
      const r = await save(quiz.id, { questions: [bad] });
      assert.deepEqual([r.ok, r.error, Boolean(r.message)], [false, error, true], JSON.stringify(bad));
    }
    assert.deepEqual((await w.questions(quiz.id))[0], { correct_index: 1, correct_indexes: [1, 2], marks: 4 }, "a refused save changes nothing");
    // Back to one right answer and one mark.
    assert.equal((await save(quiz.id, { questions: [q({ correctIndexes: null }), q()] })).ok, true);
    assert.deepEqual((await w.questions(quiz.id))[0], { correct_index: 0, correct_indexes: null, marks: 1 });
  });
});

test("practice: without a cap or a clock, not on an RTT subject, and changed only by approving once there is a version", { skip }, async () => {
  await withWorld(async (w) => {
    const school = await w.quiz({ subject_id: w.subject, max_attempts: 2 });
    assert.equal((await save(school.id, { practice: true })).error, "practice_limited");
    assert.equal((await save(school.id, { practice: true, maxAttempts: null })).ok, true);
    assert.equal((await w.row(school.id)).practice, true);
    assert.equal((await save(school.id, { maxAttempts: 3 })).error, "practice_limited");
    assert.equal((await save(school.id, { timeLimitSeconds: 600 })).error, "practice_limited");
    assert.equal((await exported(school.id)).practice, true);

    const rtt = await w.quiz({ rtt_subject_id: w.rttSubject });
    assert.equal((await save(rtt.id, { practice: true })).error, "practice_rtt");
    assert.equal((await save(school.id, { rttSubjectId: w.rttSubject })).error, "practice_rtt", "nor moved to one");

    assert.equal((await approve(w.admin, school.id)).kind, "approved");
    assert.equal((await save(school.id, { practice: false })).error, "practice_approved");
    assert.equal((await save(school.id, { practice: true, title: "Still practice" })).ok, true);
    assert.equal((await approve(w.admin, school.id, false)).kind, "approved");
    assert.deepEqual([(await w.row(school.id)).practice, (await w.row(school.id)).title], [false, "Still practice"]);
  });
});

test("a save of practice that meets an approval waits for it and is then refused", { skip }, async () => {
  await withWorld(async (w) => {
    const school = await w.quiz({ subject_id: w.subject });
    const holder = await connect();
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT 1 FROM quizzes WHERE id = $1 FOR NO KEY UPDATE", [school.id]);
      const saving = save(school.id, { practice: true });
      let waiting = 0;
      for (let i = 0; i < 200 && !waiting; i++) {
        await new Promise((r) => setTimeout(r, 20));
        // Inside the holder's transaction the activity view is a snapshot until cleared.
        await holder.query("SELECT pg_stat_clear_snapshot()");
        waiting = (await holder.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE '%quizzes%'")).rows[0].n;
      }
      assert.equal(waiting, 1);
      await holder.query(
        "INSERT INTO quiz_versions (quiz_id, version_no, questions, pass_threshold, practice, content_sha256, approved_by_user_id) VALUES ($1, 1, '[{}]', 60, false, $2, $3)",
        [school.id, "a".repeat(64), w.admin],
      );
      await holder.query("COMMIT");
      assert.equal((await saving).error, "practice_approved");
      assert.equal((await w.row(school.id)).practice, false);
    } finally {
      await holder.end();
    }
  });
});

test("a programme quiz is not switched on before it is approved, nor moved to an RTT subject by the editor", { skip }, async () => {
  await withWorld(async (w) => {
    const quiz = await w.quiz({ programme_id: ASCEND });
    const off = await save(quiz.id, { active: true });
    assert.deepEqual([off.ok, off.error], [false, "not_approved"]);
    assert.match(off.message!, /[Aa]pprove/);
    assert.equal((await save(quiz.id, { rttSubjectId: w.rttSubject })).error, "programme_quiz");
    assert.equal((await approve(w.admin, quiz.id)).kind, "approved");
    assert.equal((await save(quiz.id, { active: true })).ok, true);
    assert.equal((await w.row(quiz.id)).active, true);
  });
});

test("the data table: exactly one of three scopes, a tracked programme only, fixed once approved", { skip }, async () => {
  await withWorld(async (w) => {
    const { createRowAction, updateRowAction } = await import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/actions.ts");
    type State = { error?: string; fieldErrors?: Record<string, string> };
    const said = (s: State) => `${s.error ?? ""} ${Object.values(s.fieldErrors ?? {}).join(" ")}`.trim();
    const make = async (slug: string, values: Record<string, string>) => said((await createRowAction(undefined, form({ entitySlug: "quizzes", title: "Grid quiz", slug: `${w.t}-${slug}`, passThreshold: "60", ...values }))) as State);
    const change = async (rowId: string, values: Record<string, string>) => said((await updateRowAction(undefined, form({ entitySlug: "quizzes", rowId, ...values }))) as State);

    assert.equal(await make("ok", { programmeId: ASCEND }), "");
    assert.ok(await make("two", { programmeId: ASCEND, subjectId: w.subject }));
    assert.ok(await make("none", {}));
    assert.match(await make("rtt", { programmeId: RTT }), /RTT|track/i);
    assert.ok(await make("live", { programmeId: ASCEND, active: "true" }), "no questions, so not live");

    const quiz = await w.quiz({ programme_id: ASCEND });
    const other = await w.f.row("programmes", { code: w.t.slice(-20), name: `Programme ${w.t}`, workflow: "tracking" });
    const fields = (programmeId: string, more: Record<string, string> = {}) => ({ title: "Grid quiz", slug: quiz.slug, passThreshold: "60", programmeId, ...more });
    assert.match(await change(quiz.id, fields(ASCEND, { active: "true" })), /[Aa]pprove/, "switched on only after an approval");
    assert.equal(await change(quiz.id, fields(other)), "", "not approved yet: may still be moved");
    assert.equal((await approve(w.admin, quiz.id)).kind, "approved");
    assert.match(await change(quiz.id, fields(ASCEND)), /programme/i);
    assert.equal((await w.row(quiz.id)).programme_id, other);
    assert.equal(await change(quiz.id, fields(other, { active: "true" })), "");
  });
});

test("a quiz is made for a tracked programme, and listed as a programme quiz", { skip }, async () => {
  await withWorld(async (w) => {
    const { createQuiz } = await import("../../apps/web/src/app/(authenticated)/admin/quizzes/create-quiz.ts");
    const fields = (slug: string, programmeId: string, rttSubjectId = "") => ({ title: "Made here", slug: `${w.t}-${slug}`, passThreshold: "60", programmeId, rttSubjectId });
    const made = await createQuiz(appDb(), fields("made", ASCEND));
    assert.ok(made.ok, JSON.stringify(made));
    assert.deepEqual(await w.row(made.id), { title: "Made here", programme_id: ASCEND, subject_id: null, rtt_subject_id: null, practice: false, active: false, max_attempts: null, time_limit_seconds: null });
    for (const [slug, programme, subject] of [["rtt", RTT, ""], ["both", ASCEND, w.rttSubject], ["junk", "nope", ""]] as const) {
      const r = await createQuiz(appDb(), fields(slug, programme, subject));
      assert.ok(!r.ok && r.error.length > 0, slug);
    }

    const { NewQuizForm } = await import("../../apps/web/src/app/(authenticated)/admin/quizzes/new-quiz-form.tsx");
    const html = renderSync(h(NewQuizForm as never, { startOpen: true, subjects: [], programmes: [{ id: ASCEND, label: "Invented programme" }] } as never));
    assert.match(html, /<select[^>]*name="programmeId"/);
    assert.match(html, /Invented programme/);
    assert.match(html, /<button type="submit"[^>]*disabled/, "nothing chosen yet");

    const { default: Index } = await import(`${APP}/quizzes/page.tsx`);
    const list = decodeEntities(renderSync(withAppRouter(await Index())));
    const listed = list.split("<tr").find((r) => r.includes(`>${w.t}-made<`));
    assert.ok(listed && />Programme</.test(listed), "the Scope column says Programme");
  });
});

test("Switch on and Switch off on the quiz's page, offered only when the quiz may be on", { skip }, async () => {
  await withWorld(async (w) => {
    const { switchQuizAction } = await import(`${APP}/quizzes/[id]/actions.ts`);
    const { default: Editor } = await import(`${APP}/quizzes/[id]/page.tsx`);
    const shown = async (id: string) => {
      const html = decodeEntities(renderSync(withAppRouter(await Editor({ params: Promise.resolve({ id }) }))));
      return [html.includes(">Switch on<"), html.includes(">Switch off<")];
    };
    const { id } = await w.quiz({ programme_id: ASCEND });
    const press = async (active: string) => outcome(() => switchQuizAction(form({ quizId: id, active })));
    assert.deepEqual(await shown(id), [false, false], "not approved: no button");
    await press("yes");
    assert.equal((await w.row(id)).active, false, "and pressing it anyway changes nothing");

    assert.equal((await approve(w.admin, id)).kind, "approved");
    assert.deepEqual(await shown(id), [true, false]);
    await press("yes");
    assert.equal((await w.row(id)).active, true);
    assert.deepEqual(await shown(id), [false, true]);
    await press("no");
    assert.equal((await w.row(id)).active, false);

    signIn({ id: w.admin, role: "teacher" });
    await press("yes");
    assert.equal((await w.row(id)).active, false, "nobody but an administrator");
  });
});
