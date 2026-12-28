// Paper completion and the one set of numbers (cycle 1, P7a and P7b): the real
// functions, actions, pages and export against Postgres. Everything is invented;
// every expected number is counted by hand in the test.

import { stubSupabaseServer, resetRequest, render, withAppRouter, decodeEntities, elements, attr } from "./_ui.js";
import { signIn, outcome, closeAppDb, form, type TestUser } from "./_server-actions.js";
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { needsDatabase, withClient } from "./_harness.js";
import { appDb } from "./_review-world.js";
import { daysFromNow, definition, workbookWorld, type Person, type Workbook } from "./_workbook-world.js";

stubSupabaseServer();
const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});
beforeEach(() => {
  resetRequest();
  signIn(null);
});

const APP = "../../apps/web/src/app";
const BASE = `${APP}/(authenticated)/admin/programmes/workbook`;
const release = () => import("../../apps/web/src/lib/workbook/release.ts");
const metrics = () => import("../../apps/web/src/lib/workbook/metrics.ts");
const state = () => import("../../apps/web/src/lib/workbook/state.ts");
const review = () => import("../../apps/web/src/lib/workbook/review.ts");
const draft = () => import("../../apps/web/src/lib/workbook/draft.ts");

type World = Awaited<ReturnType<typeof workbookWorld>>;
const inWorld = (label: string, body: (x: World, c: Client, db: Awaited<ReturnType<typeof appDb>>) => Promise<void>) =>
  withClient(async (c) => {
    const x = await workbookWorld(c, label);
    x.f.defer(`DELETE FROM audit_log WHERE user_id = $1`, [x.admin]);
    try {
      await body(x, c, await appDb());
    } finally {
      await x.finish();
    }
  });

const admin = (x: World) => ({ id: x.admin, role: "programme_admin" as const });
const progress = async (c: Client, p: Person, w: Workbook) =>
  (await c.query(`SELECT exempt_at, exempt_by_user_id, exempt_reason, done_at, started_at FROM workbook_progress WHERE enrolment_id = $1 AND activity_id = $2`, [p.enrolment, w.activity])).rows[0] as
    | { exempt_at: Date | null; exempt_by_user_id: string | null; exempt_reason: string | null; done_at: Date | null; started_at: Date | null }
    | undefined;
const audits = async (c: Client, userId: string, action: string) =>
  (await c.query(`SELECT metadata FROM audit_log WHERE user_id = $1 AND action = $2 ORDER BY created_at, id`, [userId, action])).rows.map((r) => r.metadata as Record<string, unknown>);
const activityOf = async (userId: string, w: Workbook, db: Awaited<ReturnType<typeof appDb>>) => (await (await state()).activityState(db, userId, w.activity))!;
const homeOf = async (userId: string, w: Workbook, db: Awaited<ReturnType<typeof appDb>>) =>
  (await (await state()).workbookHome(db, userId)).enrolments.flatMap((e) => e.modules.flatMap((m) => m.activities)).find((a) => a.activityId === w.activity)!;

/** Figures of this world's module only: the database may hold other content. */
const countsOf = async (db: Awaited<ReturnType<typeof appDb>>, x: World, cohortId: string) => {
  const { progressCounts, progressFilter } = await metrics();
  return progressCounts(db, progressFilter({ cohort: cohortId, module: x.module }).filter);
};
const ZERO = { planned: 0, released: 0, assigned: 0, doneDigital: 0, donePaper: 0, exempt: 0, outstanding: 0, reviewed: 0, acknowledged: 0, reviewable: 0 };

/** Only a tick and a private note: finished by "Mark as done", and nothing for a reviewer to read. */
const TICK_ONLY = {
  schema: 1,
  title: { en: "Invented tick" },
  purpose: { en: "Invented purpose." },
  parts: [{ id: "start", title: { en: "Start" }, blocks: [{ id: "seen", type: "acknowledge", label: { en: "I have thought about it" }, required: true }, { id: "own-note", type: "note", label: { en: "For yourself" } }] }],
};

// ── paper completion ────────────────────────────────────────────────────────

test("paper: several tasks at once are kept with who and when, show as done and never as exempt, and a repeat changes nothing", { skip }, () =>
  inWorld("wbc-paper", async (x, c, db) => {
    const { confirmPaper } = await release();
    const [a, b] = [await x.workbook("submit"), await x.workbook("confirm")];
    const me = await x.person("me");
    const done = await confirmPaper(db, admin(x), { enrolmentId: me.enrolment, activityIds: [a.activity, b.activity, a.activity] });
    assert.deepEqual(done, { ok: true, changed: 2 });
    for (const w of [a, b]) {
      const row = (await progress(c, me, w))!;
      assert.ok(row.exempt_at, "when");
      assert.equal(row.exempt_by_user_id, x.admin, "who");
      assert.equal(row.done_at, null, "nothing is put into the digital fields");
      assert.equal(row.started_at, null);
      const own = await homeOf(me.user, w, db);
      assert.deepEqual([own.state, own.done, own.exemptReason], ["done", true, null]);
      assert.ok(own.paperOn instanceof Date);
      const page = await activityOf(me.user, w, db);
      assert.deepEqual([page.state, page.done, page.exemptReason], ["done", true, null]);
      assert.ok(page.paperOn);
    }
    // The phone takes the same words, and its strict contract has no new field.
    const { learningOf } = await import("../../apps/web/src/app/api/app/v1/shown.ts");
    const { bootstrapResponse } = await import("../../packages/shared/src/api-contracts/app/bootstrap.ts");
    const phone = bootstrapResponse.shape.enrolments.parse((await learningOf(db, me.user)).enrolments);
    const onPhone = phone.flatMap((e) => e.workbook!.modules.flatMap((m) => m.activities)).find((p) => p.id === a.activity)!;
    assert.deepEqual([onPhone.state, onPhone.done, onPhone.exemptReason], ["done", true, null]);
    // My record lists it, with the day it was confirmed.
    const { finishedActivities } = await state();
    assert.equal((await finishedActivities(db, me.user)).length, 2);

    const rows = await (await metrics()).progressRows(db, (await metrics()).progressFilter({ cohort: a.cohort, module: x.module }).filter);
    assert.deepEqual(rows.map((r) => [r.state, Boolean(r.paperOn), r.exemptReason]), [["completed", true, null], ["completed", true, null]]);

    const log = await audits(c, x.admin, "workbook.paper_confirmed");
    assert.equal(log.length, 2);
    for (const m of log) assert.deepEqual(Object.keys(m).sort(), ["activityId", "enrolmentId", "releaseId"]);
    assert.deepEqual(await confirmPaper(db, admin(x), { enrolmentId: me.enrolment, activityIds: [a.activity, b.activity] }), { ok: true, changed: 0 });
    assert.equal((await audits(c, x.admin, "workbook.paper_confirmed")).length, 2);
  }));

test("paper: refused for a task not open, exempted or done, for own work, a withdrawn enrolment and others than administrators; one refusal writes nothing", { skip }, () =>
  inWorld("wbc-refuse", async (x, c, db) => {
    const { confirmPaper, exempt } = await release();
    const fine = await x.workbook("submit");
    const later = await x.workbook("submit", { opensAt: daysFromNow(3) });
    const excused = await x.workbook("submit");
    const ticked = await x.workbook("confirm");
    const me = await x.person("me");
    assert.equal((await exempt(db, admin(x), { enrolmentId: me.enrolment, activityId: excused.activity, reason: "Invented illness" })).ok, true);
    await x.start(me, ticked, { done_at: daysFromNow(0) });
    const ask = (activityIds: string[], actor: { id: string; role: string } = admin(x)) => confirmPaper(db, actor, { enrolmentId: me.enrolment, activityIds });
    assert.deepEqual(await ask([fine.activity, later.activity]), { ok: false, error: "not_open", activityId: later.activity });
    assert.deepEqual(await ask([fine.activity, excused.activity]), { ok: false, error: "exempted", activityId: excused.activity });
    assert.deepEqual(await ask([fine.activity, ticked.activity]), { ok: false, error: "already_done", activityId: ticked.activity });
    assert.deepEqual(await ask([fine.activity, randomUUID()]).then((r) => (r.ok ? r : r.error)), "not_found");
    assert.deepEqual(await ask([]), { ok: false, error: "invalid" });
    assert.deepEqual(await ask([fine.activity], { id: me.user, role: "member" }), { ok: false, error: "forbidden" });
    assert.deepEqual(await ask([fine.activity], { id: me.user, role: "super_admin" }).then((r) => (r.ok ? r : r.error)), "own");
    await x.setStatus(me, "withdrawn");
    assert.deepEqual(await ask([fine.activity]).then((r) => (r.ok ? r : r.error)), "enrolment_closed");
    assert.equal(await progress(c, me, fine), undefined, "nothing was written");
    assert.equal((await progress(c, me, excused))!.exempt_reason, "Invented illness", "the exemption is kept");
    assert.equal((await audits(c, x.admin, "workbook.paper_confirmed")).length, 0);
  }));

test("paper: a completed enrolment and a stopped release still take a confirmation, and both count", { skip }, () =>
  inWorld("wbc-closed", async (x, c, db) => {
    const { confirmPaper } = await release();
    const w = await x.workbook("submit", { opensAt: daysFromNow(-5) });
    const me = await x.person("me");
    await x.setStatus(me, "completed");
    await x.stop(w);
    assert.deepEqual(await confirmPaper(db, admin(x), { enrolmentId: me.enrolment, activityIds: [w.activity] }), { ok: true, changed: 1 });
    const s = await countsOf(db, x, w.cohort);
    assert.deepEqual([s.total.assigned, s.total.donePaper, s.total.outstanding], [1, 1, 0]);
  }));

test("the reserved mark: the reason of an exemption may not carry it, however it is written, and no data table writes these rows", { skip }, () =>
  inWorld("wbc-mark", async (x, c, db) => {
    const { exempt } = await release();
    const { PAPER_MARK } = await import("../../apps/web/src/lib/workbook/paper.ts");
    const w = await x.workbook("submit");
    const me = await x.person("me");
    for (const reason of [PAPER_MARK, PAPER_MARK.toUpperCase(), ` ${PAPER_MARK.split("").join(" ")} `, `seen ${PAPER_MARK} today`, PAPER_MARK.replace(/-/g, " - ")]) {
      assert.deepEqual(await exempt(db, admin(x), { enrolmentId: me.enrolment, activityId: w.activity, reason }), { ok: false, error: "invalid" }, reason);
    }
    assert.equal(await progress(c, me, w), undefined);
    // Words of the plan stay a reason like any other, and an exemption.
    assert.equal((await exempt(db, admin(x), { enrolmentId: me.enrolment, activityId: w.activity, reason: "done on paper" })).ok, true);
    assert.equal((await homeOf(me.user, w, db)).state, "exempt");

    const { ADMIN_ENTITIES } = await import("../../apps/web/src/admin/registry.ts");
    const { getTableName } = await import("drizzle-orm");
    const tables = Object.values(ADMIN_ENTITIES).map((e) => getTableName((e as unknown as { table: Parameters<typeof getTableName>[0] }).table));
    assert.ok(tables.length > 20);
    assert.ok(!tables.includes("workbook_progress"));
  }));

test("paper and exemption never overwrite each other", { skip }, () =>
  inWorld("wbc-both", async (x, c, db) => {
    const { confirmPaper, exempt, removeExemption } = await release();
    const w = await x.workbook("submit");
    const me = await x.person("me");
    await confirmPaper(db, admin(x), { enrolmentId: me.enrolment, activityIds: [w.activity] });
    const before = await progress(c, me, w);
    assert.deepEqual(await exempt(db, admin(x), { enrolmentId: me.enrolment, activityId: w.activity, reason: "Invented" }), { ok: false, error: "already_done" });
    assert.deepEqual(await removeExemption(db, admin(x), { enrolmentId: me.enrolment, activityId: w.activity }), { ok: true, changed: false });
    assert.deepEqual(await progress(c, me, w), before);
  }));

test("paper: two administrators at the same moment make one record; an exemption at the same moment does not mix with it", { skip }, () =>
  inWorld("wbc-race", async (x, c, db) => {
    const { confirmPaper, exempt } = await release();
    const [a, b] = [await x.workbook("submit"), await x.workbook("confirm")];
    const me = await x.person("me");
    const ask = () => confirmPaper(db, admin(x), { enrolmentId: me.enrolment, activityIds: [a.activity, b.activity] });
    const both = await Promise.all([ask(), ask()]);
    assert.deepEqual(both.map((r) => (r.ok ? r.changed : r.error)).sort(), [0, 2]);
    assert.equal((await audits(c, x.admin, "workbook.paper_confirmed")).length, 2);

    const other = await x.person("other");
    const [p, e] = await Promise.all([
      confirmPaper(db, admin(x), { enrolmentId: other.enrolment, activityIds: [a.activity] }),
      exempt(db, admin(x), { enrolmentId: other.enrolment, activityId: a.activity, reason: "Invented" }),
    ]);
    assert.equal([p, e].filter((r) => r.ok).length, 1, JSON.stringify([p, e]));
    assert.equal((await progress(c, other, a))!.exempt_reason === "Invented", e.ok);
  }));

test("paper: taking it back needs a reason, is audited with it and puts the task back; a repeat changes nothing", { skip }, () =>
  inWorld("wbc-back", async (x, c, db) => {
    const { confirmPaper, removePaper, exempt } = await release();
    const w = await x.workbook("submit");
    const me = await x.person("me");
    const at = { enrolmentId: me.enrolment, activityId: w.activity };
    assert.deepEqual(await removePaper(db, admin(x), { ...at, reason: "Invented" }), { ok: true, changed: false });
    await confirmPaper(db, admin(x), { enrolmentId: me.enrolment, activityIds: [w.activity] });
    for (const reason of ["", "   "]) assert.deepEqual(await removePaper(db, admin(x), { ...at, reason }), { ok: false, error: "reason_required" });
    assert.deepEqual(await removePaper(db, { id: me.user, role: "member" }, { ...at, reason: "Invented" }), { ok: false, error: "forbidden" });
    const { rows: [who] } = await c.query("SELECT p.full_name AS name FROM programme_enrolments e JOIN ascend_participants p ON p.id = e.ascend_participant_id WHERE e.id = $1", [me.enrolment]);
    for (const reason of [`It was not ${who.name.toUpperCase()}`, "Ask someone@example.test", "Call 90000 00000"])
      assert.deepEqual(await removePaper(db, admin(x), { ...at, reason }), { ok: false, error: "reason_personal" }, "the audit list keeps it for ever");
    assert.deepEqual(await removePaper(db, admin(x), { ...at, reason: "Invented wrong name" }), { ok: true, changed: true });
    const row = (await progress(c, me, w))!;
    assert.deepEqual([row.exempt_at, row.exempt_by_user_id, row.exempt_reason], [null, null, null]);
    assert.equal((await homeOf(me.user, w, db)).state, "not_started");
    const log = await audits(c, x.admin, "workbook.paper_removed");
    assert.deepEqual(log.map((m) => m.reason), ["Invented wrong name"]);
    assert.deepEqual(await removePaper(db, admin(x), { ...at, reason: "Invented" }), { ok: true, changed: false });
    // A real exemption is not a paper completion: taking paper back leaves it.
    await exempt(db, admin(x), { ...at, reason: "Invented illness" });
    assert.deepEqual(await removePaper(db, admin(x), { ...at, reason: "Invented" }), { ok: true, changed: false });
    assert.equal((await progress(c, me, w))!.exempt_reason, "Invented illness");
  }));

test("paper then digital: she may still tick or hand in, it counts once as digital, and the paper record stays", { skip }, () =>
  inWorld("wbc-digital", async (x, c, db) => {
    const { confirmPaper } = await release();
    const { finishConfirm, saveAnswers } = await draft();
    const { submitWorkbookAttempt } = await import("../../apps/web/src/lib/workbook/submit.ts");
    const tickActivity = await x.activity("confirm");
    const tickVersion = await x.version(tickActivity, { definition: TICK_ONLY });
    const tick: Workbook = { activity: tickActivity, version: tickVersion, cohort: x.cohort, policy: "confirm", ...(await x.release(tickActivity, tickVersion, "confirm")) };
    const hand = await x.workbook("submit");
    const me = await x.person("me");
    await x.consent(me);
    await confirmPaper(db, admin(x), { enrolmentId: me.enrolment, activityIds: [tick.activity, hand.activity] });

    const { myTasks } = await import("../../apps/web/src/lib/programmes/assignments.ts");
    const tasks = (await myTasks(db, me.user)).flatMap((e) => e.tasks);
    assert.equal(tasks.find((t) => t.assignmentId === hand.assignment)!.canStart, true, "paper closes nothing");

    const finished = await finishConfirm(db, me.user, tick.activity, { versionId: tick.version });
    assert.equal(finished.ok, false, "her own tick comes first");
    const before = await progress(c, me, tick);
    const passed = await saveAnswers(db, me.user, { activityId: tick.activity, versionId: tick.version, baseRevision: 0, answers: {}, base: {}, parts: ["seen", "start"] });
    assert.equal(passed.ok, true, JSON.stringify(passed));
    assert.equal((await activityOf(me.user, tick, db)).canFinish, true, "done on paper, and she may still tick it here");
    assert.equal((await finishConfirm(db, me.user, tick.activity, { versionId: tick.version })).ok, true);
    const after = (await progress(c, me, tick))!;
    assert.ok(after.done_at);
    assert.deepEqual([after.exempt_at, after.exempt_reason], [before!.exempt_at, before!.exempt_reason], "the paper record stays");

    const saved = await saveAnswers(db, me.user, { activityId: hand.activity, versionId: hand.version, baseRevision: 0, answers: { pick: ["yes"], why: "Invented" }, base: {} });
    assert.equal(saved.ok, true, JSON.stringify(saved));
    assert.equal((await activityOf(me.user, hand, db)).state, "done", "a draft takes nothing away");
    const sent = await submitWorkbookAttempt(db, { id: me.user, role: "member" }, { activityId: hand.activity, versionId: hand.version, attempt: 1, baseRevision: (saved as { revision: number }).revision, submitKey: randomUUID() });
    assert.equal(sent.ok, true, JSON.stringify(sent));
    assert.deepEqual([(await homeOf(me.user, tick, db)).state, (await homeOf(me.user, hand, db)).state], ["done", "submitted"]);
    assert.deepEqual([(await homeOf(me.user, tick, db)).paperOn, (await homeOf(me.user, hand, db)).paperOn], [null, null]);
    const s = await countsOf(db, x, hand.cohort);
    assert.deepEqual([s.total.assigned, s.total.doneDigital, s.total.donePaper, s.total.outstanding], [2, 2, 0, 0]);
  }));

test("paper: a trainer can acknowledge it; it counts as acknowledged, and not once it is taken back", { skip }, () =>
  inWorld("wbc-ack", async (x, c, db) => {
    const { confirmPaper, removePaper } = await release();
    const { cohortProgress, reviewWork, recordReview } = await review();
    const cohort = await x.newCohort("ack");
    const w = await x.workbook("submit", { cohort });
    const me = await x.person("me", { cohortId: cohort });
    await x.consent(me);
    const trainer = await x.f.user("member", "wbctrainer");
    await x.f.row("programme_staff", { programme_id: (await import("./_workbook-world.js")).ASCEND, cohort_id: cohort, user_id: trainer, staff_role: "trainer", reviews_submissions: true });
    x.f.defer(`DELETE FROM notifications WHERE user_id = $1`, [me.user]);
    const word = async () => (await cohortProgress(db, trainer, cohort))!.people.find((p) => p.enrolmentId === me.enrolment)!.words[w.activity];

    await confirmPaper(db, admin(x), { enrolmentId: me.enrolment, activityIds: [w.activity] });
    assert.equal(await word(), "paper");
    const work = (await reviewWork(db, { id: trainer }, me.enrolment, w.activity))!;
    assert.deepEqual([work.action, work.word], ["acknowledge", "paper"]);
    assert.ok(work.paperOn);
    assert.deepEqual(await recordReview(db, { id: trainer }, { enrolmentId: me.enrolment, activityId: w.activity, submissionId: null }), { ok: true });
    assert.equal(await word(), "acknowledged");
    let s = await countsOf(db, x, cohort);
    assert.deepEqual([s.total.acknowledged, s.total.reviewed, s.total.donePaper], [1, 0, 1]);

    await removePaper(db, admin(x), { enrolmentId: me.enrolment, activityId: w.activity, reason: "Invented mistake" });
    assert.equal(await word(), "notSubmitted");
    s = await countsOf(db, x, cohort);
    assert.deepEqual([s.total.acknowledged, s.total.donePaper, s.total.outstanding], [0, 0, 1]);
  }));

// ── one set of numbers ──────────────────────────────────────────────────────

test("counted by hand: 10 digital and 3 on paper are 13 completions and no exemption", { skip }, () =>
  inWorld("wbc-13", async (x, c, db) => {
    const { confirmPaper } = await release();
    const cohort = await x.newCohort("thirteen");
    const works: Workbook[] = [];
    for (let i = 0; i < 13; i++) works.push(await x.workbook("confirm", { cohort }));
    const me = await x.person("me", { cohortId: cohort });
    for (const w of works.slice(0, 10)) await x.start(me, w, { done_at: daysFromNow(0) });
    assert.deepEqual(await confirmPaper(db, admin(x), { enrolmentId: me.enrolment, activityIds: works.slice(10).map((w) => w.activity) }), { ok: true, changed: 3 });
    const s = await countsOf(db, x, cohort);
    // Each is the world's activity with questions, so all thirteen could be reviewed.
    assert.deepEqual(s.total, { ...ZERO, planned: 13, released: 13, assigned: 13, doneDigital: 10, donePaper: 3, reviewable: 13 });
    assert.deepEqual(s.people.map((p) => [p.enrolmentId, p.figures]), [[me.enrolment, s.total]]);
  }));

/**
 * Thirteen planned tasks and two films; a cohort of five with three tasks and one film released, a fourth task
 * that opens later, one person exempt from one task, nine completions. Two of the three can be reviewed.
 */
async function handCohort(x: World, c: Client, db: Awaited<ReturnType<typeof appDb>>) {
  const { exempt } = await release();
  const cohort = await x.newCohort("five");
  const sent = await x.workbook("submit", { cohort });
  const other = await x.workbook("submit", { cohort });
  // Only a tick and a note: there is nothing to review.
  const tickId = await x.activity("confirm");
  const tickVersion = await x.version(tickId, { definition: TICK_ONLY });
  const tick: Workbook = { activity: tickId, version: tickVersion, cohort, policy: "confirm", ...(await x.release(tickId, tickVersion, "confirm", { cohort })) };
  const later = await x.workbook("submit", { cohort, opensAt: daysFromNow(5) });
  // Films: optional, one released. They count nowhere.
  const film = await x.activity("confirm", { required: false });
  const filmVersion = await x.version(film);
  const filmWork: Workbook = { activity: film, version: filmVersion, cohort, policy: "confirm", ...(await x.release(film, filmVersion, "confirm", { cohort, required: false })) };
  await x.version(await x.activity("confirm", { required: false }));
  // Planned and not released: nine, to make thirteen. A draft never published and an archived task are not planned.
  for (let i = 0; i < 9; i++) await x.version(await x.activity("submit"));
  await x.version(await x.activity("submit"), { publish: false });
  await x.version(await x.activity("submit", { archived_at: daysFromNow(0) }));

  const people: Person[] = [];
  for (let i = 1; i <= 5; i++) {
    const p = await x.person(`p${i}`, { cohortId: cohort });
    await x.consent(p);
    people.push(p);
  }
  const [p1, p2, p3, p4, p5] = people as [Person, Person, Person, Person, Person];
  const hand = async (p: Person, w: Workbook) => {
    await x.start(p, w);
    await x.submit(p, await x.draft(p, w));
  };
  const ticked = (p: Person, w: Workbook) => x.start(p, w, { done_at: daysFromNow(0) });
  assert.equal((await exempt(db, admin(x), { enrolmentId: p5.enrolment, activityId: other.activity, reason: "Invented" })).ok, true);
  // p1: all three, and the film. p2: all three. p3: two. p4: one. p5: none. Nine.
  for (const p of [p1, p2, p3, p4]) await hand(p, sent);
  for (const p of [p1, p2, p3]) await hand(p, other);
  for (const p of [p1, p2]) await ticked(p, tick);
  await ticked(p1, filmWork);
  return { cohort, people, sent, other, tick, later, filmWork };
}

test("counted by hand: five people, three released, one exempt from one: assigned 14, never 65; per person, cohort, module and in total", { skip }, () =>
  inWorld("wbc-five", async (x, c, db) => {
    const h = await handCohort(x, c, db);
    const s = await countsOf(db, x, h.cohort);
    // Reviewable: the tasks with something to read, of those planned for her: all but the tick, so 12 of 13 each.
    const total = { ...ZERO, planned: 65, released: 15, assigned: 14, exempt: 1, doneDigital: 9, outstanding: 5, reviewable: 60 };
    assert.deepEqual(s.total, total);
    assert.deepEqual(s.cohorts.map((l) => [l.cohortId, l.figures]), [[h.cohort, total]]);
    assert.deepEqual(s.modules.map((l) => [l.moduleId, l.figures]), [[x.module, total]]);
    const one = (assigned: number, doneDigital: number, exempt = 0) => ({ ...ZERO, planned: 13, released: 3, assigned, exempt, doneDigital, outstanding: assigned - doneDigital, reviewable: 12 });
    const mine = new Map(s.people.map((l) => [l.enrolmentId, l.figures]));
    assert.deepEqual(h.people.map((p) => mine.get(p.enrolment)), [one(3, 3), one(3, 3), one(3, 2), one(3, 1), one(2, 0, 1)]);
    // The table by activity says the same.
    const { progressRows, progressFilter, summarise } = await metrics();
    const by = summarise(await progressRows(db, progressFilter({ cohort: h.cohort, module: x.module }).filter));
    assert.equal(by.total.assigned, 14);
    assert.deepEqual(by.total.completed, { n: 9, of: 14 });
    assert.equal(by.activities.find((a) => a.activityId === h.filmWork.activity)!.figures.assigned, 0, "a film is never assigned");
    assert.equal(by.activities.find((a) => a.activityId === h.later.activity)!.figures.assigned, 0, "nor what is not open");
    // Nobody released anything to this cohort: thirteen planned, nothing released, and she is still listed.
    const bare = await x.newCohort("bare");
    const lone = await x.person("lone", { cohortId: bare });
    const none = await countsOf(db, x, bare);
    assert.deepEqual(none.people.map((l) => [l.enrolmentId, l.figures.planned, l.figures.released, l.figures.assigned]), [[lone.enrolment, 13, 0, 0]]);
  }));

test("reviewed and acknowledged are counted as the pages say them: a sent private answer is acknowledged, not reviewed", { skip }, () =>
  inWorld("wbc-seen", async (x, c, db) => {
    const { recordReview, cohortProgress } = await review();
    const cohort = await x.newCohort("seen");
    const open = await x.workbook("submit", { cohort });
    const me = await x.person("me", { cohortId: cohort });
    await x.consent(me);
    const trainer = await x.f.user("member", "wbctrainer2");
    await x.f.row("programme_staff", { programme_id: (await import("./_workbook-world.js")).ASCEND, cohort_id: cohort, user_id: trainer, staff_role: "trainer", reviews_submissions: true });
    x.f.defer(`DELETE FROM notifications WHERE user_id = $1`, [me.user]);
    await x.start(me, open);
    const id = await x.draft(me, open);
    await x.submit(me, id);
    assert.deepEqual(await recordReview(db, { id: trainer }, { enrolmentId: me.enrolment, activityId: open.activity, submissionId: id, comment: "Invented words" }), { ok: true });
    let s = await countsOf(db, x, cohort);
    assert.deepEqual([s.total.reviewed, s.total.acknowledged, s.total.reviewable], [1, 0, 1]);
    assert.equal((await cohortProgress(db, trainer, cohort))!.people[0]!.words[open.activity], "reviewed");
    // The same row without words and with nothing to read: "Acknowledged", as the page says it.
    await c.query(`SET session_replication_role = replica`);
    await c.query(`UPDATE workbook_reviews SET comment = NULL WHERE enrolment_id = $1`, [me.enrolment]);
    await c.query(`UPDATE assignment_submissions SET answers = '{}'::jsonb WHERE id = $1`, [id]);
    await c.query(`UPDATE workbook_activity_versions SET definition = $2 WHERE id = $1`, [open.version, JSON.stringify(TICK_ONLY)]);
    await c.query(`SET session_replication_role = origin`);
    s = await countsOf(db, x, cohort);
    assert.deepEqual([s.total.reviewed, s.total.acknowledged, s.total.reviewable], [0, 1, 0]);
    assert.equal((await cohortProgress(db, trainer, cohort))!.people[0]!.words[open.activity], "acknowledged");
  }));

// ── the pages and the file ──────────────────────────────────────────────────

const view = async (who: TestUser, load: () => Promise<unknown>) => {
  signIn(who);
  const r = await outcome(async () => render(withAppRouter(await (load as () => Promise<React.ReactElement>)())));
  assert.equal(r.kind, "returned", JSON.stringify(r));
  return String((r as { value: unknown }).value);
};
const text = (h: string) => decodeEntities(h.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
const progressPage = (x: World, sp: Record<string, string>) => view({ id: x.admin, role: "programme_admin" }, async () => (await import(`${BASE}/progress/page.tsx`)).default({ searchParams: Promise.resolve(sp) }));
async function act(x: World, name: string, fields: [string, string][]) {
  signIn({ id: x.admin, role: "programme_admin" });
  const fd = form({});
  for (const [k, v] of fields) fd.append(k, v);
  const r = await outcome(async () => (await import(`${BASE}/actions.ts`))[name](fd));
  assert.equal(r.kind, "redirect", JSON.stringify(r));
  return (r as { location: string }).location;
}
async function csv(x: World, query: string) {
  signIn({ id: x.admin, role: "super_admin" });
  const { GET } = await import(`${APP}/api/admin/programmes/workbook/export/route.ts`);
  const res: Response = await GET(new Request(`http://test/api/admin/programmes/workbook/export${query}`));
  assert.equal(res.status, 200);
  const [head, ...rows] = (await res.text()).replace(/^\uFEFF/, "").trim().split(/\r\n/).map((l) => l.split(","));
  return rows.map((r) => Object.fromEntries(head!.map((k, i) => [k, r[i]!])));
}

const COLUMNS = ["planned", "released", "assigned", "doneDigital", "donePaper", "exempt", "outstanding", "reviewed", "acknowledged", "reviewable"] as const;
const FILE = ["planned", "released", "assigned", "done_digital", "done_paper", "exempt", "outstanding", "reviewed", "acknowledged", "reviewable"] as const;
/** The figures of one line of the page's table of counts. */
function lineOf(page: string, level: string, key: string) {
  const row = elements(page, "tr").find((r) => attr(r.open, "data-counts") === `${level}:${key}`);
  assert.ok(row, `${level}:${key}`);
  const cells = elements(row.inner, "td");
  return COLUMNS.map((col) => Number(cells.find((d) => attr(d.open, "data-col") === col)!.text.trim()));
}

test("page and file give the hand-made numbers, line by line; paper is confirmed and taken back on the page only with the tick and a reason", { skip }, () =>
  inWorld("wbc-page", async (x, c, db) => {
    const h = await handCohort(x, c, db);
    const [p1, , p3] = h.people as [Person, Person, Person];
    const sp = { cohort: h.cohort, module: x.module };
    let page = await progressPage(x, { ...sp, person: p3.enrolment });
    assert.match(text(page), /I have seen the finished work on paper/);
    // p3 has one task left, the tick: it is offered; the two she handed in, what is not open and the film are not.
    const offered = [...page.matchAll(/<input[^>]*name="activityId"[^>]*type="checkbox"[^>]*>|<input[^>]*type="checkbox"[^>]*name="activityId"[^>]*>/g)].map((m) => attr(m[0], "value"));
    assert.deepEqual(offered, [h.tick.activity]);

    const fields: [string, string][] = [["cohort", h.cohort], ["module", x.module], ["enrolmentId", p3.enrolment], ["activityId", h.tick.activity]];
    assert.match(await act(x, "confirmPaperAction", fields), /error=not_seen/);
    assert.equal(await progress(c, p3, h.tick), undefined);
    assert.match(await act(x, "confirmPaperAction", [...fields, ["seen", "on"]]), /notice=paperConfirmed#paper$/);
    page = await progressPage(x, { ...sp, person: p3.enrolment });
    assert.match(text(page), /Done on paper, confirmed on/);
    assert.doesNotMatch(page, new RegExp(`value="#done-on-paper"`));

    const want: Record<string, number[]> = {
      [`person:${p1.enrolment}`]: [13, 3, 3, 3, 0, 0, 0, 0, 0, 12],
      [`person:${p3.enrolment}`]: [13, 3, 3, 2, 1, 0, 0, 0, 0, 12],
      [`cohort:${h.cohort}`]: [65, 15, 14, 9, 1, 1, 4, 0, 0, 60],
      [`module:${x.module}`]: [65, 15, 14, 9, 1, 1, 4, 0, 0, 60],
      "total:": [65, 15, 14, 9, 1, 1, 4, 0, 0, 60],
    };
    const file = await csv(x, `?cohort=${h.cohort}&module=${x.module}&table=counts`);
    assert.equal(file.length, 5 + 1 + 1 + 1);
    for (const [key, numbers] of Object.entries(want)) {
      const [level, id] = key.split(":") as [string, string];
      assert.deepEqual(lineOf(page, level, id), numbers, `page ${key}`);
      const line = file.find((l) => l.level === level && (level === "person" ? l.enrolment_ref === id : true))!;
      assert.deepEqual(FILE.map((k) => Number(line[k])), numbers, `file ${key}`);
    }
    // The long list keeps one line each, says paper and never "exempt" for it.
    const rows = await csv(x, `?cohort=${h.cohort}&module=${x.module}`);
    const hers = rows.find((l) => l.enrolment_ref === p3.enrolment && l.paper_confirmed_on !== "")!;
    assert.equal(hers.state, "completed");
    assert.equal(rows.filter((l) => l.state === "exempt").length, 1);

    const back: [string, string][] = [["cohort", h.cohort], ["enrolmentId", p3.enrolment], ["activityId", h.tick.activity]];
    assert.match(await act(x, "removePaperAction", back), /error=reason_required/);
    assert.match(await act(x, "removePaperAction", [...back, ["reason", "Invented mistake"]]), /notice=paperRemoved#paper$/);
    assert.equal((await progress(c, p3, h.tick))!.exempt_at, null);
  }));
