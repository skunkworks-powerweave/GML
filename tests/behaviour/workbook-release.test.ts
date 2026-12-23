// Releasing the ASCEND workbook to a cohort (spec 174; plan E3, E4), against the
// real database: the release and its task, who keeps which version, stop and
// reopen, exemptions, a participant's own move to a newer version, and two
// people at once. All text is invented.

import { stubSupabaseServer } from "./_ui.js";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import type { Client } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { connect, needsDatabase, withClient } from "./_harness.js";
import { closeAppDb } from "./_server-actions.js";
import { answersOf, ASCEND, daysFromNow, definition, workbookWorld, type Person, type Workbook } from "./_workbook-world.js";

stubSupabaseServer();
const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const release = () => import("../../apps/web/src/lib/workbook/release.ts");
const curriculum = () => import("../../apps/web/src/lib/workbook/curriculum.ts");
const draft = () => import("../../apps/web/src/lib/workbook/draft.ts");
const state = () => import("../../apps/web/src/lib/workbook/state.ts");

type World = Awaited<ReturnType<typeof workbookWorld>>;
type Db = Parameters<Awaited<ReturnType<typeof release>>["releaseActivity"]>[0];
type Said = { ok: boolean; error?: string };
const said = (r: Said) => (r.ok ? "ok" : r.error!);
const adminOf = (x: World) => ({ id: x.admin, role: "programme_admin" });
const ist = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(d);

const inWorld = (label: string, body: (x: World, db: Db, c: Client) => Promise<void>) =>
  withClient(async (c) => {
    const x = await workbookWorld(c, label);
    try {
      await body(x, drizzle(c) as unknown as Db, c);
    } finally {
      await x.finish();
    }
  });

const releasesOf = async (c: Client, activity: string) =>
  (
    await c.query(
      `SELECT r.id, r.cohort_id AS cohort, r.version_id AS version, r.position, r.required, r.session_phase AS phase, r.done_policy AS policy,
              r.opens_at AS "opensAt", r.due_on::text AS due, r.stopped_at IS NOT NULL AS stopped, r.assignment_id AS task,
              a.cohort_id AS "taskCohort", a.requires_review AS review, a.required_for_completion AS certificate, a.due_on::text AS "taskDue", a.active, a.title
         FROM workbook_releases r LEFT JOIN assignments a ON a.id = r.assignment_id WHERE r.activity_id = $1 ORDER BY r.created_at, r.id`,
      [activity],
    )
  ).rows;
const oneRelease = async (c: Client, activity: string) => {
  const rows = await releasesOf(c, activity);
  assert.equal(rows.length, 1);
  return rows[0]!;
};
const tasksOfCohort = async (c: Client, cohort: string) => (await c.query(`SELECT count(*)::int AS n FROM assignments WHERE cohort_id = $1`, [cohort])).rows[0].n as number;
const auditOf = async (c: Client, entityId: string) => (await c.query(`SELECT action, metadata FROM audit_log WHERE entity_id = $1 ORDER BY created_at, action`, [entityId])).rows;
const progressOf = async (c: Client, p: Person) =>
  (await c.query(`SELECT revision, version_id AS version, started_at IS NOT NULL AS started, done_at IS NOT NULL AS done, exempt_reason AS reason, exempt_by_user_id AS by FROM workbook_progress WHERE enrolment_id = $1`, [p.enrolment])).rows;
const attemptsOf = async (c: Client, p: Person) =>
  (await c.query(`SELECT attempt, status, revision, answers, activity_version_id AS version FROM assignment_submissions WHERE enrolment_id = $1 ORDER BY attempt`, [p.enrolment])).rows;
const copiesOf = async (c: Client, p: Person) =>
  (await c.query(`SELECT reason, payload, version_id AS version FROM workbook_saved_copies WHERE enrolment_id = $1 ORDER BY created_at`, [p.enrolment])).rows;

/** An activity with a published version, not yet released. */
async function ready(x: World, policy: "confirm" | "submit" | "approve" = "submit", def: unknown = policy === "confirm" ? reading() : undefined) {
  const activity = await x.activity(policy);
  return { activity, version: await x.version(activity, { definition: def }) };
}
/** Reading only: nothing to answer. */
const reading = () => ({
  schema: 1,
  title: { en: "Invented reading" },
  purpose: { en: "Invented purpose." },
  parts: [{ id: "only", title: { en: "Only" }, blocks: [{ id: "intro", type: "text", body: { en: "Invented." } }] }],
});
/** Version 2 of `definition`: "why" is gone, "more" is new, and "pick" has a new id with other options. */
const v2 = () => {
  const d = definition([], "Invented activity two");
  d.parts[1]!.blocks = [
    { id: "pick", type: "choice", label: { en: "Pick one" }, multiple: false, required: true, options: [{ id: "yes", label: { en: "Yes" } }, { id: "no", label: { en: "No" } }] },
    { id: "why-now", type: "longText", label: { en: "Say why now" }, required: true },
    { id: "own-note-2", type: "note", label: { en: "For yourself, again" } },
  ] as never;
  return d;
};

async function waiting(c: Client, client: Client) {
  const pid = (client as unknown as { processID: number }).processID;
  for (const until = Date.now() + 10_000; ; ) {
    if ((await c.query("SELECT cardinality(pg_blocking_pids($1)) AS n", [pid])).rows[0].n > 0) return;
    assert.ok(Date.now() < until, "it waits for the lock");
    await new Promise((r) => setTimeout(r, 20));
  }
}
/** `hold` takes a lock in an open transaction; `first` and then `second` queue behind it, each on its own connection. */
async function queued<A, B>(c: Client, hold: (blocker: Client) => Promise<unknown>, first: (db: Db) => Promise<A>, second: (db: Db) => Promise<B>) {
  const [blocker, a, b] = [await connect(), await connect(), await connect()];
  try {
    await blocker.query("BEGIN");
    await hold(blocker);
    const one = first(drizzle(a) as unknown as Db);
    one.catch(() => undefined);
    await waiting(c, a);
    const two = second(drizzle(b) as unknown as Db);
    two.catch(() => undefined);
    await waiting(c, b);
    await blocker.query("COMMIT");
    return [await one, await two] as const;
  } finally {
    await Promise.all([blocker.end(), a.end(), b.end()]);
  }
}

test("only programme and super administrators: every release function refuses the rest and writes nothing", { skip }, async () => {
  await inWorld("wbr-roles", async (x, db, c) => {
    const k = await release();
    const w = await x.workbook("submit");
    const spare = await ready(x);
    const her = await x.person("her");
    const snapshot = async () => [await releasesOf(c, w.activity), await releasesOf(c, spare.activity), await progressOf(c, her)];
    const was = await snapshot();
    for (const role of ["teacher", "mentor", "observer", "member", ""]) {
      const actor = { id: x.admin, role };
      const item = { activityId: spare.activity, versionId: spare.version, required: true };
      const calls: Record<string, () => Promise<Said>> = {
        releaseActivity: () => k.releaseActivity(db, actor, { ...item, cohortId: x.cohort }),
        releaseModule: () => k.releaseModule(db, actor, { moduleId: x.module, cohortId: x.cohort, activities: [item] }),
        updateRelease: () => k.updateRelease(db, actor, { releaseId: w.release, position: 9 }),
        useVersion: () => k.useVersion(db, actor, { releaseId: w.release, versionId: w.version, apply: true }),
        stopRelease: () => k.stopRelease(db, actor, { releaseId: w.release }),
        reopenRelease: () => k.reopenRelease(db, actor, { releaseId: w.release }),
        exempt: () => k.exempt(db, actor, { enrolmentId: her.enrolment, activityId: w.activity, reason: "Invented" }),
        removeExemption: () => k.removeExemption(db, actor, { enrolmentId: her.enrolment, activityId: w.activity, reason: "Invented" }),
      };
      for (const [name, call] of Object.entries(calls)) assert.equal(said(await call()), "forbidden", `${role || "no role"}: ${name}`);
    }
    assert.deepEqual(await snapshot(), was);
  });
});

test("release: the task and the release together, never for the certificate; every refusal writes nothing", { skip }, async () => {
  await inWorld("wbr-release", async (x, db, c) => {
    const k = await release();
    const admin = adminOf(x);
    const { activity, version } = await ready(x, "approve");
    const base = { activityId: activity, cohortId: x.cohort, versionId: version, required: true };

    const other = await x.f.row("programmes", { code: `W${x.t.slice(-10)}`, name: `Invented other ${x.t}`, workflow: "tracking" });
    const foreign = await x.f.row("cohorts", { programme_id: other, code: `F${x.t.slice(-10)}`, label: `Foreign ${x.t}` });
    const elsewhere = await ready(x);
    const draftOnly = await x.version(activity, { publish: false });
    const questions = await ready(x, "confirm", definition());
    const noQuestions = await ready(x, "submit", reading());

    const refusals: [string, object, string][] = [
      ["a cohort of another programme", { cohortId: foreign }, "bad_cohort"],
      ["no such cohort", { cohortId: randomUUID() }, "bad_cohort"],
      ["a draft version", { versionId: draftOnly }, "version_unknown"],
      ["another activity's version", { versionId: elsewhere.version }, "version_unknown"],
      ["no such activity", { activityId: randomUUID() }, "not_found"],
      ["not an id", { activityId: "x'; --" }, "invalid"],
      ["required not chosen", { required: undefined }, "invalid"],
      ["a policy that is none", { donePolicy: "later" }, "invalid"],
      ["a phase that is none", { sessionPhase: "during" }, "invalid"],
      ["a position that is none", { position: -1 }, "invalid"],
      ["a date that does not exist", { dueOn: "2027-02-31" }, "invalid"],
      ["an opening that is none", { opensAt: "soon" }, "invalid"],
      ["questions with nothing to hand in to", { activityId: questions.activity, versionId: questions.version }, "has_questions"],
      ["handing in with nothing to hand in", { activityId: noQuestions.activity, versionId: noQuestions.version }, "no_questions"],
      // 20:00 UTC on the 10th is already the 11th in India.
      ["due before it opens, in Indian time", { opensAt: "2027-01-10T20:00:00Z", dueOn: "2027-01-10" }, "due_before_open"],
    ];
    for (const [label, patch, expected] of refusals) assert.equal(said(await k.releaseActivity(db, admin, { ...base, ...patch } as never)), expected, label);
    assert.deepEqual([await releasesOf(c, activity), await tasksOfCohort(c, x.cohort), await tasksOfCohort(c, foreign)], [[], 0, 0]);

    const people = [await x.person("a"), await x.person("b")];
    const gone = await x.person("gone");
    await x.setStatus(gone, "withdrawn");
    const r = await k.releaseActivity(db, admin, { ...base, position: 4, sessionPhase: "after", opensAt: "2027-01-10T20:00:00Z", dueOn: "2027-01-11" });
    assert.ok(r.ok, said(r));
    assert.deepEqual([r.changed, r.people], [true, people.length]);
    const row = await oneRelease(c, activity);
    assert.deepEqual(
      { ...row, id: null, task: typeof row.task, opensAt: row.opensAt.toISOString() },
      {
        id: null, cohort: x.cohort, version, position: 4, required: true, phase: "after", policy: "approve", opensAt: "2027-01-10T20:00:00.000Z", due: "2027-01-11",
        stopped: false, task: "string", taskCohort: x.cohort, review: true, certificate: false, taskDue: "2027-01-11", active: true, title: "Invented activity",
      },
    );
    assert.deepEqual(await auditOf(c, r.releaseId), [
      {
        action: "workbook.released",
        metadata: { activityId: activity, cohortId: x.cohort, versionId: version, versionNo: 1, required: true, donePolicy: "approve", opensAt: "2027-01-10T20:00:00.000Z", dueOn: "2027-01-11", people: 2 },
      },
    ]);

    // Again, the same: one release, one task. Different: refused.
    const again = await k.releaseActivity(db, admin, { ...base, position: 4, sessionPhase: "after", opensAt: "2027-01-10T20:00:00Z", dueOn: "2027-01-11" });
    assert.deepEqual(again.ok && [again.releaseId, again.changed], [r.releaseId, false]);
    for (const patch of [{ required: false }, { dueOn: "2027-01-12" }, {}]) {
      assert.equal(said(await k.releaseActivity(db, admin, { ...base, position: 4, sessionPhase: "after", ...patch })), "already_released", JSON.stringify(patch));
    }
    assert.equal(await tasksOfCohort(c, x.cohort), 1);

    // Activity defaults; no date given or a past one means now; confirm has no task.
    const simple = await ready(x, "confirm");
    const now = await k.releaseActivity(db, admin, { activityId: simple.activity, cohortId: x.cohort, versionId: simple.version, required: false, opensAt: "2020-01-01" });
    assert.ok(now.ok, said(now));
    const opened = await oneRelease(c, simple.activity);
    assert.ok(Date.now() - opened.opensAt.getTime() < 60_000, "a past opening is now: a release is not backdated");
    assert.deepEqual([opened.task, opened.policy, opened.position > 0, opened.required], [null, "confirm", true, false]);
    assert.equal(said(await k.releaseActivity(db, admin, { activityId: simple.activity, cohortId: x.cohort, versionId: simple.version, required: false })), "ok", "the same, once it has opened");

    // Archived content is not released again.
    const kb = await curriculum();
    const retired = await ready(x);
    assert.equal(said(await kb.archiveActivity(db, admin, { activityId: retired.activity, archived: true })), "ok");
    assert.equal(said(await k.releaseActivity(db, admin, { ...base, activityId: retired.activity, versionId: retired.version })), "archived");
    const inRetired = await ready(x);
    assert.equal(said(await kb.archiveModule(db, admin, { moduleId: x.module, archived: true })), "ok");
    assert.equal(said(await k.releaseActivity(db, admin, { ...base, activityId: inRetired.activity, versionId: inRetired.version })), "archived");
    assert.equal(said(await k.releaseModule(db, admin, { moduleId: x.module, cohortId: x.cohort, activities: [{ activityId: inRetired.activity, versionId: inRetired.version, required: true }] })), "archived");
  });
});

test("adding to a cohort already under way needs a reason, and records how many people it reaches", { skip }, async () => {
  await inWorld("wbr-added", async (x, db, c) => {
    const k = await release();
    const admin = adminOf(x);
    await x.person("a");
    const paused = await x.person("p");
    await x.setStatus(paused, "paused");
    const first = await x.workbook("submit");
    await c.query(`UPDATE workbook_releases SET created_at = now() - interval '3 days', opens_at = now() - interval '3 days' WHERE id = $1`, [first.release]);
    const next = await ready(x);
    const input = { activityId: next.activity, cohortId: x.cohort, versionId: next.version, required: true };
    for (const reason of [undefined, "", "   ", "r".repeat(241)]) assert.equal(said(await k.releaseActivity(db, admin, { ...input, reason })), "reason_required", String(reason));
    const r = await k.releaseActivity(db, admin, { ...input, reason: "Invented reason" });
    assert.ok(r.ok, said(r));
    assert.equal(r.people, 2);
    const [log] = await auditOf(c, r.releaseId);
    assert.deepEqual([log.metadata.reason, log.metadata.people, log.metadata.required], ["Invented reason", 2, true]);
    assert.equal(said(await k.releaseActivity(db, admin, { ...input, reason: "Invented reason" })), "ok", "a repeat");
    // And participants see it as added today.
    const { workbookHome } = await state();
    const her = await x.person("late");
    assert.deepEqual((await workbookHome(db, her.user)).enrolments[0]!.added, [{ date: ist(new Date()), count: 1 }]);
  });
});

test("two administrators releasing at the same moment make one release and one task", { skip }, async () => {
  await inWorld("wbr-twice", async (x, db, c) => {
    const k = await release();
    const admin = adminOf(x);
    const { activity, version } = await ready(x);
    const input = { activityId: activity, cohortId: x.cohort, versionId: version, required: true };
    const results = await queued(
      c,
      (q) => q.query(`SELECT 1 FROM workbook_activities WHERE id = $1 FOR UPDATE`, [activity]),
      (on) => k.releaseActivity(on, admin, input),
      (on) => k.releaseActivity(on, admin, input),
    );
    assert.deepEqual(results.map((r) => r.ok && r.changed), [true, false]);
    assert.equal((await releasesOf(c, activity)).length, 1);
    assert.equal(await tasksOfCohort(c, x.cohort), 1);
  });
});

test("releasing a module: all of it or none of it", { skip }, async () => {
  await inWorld("wbr-module", async (x, db, c) => {
    const k = await release();
    const admin = adminOf(x);
    const [a, b] = [await ready(x, "submit"), await ready(x, "confirm")];
    const bad = await ready(x, "submit", reading());
    const item = (r: { activity: string; version: string }) => ({ activityId: r.activity, versionId: r.version, required: true });
    const input = (activities: ReturnType<typeof item>[]) => ({ moduleId: x.module, cohortId: x.cohort, activities, dueOn: ist(new Date(Date.now() + 86_400_000 * 9)) });

    const refused = await k.releaseModule(db, admin, input([item(a), item(b), item(bad)]));
    assert.deepEqual(!refused.ok && [refused.error, refused.activityId], ["no_questions", bad.activity]);
    assert.deepEqual([(await releasesOf(c, a.activity)).length, (await releasesOf(c, b.activity)).length, await tasksOfCohort(c, x.cohort)], [0, 0, 0]);
    assert.equal(said(await k.releaseModule(db, admin, input([]))), "invalid");
    assert.equal(said(await k.releaseModule(db, admin, input([item(a), item(a)]))), "invalid");
    assert.equal(said(await k.releaseModule(db, admin, { ...input([item(a)]), moduleId: randomUUID() })), "not_found");
    const module2 = await x.f.row("workbook_modules", { programme_id: ASCEND, code: `N${x.t.slice(-8)}`, content: { title: { en: "Invented" }, outcomes: [] } });
    assert.equal(said(await k.releaseModule(db, admin, { ...input([item(a)]), moduleId: module2 })), "invalid", "an activity of another module");

    const r = await k.releaseModule(db, admin, input([item(a), item(b)]));
    assert.ok(r.ok, said(r));
    assert.deepEqual(r.releases.map((v) => v.changed), [true, true]);
    assert.equal((await releasesOf(c, a.activity))[0].due, input([]).dueOn);
    assert.equal((await releasesOf(c, b.activity))[0].due, input([]).dueOn);
    assert.equal(await tasksOfCohort(c, x.cohort), 1);
    const again = await k.releaseModule(db, admin, input([item(b), item(a)]));
    assert.deepEqual(again.ok && again.releases.map((v) => v.changed), [false, false]);
  });
});

test("changing a release: order, required with a reason, dates; the opening is fixed once it has opened", { skip }, async () => {
  await inWorld("wbr-update", async (x, db, c) => {
    const k = await release();
    const admin = adminOf(x);
    await x.person("a");
    const w = await x.workbook("submit");
    const opened = (await oneRelease(c, w.activity)).opensAt as Date;
    const update = (patch: object, releaseId = w.release) => k.updateRelease(db, admin, { releaseId, ...patch });

    assert.equal(said(await update({ position: 7, sessionPhase: "in" })), "ok");
    assert.equal(said(await update({ required: false })), "reason_required");
    const r = await update({ required: false, reason: "Invented reason" });
    assert.deepEqual(r.ok && [r.changed, r.people], [true, 1]);
    const log = (await auditOf(c, w.release)).at(-1)!;
    assert.deepEqual([log.action, log.metadata.required, log.metadata.reason, log.metadata.people], ["workbook.release_updated", false, "Invented reason", 1]);
    const same = await update({ required: false, position: 7, opensAt: opened.toISOString() });
    assert.deepEqual(same.ok && same.changed, false, "nothing to change");
    // A form posts the stored time cut to the minute: that is not a new opening.
    const minute = new Date(Math.floor(opened.getTime() / 60_000) * 60_000).toISOString();
    assert.equal(said(await update({ opensAt: minute })), "ok");
    for (const opensAt of [daysFromNow(3), daysFromNow(-9)]) assert.equal(said(await update({ opensAt })), "opened", opensAt);

    // Stopped is not "not yet open": a later opening would hide her work (D-11).
    assert.equal(said(await update({ dueOn: ist(new Date(opened.getTime() - 2 * 86_400_000)) })), "due_before_open");
    const due = ist(new Date(Date.now() + 5 * 86_400_000));
    assert.equal(said(await update({ dueOn: due })), "ok");
    let row = await oneRelease(c, w.activity);
    assert.deepEqual([row.position, row.phase, row.required, row.due, row.taskDue, row.opensAt.getTime()], [7, "in", false, due, due, opened.getTime()]);
    assert.equal(said(await update({ dueOn: null })), "ok");
    row = await oneRelease(c, w.activity);
    assert.deepEqual([row.due, row.taskDue], [null, null]);
    assert.equal(said(await update({ donePolicy: "approve" })), "fixed", "the way of finishing is fixed once open");
    assert.equal(said(await update({}, randomUUID())), "not_found");
    assert.equal(said(await update({ position: 40000 })), "invalid");

    // Before the opening the date moves, with the due date checked against the new one.
    const later = await ready(x);
    const made = await k.releaseActivity(db, admin, { activityId: later.activity, cohortId: x.cohort, versionId: later.version, required: true, opensAt: "2027-02-01", dueOn: "2027-02-05" });
    assert.ok(made.ok, said(made));
    assert.equal(said(await update({ opensAt: "2027-02-06" }, made.releaseId)), "due_before_open");
    assert.equal(said(await update({ opensAt: "2027-02-06", dueOn: "2027-02-06" }, made.releaseId)), "ok");
    assert.equal((await oneRelease(c, later.activity)).opensAt.toISOString(), "2027-02-05T18:30:00.000Z", "midnight in India");
  });
});

test("the way of finishing changes only before the opening, and never to or from 'no task'", { skip }, async () => {
  await inWorld("wbr-policy", async (x, db, c) => {
    const k = await release();
    const admin = adminOf(x);
    const def = definition();
    const { activity, version } = await ready(x, "submit", def);
    const made = await k.releaseActivity(db, admin, { activityId: activity, cohortId: x.cohort, versionId: version, required: true, opensAt: "2027-03-01" });
    assert.ok(made.ok, said(made));
    const was = await oneRelease(c, activity);

    const review = await k.updateRelease(db, admin, { releaseId: made.releaseId, donePolicy: "approve" });
    assert.equal(review.ok && review.changed, true);
    const row = await oneRelease(c, activity);
    assert.deepEqual([row.task, row.policy, row.review], [was.task, "approve", true]);
    assert.equal(said(await k.updateRelease(db, admin, { releaseId: made.releaseId, donePolicy: "confirm" })), "has_questions");

    const plain = await ready(x, "confirm");
    const second = await k.releaseActivity(db, admin, { activityId: plain.activity, cohortId: x.cohort, versionId: plain.version, required: true, opensAt: "2027-03-01" });
    assert.ok(second.ok);
    assert.equal(said(await k.updateRelease(db, admin, { releaseId: second.releaseId, donePolicy: "submit" })), "no_questions");
    const open = await x.version(plain.activity);
    assert.equal(said(await k.useVersion(db, admin, { releaseId: second.releaseId, versionId: open, apply: true })), "has_questions");
  });
});

test("using a newer version: people not started get it, the others keep theirs, and the three are counted", { skip }, async () => {
  await inWorld("wbr-use", async (x, db, c) => {
    const k = await release();
    const admin = adminOf(x);
    const { openActivity } = await draft();
    const { workbookAccess } = await import("../../apps/web/src/lib/workbook/access.ts");
    const w = await x.workbook("submit");
    const [fresh, fresh2, started, submitted, sentBack] = [await x.person("fresh"), await x.person("fresh2"), await x.person("started"), await x.person("submitted"), await x.person("sentback")];
    const gone = await x.person("gone");
    await x.start(gone, w);
    await x.setStatus(gone, "withdrawn");
    await x.start(started, w);
    for (const p of [submitted, sentBack]) {
      await x.start(p, w);
      const attempt = await x.draft(p, w, answersOf("Invented handed in"));
      await x.submit(p, attempt);
      if (p === sentBack) await c.query(`UPDATE assignment_submissions SET status = 'changes_requested', decided_at = now() WHERE id = $1`, [attempt]);
    }
    const next = await x.version(w.activity, { definition: v2() });

    const counts = { notStarted: 2, started: 1, submitted: 2 };
    const look = await k.useVersion(db, admin, { releaseId: w.release, versionId: next, apply: false });
    assert.deepEqual(look, { ok: true, ...counts, changed: false });
    assert.equal((await oneRelease(c, w.activity)).version, w.version, "looking changes nothing");
    assert.equal((await auditOf(c, w.release)).length, 0);

    assert.deepEqual(await k.useVersion(db, admin, { releaseId: w.release, versionId: next, apply: true }), { ok: true, ...counts, changed: true });
    assert.deepEqual(await k.useVersion(db, admin, { releaseId: w.release, versionId: next, apply: true }), { ok: true, ...counts, changed: false }, "repeated");
    assert.equal((await oneRelease(c, w.activity)).version, next);
    const log = await auditOf(c, w.release);
    assert.deepEqual(log.map((r) => r.action), ["workbook.release_version_changed"]);
    assert.deepEqual(log[0].metadata, { activityId: w.activity, cohortId: x.cohort, fromVersionId: w.version, versionId: next, versionNo: 2, ...counts });

    for (const [p, version] of [
      [fresh, next],
      [fresh2, next],
      [started, w.version],
      [submitted, w.version],
      [sentBack, w.version],
    ] as const) {
      assert.equal((await workbookAccess(db, p.user, w.activity))!.version.id, version, p.name);
    }
    assert.equal(said(await openActivity(db, sentBack.user, w.activity, { versionId: w.version })), "ok");
    assert.equal((await attemptsOf(c, sentBack)).at(-1)!.version, w.version, "a new attempt after 'changes requested' stays on her version");

    const unpublished = await x.version(w.activity, { publish: false });
    assert.equal(said(await k.useVersion(db, admin, { releaseId: w.release, versionId: unpublished, apply: true })), "version_unknown");
    const other = await ready(x);
    assert.equal(said(await k.useVersion(db, admin, { releaseId: w.release, versionId: other.version, apply: true })), "version_unknown");
    assert.equal(said(await k.useVersion(db, admin, { releaseId: randomUUID(), versionId: next, apply: true })), "not_found");
    const kb = await curriculum();
    assert.equal(said(await kb.archiveActivity(db, admin, { activityId: w.activity, archived: true })), "ok");
    assert.equal(said(await k.useVersion(db, admin, { releaseId: w.release, versionId: w.version, apply: true })), "archived");
  });
});

test("a first start and a change of version at the same moment: she is on one of them, and counted as that", { skip }, async () => {
  await inWorld("wbr-race", async (x, db, c) => {
    const k = await release();
    const admin = adminOf(x);
    const { openActivity } = await draft();
    for (const order of ["start first", "change first"] as const) {
      const w = await x.workbook("submit");
      const her = await x.person(order.replace(" ", ""));
      const next = await x.version(w.activity, { definition: v2() });
      const open = (on: Db) => openActivity(on, her.user, w.activity, { versionId: w.version });
      const use = (on: Db) => k.useVersion(on, admin, { releaseId: w.release, versionId: next, apply: true });
      // Holding her version stops the start once it has the release (its new progress row refers to the version);
      // holding the release stops both at it.
      const hold = (q: Client) =>
        order === "start first"
          ? q.query(`SELECT 1 FROM workbook_activity_versions WHERE id = $1 FOR UPDATE`, [w.version])
          : q.query(`SELECT 1 FROM workbook_releases WHERE id = $1 FOR UPDATE`, [w.release]);
      const [one, two] = order === "start first" ? await queued(c, hold, open, use) : await queued(c, hold, use, open);
      const [started, used] = (order === "start first" ? [one, two] : [two, one]) as [Said, Said & { started: number; notStarted: number }];
      // The orders differ because a write names the version she was looking at: once the change has won, that is no
      // longer hers, so nothing is written until she has loaded the activity again.
      assert.deepEqual([said(started), said(used)], [order === "start first" ? "ok" : "version_unknown", "ok"], order);
      if (order === "change first") {
        assert.deepEqual(await progressOf(c, her), []);
        assert.equal(said(await openActivity(db, her.user, w.activity, { versionId: next })), "ok");
      }
      const [p] = await progressOf(c, her);
      assert.equal(p.version, order === "start first" ? w.version : next, order);
      if (order === "start first") assert.ok(used.started >= 1, "she is counted as started");
    }
  });
});

test("stop and reopen: the task and the release say the same, nothing is written while stopped, a repeat changes nothing", { skip }, async () => {
  await inWorld("wbr-stop", async (x, db, c) => {
    const k = await release();
    const admin = adminOf(x);
    const { openActivity, saveAnswers } = await draft();
    const w = await x.workbook("submit");
    const her = await x.person("her");
    assert.equal(said(await openActivity(db, her.user, w.activity, { versionId: w.version })), "ok");
    const save = (value: string, baseRevision: number) =>
      saveAnswers(db, her.user, { activityId: w.activity, versionId: w.version, baseRevision, base: baseRevision ? { why: "Invented before" } : {}, answers: { why: value } });
    assert.equal(said(await save("Invented before", 0)), "ok");

    assert.deepEqual(await k.stopRelease(db, admin, { releaseId: w.release }), { ok: true, changed: true });
    assert.deepEqual(await k.stopRelease(db, admin, { releaseId: w.release }), { ok: true, changed: false });
    let row = await oneRelease(c, w.activity);
    assert.deepEqual([row.stopped, row.active], [true, false]);
    assert.equal(said(await save("Invented after", 1)), "closed");
    assert.deepEqual((await attemptsOf(c, her))[0].answers, { why: "Invented before" });

    assert.deepEqual(await k.reopenRelease(db, admin, { releaseId: w.release }), { ok: true, changed: true });
    assert.deepEqual(await k.reopenRelease(db, admin, { releaseId: w.release }), { ok: true, changed: false });
    row = await oneRelease(c, w.activity);
    assert.deepEqual([row.stopped, row.active], [false, true]);
    assert.equal(said(await save("Invented again", 1)), "ok");
    assert.deepEqual((await auditOf(c, w.release)).map((r) => r.action), ["workbook.release_stopped", "workbook.release_reopened"]);

    // While a save is on its way, the stop waits for it.
    const [saved, stopped] = await queued(
      c,
      (q) => q.query(`SELECT pg_advisory_xact_lock(hashtext($1::text || $2::text))`, [w.assignment, her.enrolment]),
      (on) => saveAnswers(on, her.user, { activityId: w.activity, versionId: w.version, baseRevision: 2, base: { why: "Invented again" }, answers: { why: "Invented in time" } }),
      (on) => k.stopRelease(on, admin, { releaseId: w.release }),
    );
    assert.deepEqual([said(saved), said(stopped)], ["ok", "ok"]);
    assert.deepEqual((await attemptsOf(c, her))[0].answers, { why: "Invented in time" });

    // Confirm activities have no task; archived content is not opened again.
    const plain = await ready(x, "confirm");
    const made = await k.releaseActivity(db, admin, { activityId: plain.activity, cohortId: x.cohort, versionId: plain.version, required: true, reason: "Invented" });
    assert.ok(made.ok, said(made));
    assert.equal(said(await k.stopRelease(db, admin, { releaseId: made.releaseId })), "ok");
    const kb = await curriculum();
    assert.equal(said(await kb.archiveActivity(db, admin, { activityId: plain.activity, archived: true })), "ok");
    assert.equal(said(await k.reopenRelease(db, admin, { releaseId: made.releaseId })), "archived");
    assert.equal(said(await k.stopRelease(db, admin, { releaseId: randomUUID() })), "not_found");
  });
});

/** A turn taken by hand on its own connection, as `releaseTurn` takes it for a writer or a change. */
async function turn(on: Client, releaseId: string, how: "shared" | "alone") {
  const { releaseTurn } = await draft();
  await releaseTurn(drizzle(on) as never, releaseId, how);
}

test("a change of a release takes its turn alone and work shares it, each before any row", { skip }, async () => {
  await inWorld("wbr-turn", async (x, _db, c) => {
    const k = await release();
    const admin = adminOf(x);
    const w = await x.workbook("submit");
    const her = await x.person("her");
    await x.start(her, w);
    const next = await x.version(w.activity, { definition: v2() });
    const exemption = { enrolmentId: her.enrolment, activityId: w.activity, reason: "Invented" };
    const [shared, alone] = ["shared", "alone"] as const;
    const calls: [string, "shared" | "alone", (on: Db) => Promise<Said>][] = [
      ["updateRelease", shared, (on) => k.updateRelease(on, admin, { releaseId: w.release, position: 3 })],
      ["useVersion", shared, (on) => k.useVersion(on, admin, { releaseId: w.release, versionId: next, apply: true })],
      ["stopRelease", shared, (on) => k.stopRelease(on, admin, { releaseId: w.release })],
      ["reopenRelease", shared, (on) => k.reopenRelease(on, admin, { releaseId: w.release })],
      ["exempt", alone, (on) => k.exempt(on, admin, exemption)],
      ["removeExemption", alone, (on) => k.removeExemption(on, admin, exemption)],
      ["moveToNewVersion", alone, (on) => k.moveToNewVersion(on, her.user, w.activity, { apply: true, toVersionId: next })],
    ];
    for (const [name, against, call] of calls) {
      const [holder, caller] = [await connect(), await connect()];
      try {
        await holder.query("BEGIN");
        await turn(holder, w.release, against);
        const answer = call(drizzle(caller) as unknown as Db);
        answer.catch(() => undefined);
        await waiting(c, caller).catch(() => assert.fail(`${name} takes the turn`));
        // It holds none of these yet, or NOWAIT would refuse.
        await holder.query(`SELECT 1 FROM assignments WHERE id = $1 FOR UPDATE NOWAIT`, [w.assignment]);
        await holder.query(`SELECT 1 FROM programme_enrolments WHERE id = $1 FOR UPDATE NOWAIT`, [her.enrolment]);
        await holder.query(`SELECT 1 FROM workbook_releases WHERE id = $1 FOR UPDATE NOWAIT`, [w.release]);
        await holder.query("COMMIT");
        assert.equal(said(await answer), "ok", name);
      } finally {
        await Promise.all([holder.end(), caller.end()]);
      }
    }

    // The database's own checks hold the release without a turn: the row lock waits for those. A preview writes
    // nothing, so only that lock can make it wait.
    const [holder, caller] = [await connect(), await connect()];
    try {
      await holder.query("BEGIN");
      await holder.query(`SELECT 1 FROM workbook_releases WHERE id = $1 FOR SHARE`, [w.release]);
      const counted = k.useVersion(drizzle(caller) as unknown as Db, admin, { releaseId: w.release, versionId: w.version, apply: false });
      counted.catch(() => undefined);
      await waiting(c, caller);
      await holder.query("COMMIT");
      assert.equal(said(await counted), "ok");
    } finally {
      await Promise.all([holder.end(), caller.end()]);
    }
  });
});

test("a stop waits for the writers that came before it, not for those who keep coming", { skip }, async () => {
  await inWorld("wbr-starve", async (x, _db, c) => {
    const k = await release();
    const w = await x.workbook("submit");
    const clients = [await connect(), await connect(), await connect(), await connect()] as const;
    const [first, second, later, stopper] = clients;
    /** What a save does first: its turn, then the release, shared. Says whether it finds it stopped. */
    const writes = async (on: Client) => {
      await on.query("BEGIN");
      await turn(on, w.release, "shared");
      return (await on.query(`SELECT stopped_at IS NOT NULL AS stopped FROM workbook_releases WHERE id = $1 FOR SHARE`, [w.release])).rows[0].stopped as boolean;
    };
    try {
      assert.deepEqual([await writes(first), await writes(second)], [false, false]);
      const stopped = k.stopRelease(drizzle(stopper) as unknown as Db, adminOf(x), { releaseId: w.release });
      stopped.catch(() => undefined);
      await waiting(c, stopper);
      const newcomer = writes(later);
      newcomer.catch(() => undefined);
      await waiting(c, later);
      await first.query("COMMIT");
      // And the one who has just finished comes straight back.
      const back = writes(first);
      back.catch(() => undefined);
      await waiting(c, first);
      await second.query("COMMIT");
      assert.equal(said(await stopped), "ok", "nobody who came after it holds it up");
      assert.deepEqual([await newcomer, await back], [true, true]);
      await Promise.all([first.query("COMMIT"), later.query("COMMIT")]);
    } finally {
      await Promise.all(clients.map((on) => on.end()));
    }
  });
});

test("a move to another cohort while an exemption or her own move waits: found again, on the release she is on", { skip }, async () => {
  await inWorld("wbr-cohort", async (x, _db, c) => {
    const k = await release();
    const w = await x.workbook("submit");
    const next = await x.version(w.activity, { definition: v2() });
    const cohort2 = await x.newCohort("moved");
    const second = await x.release(w.activity, next, "submit", { cohort: cohort2 });
    /** Starts `call` behind a change of her old release, moves her meanwhile, and holds the new release too. */
    const movedWhileWaiting = async <T>(her: Person, call: (on: Db) => Promise<T>) => {
      const [older, newer, caller] = [await connect(), await connect(), await connect()];
      try {
        await older.query("BEGIN");
        await turn(older, w.release, "alone");
        await older.query(`UPDATE programme_enrolments SET cohort_id = $2 WHERE id = $1`, [her.enrolment, cohort2]);
        await newer.query("BEGIN");
        await turn(newer, second.release, "alone");
        const answer = call(drizzle(caller) as unknown as Db);
        answer.catch(() => undefined);
        await waiting(c, caller);
        await older.query("COMMIT");
        await waiting(c, caller); // now for the turn of the release she is on
        await newer.query("COMMIT");
        return await answer;
      } finally {
        await Promise.all([older.end(), newer.end(), caller.end()]);
      }
    };
    // Started, nothing written: the database keeps an enrolment with attempts in its cohort.
    const [set, goes] = [await x.person("set"), await x.person("goes")];
    for (const p of [set, goes]) await x.start(p, w);

    const exempted = await movedWhileWaiting(set, (on) => k.exempt(on, adminOf(x), { enrolmentId: set.enrolment, activityId: w.activity, reason: "Invented" }));
    assert.deepEqual(exempted, { ok: true, changed: true });
    const { id } = (await c.query(`SELECT id FROM workbook_progress WHERE enrolment_id = $1`, [set.enrolment])).rows[0];
    assert.equal((await auditOf(c, id))[0].metadata.releaseId, second.release);

    const moved = await movedWhileWaiting(goes, (on) => k.moveToNewVersion(on, goes.user, w.activity, { apply: true, toVersionId: next }));
    assert.deepEqual(moved.ok && [moved.applied, moved.fromVersionId, moved.toVersionId], [true, w.version, next]);
    assert.equal((await progressOf(c, goes))[0].version, next);
  });
});

test("exempt: with a reason, never oneself, not when done; it leaves the count and comes back", { skip }, async () => {
  await inWorld("wbr-exempt", async (x, db, c) => {
    const k = await release();
    const admin = adminOf(x);
    const { workbookHome, activityState } = await state();
    const { openActivity, saveAnswers, finishConfirm } = await draft();
    const w = await x.workbook("submit");
    const review = await x.workbook("approve");
    const activity = await x.activity("confirm");
    const version = await x.version(activity, { definition: reading() });
    const plain: Workbook = { activity, version, cohort: x.cohort, policy: "confirm", ...(await x.release(activity, version, "confirm")) };
    const her = await x.person("her");
    const counts = async () => (await workbookHome(db, her.user)).enrolments[0]!.modules[0]!.counts;
    const input = (target: Workbook, p: Person = her, reason = "Invented reason") => ({ enrolmentId: p.enrolment, activityId: target.activity, reason });

    for (const reason of ["", "  ", "r".repeat(241), undefined]) {
      assert.equal(said(await k.exempt(db, admin, { ...input(w), reason: reason as string })), "reason_required", String(reason));
    }
    // Her own record, whichever role she holds.
    const self = await x.person("self", { role: "programme_admin" });
    assert.equal(said(await k.exempt(db, { id: self.user, role: "programme_admin" }, input(w, self))), "own");
    assert.equal(said(await k.removeExemption(db, { id: self.user, role: "super_admin" }, input(w, self))), "own");

    assert.deepEqual(await counts(), { done: 0, required: 3, exempt: 0 });
    assert.deepEqual(await k.exempt(db, admin, input(w)), { ok: true, changed: true });
    assert.deepEqual(await k.exempt(db, admin, input(w)), { ok: true, changed: false });
    assert.equal((await activityState(db, her.user, w.activity))!.state, "exempt");
    assert.deepEqual(await counts(), { done: 0, required: 2, exempt: 1 });
    assert.deepEqual(await progressOf(c, her), [{ revision: 1, version: null, started: false, done: false, reason: "Invented reason", by: x.admin }]);
    assert.deepEqual(await k.exempt(db, admin, input(w, her, "Invented other reason")), { ok: true, changed: true });

    const lifted = { enrolmentId: her.enrolment, activityId: w.activity };
    assert.deepEqual(await k.removeExemption(db, admin, lifted), { ok: true, changed: true }, "no reason is asked, none is kept");
    assert.deepEqual(await k.removeExemption(db, admin, lifted), { ok: true, changed: false });
    assert.deepEqual(await counts(), { done: 0, required: 3, exempt: 0 });
    assert.deepEqual(await progressOf(c, her), [{ revision: 3, version: null, started: false, done: false, reason: null, by: null }]);
    const id = (await c.query(`SELECT id FROM workbook_progress WHERE enrolment_id = $1`, [her.enrolment])).rows[0].id;
    const log = await auditOf(c, id);
    assert.deepEqual(log.map((r) => r.action).sort(), ["workbook.exempted", "workbook.exempted", "workbook.exemption_removed"]);
    assert.ok(!JSON.stringify(log).includes("Invented"), "a reason is free text about a person, and this log is never cleaned");
    // And she can start it then.
    assert.equal(said(await openActivity(db, her.user, w.activity, { versionId: w.version })), "ok");

    // Done: confirmed, handed in, or approved. Waiting for review and started are not done.
    assert.equal(said(await finishConfirm(db, her.user, plain.activity, { versionId: plain.version })), "ok");
    assert.equal(said(await k.exempt(db, admin, input(plain))), "already_done");
    assert.equal(said(await saveAnswers(db, her.user, { activityId: w.activity, versionId: w.version, baseRevision: 0, base: {}, answers: { why: "Invented" } })), "ok");
    assert.deepEqual(await k.exempt(db, admin, input(w)), { ok: true, changed: true }, "a draft is not done");
    assert.deepEqual((await attemptsOf(c, her)).map((r) => r.answers), [{ why: "Invented" }], "her work stays");
    const attempt = await x.draft(her, review, answersOf());
    await x.submit(her, attempt);
    assert.deepEqual(await k.exempt(db, admin, input(review)), { ok: true, changed: true }, "waiting for review is not done");
    await c.query(`UPDATE assignment_submissions SET status = 'approved', decided_at = now() WHERE id = $1`, [attempt]);
    const other = await x.person("other");
    const handed = await x.draft(other, w, answersOf());
    await x.submit(other, handed);
    assert.equal(said(await k.exempt(db, admin, input(w, other))), "already_done");
    assert.equal(said(await k.exempt(db, admin, input(review, her, "Invented new"))), "already_done");

    // Enrolments: completed may be exempted, withdrawn may not; another cohort has no such release.
    const completed = await x.person("completed");
    await x.setStatus(completed, "completed");
    assert.equal(said(await k.exempt(db, admin, input(w, completed))), "ok");
    const gone = await x.person("gone");
    await x.setStatus(gone, "withdrawn");
    assert.equal(said(await k.exempt(db, admin, input(w, gone))), "enrolment_closed");
    const far = await x.person("far", { cohortId: await x.newCohort("far") });
    assert.equal(said(await k.exempt(db, admin, input(w, far))), "not_found");
    assert.equal(said(await k.exempt(db, admin, { ...input(w), enrolmentId: randomUUID() })), "not_found");
    assert.equal(said(await k.exempt(db, admin, { ...input(w), enrolmentId: "x" })), "invalid");

    // Before the opening.
    const soon = await x.workbook("submit", { opensAt: daysFromNow(3) });
    assert.equal(said(await k.exempt(db, admin, input(soon))), "ok");
  });
});

test("an exemption that meets a submission on its way waits for it, and is refused", { skip }, async () => {
  await inWorld("wbr-exrace", async (x, _db, c) => {
    const k = await release();
    const admin = adminOf(x);
    const w = await x.workbook("submit");
    const her = await x.person("her");
    await x.start(her, w);
    const attempt = await x.draft(her, w, answersOf(), { revision: 1 });
    const [blocker, a] = [await connect(), await connect()];
    try {
      await blocker.query("BEGIN");
      await x.submit(her, attempt, blocker);
      const exempting = k.exempt(drizzle(a) as unknown as Db, admin, { enrolmentId: her.enrolment, activityId: w.activity, reason: "Invented" });
      exempting.catch(() => undefined);
      await waiting(c, a);
      await blocker.query("COMMIT");
      assert.equal(said(await exempting), "already_done");
      assert.equal((await progressOf(c, her))[0].reason, null);
    } finally {
      await Promise.all([blocker.end(), a.end()]);
    }
  });
});

test("her own move to the newer version: preview, then apply; what does not fit is kept; a repeat changes nothing", { skip }, async () => {
  await inWorld("wbr-move", async (x, db, c) => {
    const k = await release();
    const admin = adminOf(x);
    const { openActivity, saveAnswers } = await draft();
    const { workbookAccess } = await import("../../apps/web/src/lib/workbook/access.ts");
    const { myNotes } = await import("../../apps/web/src/lib/workbook/notes.ts");
    const w = await x.workbook("submit");
    const her = await x.person("her");
    await x.start(her, w);
    await x.draft(her, w, answersOf("Invented long reason"), { revision: 1 });
    await x.note(her, w, "Invented note of hers");
    const same = { ok: true as const, fromVersionId: w.version, toVersionId: w.version, moved: answersOf("Invented long reason"), left: {}, applied: false };
    assert.deepEqual(await k.moveToNewVersion(db, her.user, w.activity, { apply: true, toVersionId: w.version }), same, "nothing newer: nothing happens");

    const next = await x.version(w.activity, { definition: v2() });
    assert.equal(said(await k.useVersion(db, admin, { releaseId: w.release, versionId: next, apply: true })), "ok");

    const expected = { ok: true as const, fromVersionId: w.version, toVersionId: next, moved: { pick: ["yes"] }, left: { why: "Invented long reason" } };
    assert.deepEqual(await k.moveToNewVersion(db, her.user, w.activity, { apply: false }), { ...expected, applied: false });
    assert.deepEqual([(await attemptsOf(c, her))[0].version, (await progressOf(c, her))[0].version, (await copiesOf(c, her)).length], [w.version, w.version, 0], "a preview writes nothing");

    // Nobody else's work is reachable, and a version she did not look at is not taken.
    const stranger = await x.person("stranger", { cohortId: await x.newCohort("else") });
    assert.equal(said(await k.moveToNewVersion(db, stranger.user, w.activity, { apply: true })), "not_found");
    assert.equal(said(await k.moveToNewVersion(db, x.admin, w.activity, { apply: true })), "not_found");
    assert.equal(said(await k.moveToNewVersion(db, her.user, w.activity, { apply: true, toVersionId: w.version })), "revision_conflict");
    assert.equal(said(await k.moveToNewVersion(db, her.user, w.activity, { apply: true })), "version_unknown", "a move names the version she was shown");
    assert.equal((await attemptsOf(c, her))[0].version, w.version);

    assert.deepEqual(await k.moveToNewVersion(db, her.user, w.activity, { apply: true, toVersionId: next }), { ...expected, applied: true });
    const [attempt] = await attemptsOf(c, her);
    assert.deepEqual([attempt.version, attempt.answers, attempt.revision], [next, { pick: ["yes"] }, 2]);
    assert.equal((await progressOf(c, her))[0].version, next);
    assert.deepEqual(await copiesOf(c, her), [{ reason: "version_move", payload: { why: "Invented long reason" }, version: w.version }]);
    // The draft and the progress row were written by one transaction: nobody can find them on different versions.
    const together = await c.query(`SELECT s.xmin::text = p.xmin::text AS one FROM assignment_submissions s JOIN workbook_progress p ON p.enrolment_id = s.enrolment_id WHERE s.enrolment_id = $1`, [her.enrolment]);
    assert.deepEqual(together.rows, [{ one: true }]);
    const again = await k.moveToNewVersion(db, her.user, w.activity, { apply: true, toVersionId: next });
    assert.deepEqual(again, { ok: true, fromVersionId: next, toVersionId: next, moved: { pick: ["yes"] }, left: {}, applied: false });
    assert.equal((await attemptsOf(c, her))[0].revision, 2);
    assert.equal((await copiesOf(c, her)).length, 1);
    assert.equal((await workbookAccess(db, her.user, w.activity))!.version.id, next);

    // Her note stays with its own question: not under the new note box, and never an answer.
    const [note] = await myNotes(db, her.user);
    assert.deepEqual([note!.body, note!.blockId, note!.label], ["Invented note of hers", "own-note", { en: "For yourself" }]);
    assert.ok(!(await workbookAccess(db, her.user, w.activity))!.version.definition.parts.some((p) => p.blocks.some((b) => b.id === note!.blockId)));
    assert.ok(!JSON.stringify([await attemptsOf(c, her), await copiesOf(c, her)]).includes("note of hers"));
    // And she goes on in the new one.
    assert.equal(said(await saveAnswers(db, her.user, { activityId: w.activity, versionId: next, baseRevision: 2, base: {}, answers: { "why-now": "Invented new" } })), "ok");
    assert.equal(said(await openActivity(db, her.user, w.activity, { versionId: next })), "ok");
  });
});

test("moving: not after handing in, not when closed; sent back, nothing is lost or kept twice; not started moves nothing", { skip }, async () => {
  await inWorld("wbr-moved", async (x, db, c) => {
    const k = await release();
    const { openActivity } = await draft();
    const w = await x.workbook("submit");
    const [handed, sent, confirmed, started] = [await x.person("handed"), await x.person("sent"), await x.person("confirmed"), await x.person("started")];
    for (const p of [handed, sent]) {
      await x.start(p, w);
      const id = await x.draft(p, w, answersOf("Invented first try"));
      await x.submit(p, id);
      if (p === sent) await c.query(`UPDATE assignment_submissions SET status = 'changes_requested', decided_at = now() WHERE id = $1`, [id]);
    }
    await x.start(started, w);
    const next = await x.version(w.activity, { definition: v2() });
    await c.query(`UPDATE workbook_releases SET version_id = $2 WHERE id = $1`, [w.release, next]);

    assert.equal(said(await k.moveToNewVersion(db, handed.user, w.activity, { apply: true, toVersionId: next })), "already_submitted");
    assert.equal((await progressOf(c, handed))[0].version, w.version);

    // Sent back: the move pins the new version; the next attempt starts from what fits, and the rest is kept once.
    const r = await k.moveToNewVersion(db, sent.user, w.activity, { apply: true, toVersionId: next });
    assert.deepEqual(r.ok && [r.applied, r.left], [true, { why: "Invented first try" }]);
    assert.deepEqual((await attemptsOf(c, sent)).map((a) => [a.version, a.status]), [[w.version, "changes_requested"]], "what was handed in stays as it was");
    assert.equal((await copiesOf(c, sent)).length, 0, "the attempt itself still holds it: no copy yet");
    // Asked again, she is told the same; and it is worked out from what she handed in, not from where she is now.
    const again = await k.moveToNewVersion(db, sent.user, w.activity, { apply: true, toVersionId: next });
    assert.deepEqual(again.ok && [again.applied, again.left], [false, { why: "Invented first try" }]);
    const first = await x.version(w.activity, { definition: definition() });
    await c.query(`UPDATE workbook_releases SET version_id = $2 WHERE id = $1`, [w.release, first]);
    const back = await k.moveToNewVersion(db, sent.user, w.activity, { apply: false });
    assert.deepEqual(back.ok && [back.moved, back.left], [answersOf("Invented first try"), {}]);
    assert.equal(said(await openActivity(db, sent.user, w.activity, { versionId: next })), "ok");
    assert.deepEqual((await attemptsOf(c, sent)).map((a) => [a.version, a.answers]).at(-1), [next, { pick: ["yes"] }]);
    assert.deepEqual(await copiesOf(c, sent), [{ reason: "version_move", payload: { why: "Invented first try" }, version: w.version }]);

    // Started, nothing written yet.
    const s = await k.moveToNewVersion(db, started.user, w.activity, { apply: true, toVersionId: first });
    assert.deepEqual(s.ok && [s.applied, s.left], [true, {}]);
    assert.equal((await progressOf(c, started))[0].version, first);
    assert.deepEqual([(await attemptsOf(c, started)).length, (await copiesOf(c, started)).length], [0, 0]);

    // Confirmed: done, and it keeps its version.
    const activity = await x.activity("confirm");
    const one = await x.version(activity, { definition: reading() });
    const plain: Workbook = { activity, version: one, cohort: x.cohort, policy: "confirm", ...(await x.release(activity, one, "confirm")) };
    await x.start(confirmed, plain, { done_at: new Date().toISOString() });
    const two = await x.version(activity, { definition: reading() });
    await c.query(`UPDATE workbook_releases SET version_id = $2 WHERE id = $1`, [plain.release, two]);
    assert.equal(said(await k.moveToNewVersion(db, confirmed.user, plain.activity, { apply: true, toVersionId: two })), "already_submitted");

    // Stopped, or the enrolment over: she keeps what she has.
    const late = await x.person("late");
    await x.start(late, w, { version_id: w.version });
    await x.stop(w);
    assert.equal(said(await k.moveToNewVersion(db, late.user, w.activity, { apply: true })), "closed");
    await x.setStatus(late, "completed");
    assert.equal(said(await k.moveToNewVersion(db, late.user, w.activity, { apply: true })), "enrolment_closed");
    assert.equal((await progressOf(c, late))[0].version, w.version);
  });
});

test("a submitted answer looks the same, by hash, after later versions and a change of version", { skip }, async () => {
  await inWorld("wbr-hash", async (x, db, c) => {
    const k = await release();
    const admin = adminOf(x);
    const w = await x.workbook("submit");
    const her = await x.person("her");
    await x.start(her, w);
    const attempt = await x.draft(her, w, answersOf("Invented submitted"));
    await x.submit(her, attempt);
    const hash = async () => {
      const [row] = (await c.query(`SELECT s.answers, v.definition FROM assignment_submissions s JOIN workbook_activity_versions v ON v.id = s.activity_version_id WHERE s.id = $1`, [attempt])).rows;
      return createHash("sha256").update(JSON.stringify(row)).digest("hex");
    };
    const was = await hash();
    await x.version(w.activity, { definition: v2() });
    const three = await x.version(w.activity, { definition: v2() });
    assert.equal(said(await k.useVersion(db, admin, { releaseId: w.release, versionId: three, apply: true })), "ok");
    assert.equal(said(await k.moveToNewVersion(db, her.user, w.activity, { apply: true, toVersionId: three })), "already_submitted");
    assert.equal(await hash(), was);
  });
});

test("using a newer version counts the paused, a finished confirm as handed in, and the latest attempt", { skip }, async () => {
  await inWorld("wbr-counts", async (x, db) => {
    const k = await release();
    const admin = adminOf(x);
    const w = await x.workbook("submit");
    const [paused, again, fresh] = [await x.person("paused"), await x.person("again"), await x.person("fresh")];
    await x.start(paused, w);
    await x.setStatus(paused, "paused");
    await x.start(again, w);
    const first = await x.draft(again, w);
    await x.submit(again, first);
    await x.f.c.query(`UPDATE assignment_submissions SET status = 'changes_requested', decided_at = now() WHERE id = $1`, [first]);
    await x.draft(again, w, answersOf(), { attempt: 2 });
    const next = await x.version(w.activity);
    assert.deepEqual(await k.useVersion(db, admin, { releaseId: w.release, versionId: next, apply: false }), { ok: true, notStarted: 1, started: 2, submitted: 0, changed: false });

    const activity = await x.activity("confirm");
    const one = await x.version(activity, { definition: reading() });
    const plain: Workbook = { activity, version: one, cohort: x.cohort, policy: "confirm", ...(await x.release(activity, one, "confirm")) };
    await x.start(fresh, plain, { done_at: new Date().toISOString() });
    const two = await x.version(activity, { definition: reading() });
    assert.deepEqual(await k.useVersion(db, admin, { releaseId: plain.release, versionId: two, apply: false }), { ok: true, notStarted: 2, started: 0, submitted: 1, changed: false });
  });
});

test("using a newer version renames the task; unapproved media is given to nobody new", { skip }, async () => {
  await inWorld("wbr-media", async (x, db, c) => {
    const k = await release();
    const admin = adminOf(x);
    const clip = await x.media();
    const w = await x.workbook("submit", { media: [clip] });
    const renamed = await x.version(w.activity, { definition: definition([], "Invented renamed activity") });
    assert.equal(said(await k.useVersion(db, admin, { releaseId: w.release, versionId: renamed, apply: true })), "ok");
    assert.equal((await oneRelease(c, w.activity)).title, "Invented renamed activity");

    // The withdrawn clip: the release that runs stays, and no new one and no change of version brings it to anybody.
    const withClip = await x.version(w.activity, { media: [clip], definition: definition([clip], "Invented with a clip") });
    const other = await x.activity("submit");
    const otherVersion = await x.version(other, { media: [clip] });
    const plain = await ready(x, "submit");
    await c.query(`UPDATE learning_media SET rights_status = 'withdrawn', withdrawn_at = now(), withdrawn_reason = 'Invented' WHERE id = $1`, [clip]);
    const lost = { ok: false as const, error: "media_not_approved" as const, mediaIds: [clip] };
    assert.deepEqual(await k.useVersion(db, admin, { releaseId: w.release, versionId: withClip, apply: false }), lost);
    assert.deepEqual(await k.useVersion(db, admin, { releaseId: w.release, versionId: withClip, apply: true }), lost);
    const item = { activityId: other, versionId: otherVersion, required: true };
    assert.deepEqual(await k.releaseActivity(db, admin, { ...item, cohortId: x.cohort, reason: "Invented" }), lost);
    const both = { moduleId: x.module, cohortId: x.cohort, reason: "Invented", activities: [{ activityId: plain.activity, versionId: plain.version, required: true }, item] };
    assert.deepEqual(await k.releaseModule(db, admin, both), { ...lost, activityId: other });
    assert.equal((await releasesOf(c, plain.activity)).length, 0, "all or nothing");
    assert.equal((await oneRelease(c, w.activity)).version, renamed);
  });
});

test("reopening a release that never opened while it ran opens it now, not on the day that passed", { skip }, async () => {
  await inWorld("wbr-unopened", async (x, db, c) => {
    const k = await release();
    const admin = adminOf(x);
    const made = async (opened: string, stoppedAt: string) => {
      const w = await x.workbook("submit", { stopped: true, opensAt: daysFromNow(5) });
      await c.query(`UPDATE workbook_releases SET opens_at = $2, stopped_at = $3 WHERE id = $1`, [w.release, opened, stoppedAt]);
      return w;
    };
    const opensAt = async (activity: string) => (await oneRelease(c, activity)).opensAt.getTime() as number;
    // Stopped before its day, and the day has passed.
    const never = await made(daysFromNow(-2), daysFromNow(-3));
    const before = Date.now() - 60_000;
    assert.equal(said(await k.reopenRelease(db, admin, { releaseId: never.release })), "ok");
    assert.ok((await opensAt(never.activity)) > before, "opens now");
    // It did run once, or its day is still to come: the date stays.
    for (const [opened, stoppedAt] of [[daysFromNow(-3), daysFromNow(-2)], [daysFromNow(3), daysFromNow(-1)]] as const) {
      const w = await made(opened, stoppedAt);
      assert.equal(said(await k.reopenRelease(db, admin, { releaseId: w.release })), "ok");
      assert.equal(await opensAt(w.activity), new Date(opened).getTime());
    }
  });
});

test("a confirm activity: a move of version and every write at the same moment take turns on her progress row", { skip }, async () => {
  await inWorld("wbr-confirm", async (x, _db, c) => {
    const k = await release();
    const { openActivity, saveAnswers, finishConfirm } = await draft();
    const activity = await x.activity("confirm");
    const one = await x.version(activity, { definition: reading() });
    const two = await x.version(activity, { definition: reading() });
    const w: Workbook = { activity, version: one, cohort: x.cohort, policy: "confirm", ...(await x.release(activity, one, "confirm")) };
    await c.query(`UPDATE workbook_releases SET version_id = $2 WHERE id = $1`, [w.release, two]);
    const state = async (p: Person) => (await c.query(`SELECT version_id AS version, done_at IS NOT NULL AS done, revision, parts FROM workbook_progress WHERE enrolment_id = $1`, [p.enrolment])).rows[0];
    const writes: [string, (on: Db, p: Person) => Promise<Said>][] = [
      ["open", (on, p) => openActivity(on, p.user, activity, { versionId: one })],
      ["save", (on, p) => saveAnswers(on, p.user, { activityId: activity, versionId: one, baseRevision: 0, answers: {}, parts: ["only"] })],
      ["finish", (on, p) => finishConfirm(on, p.user, activity, { versionId: one })],
      ["second move", (on, p) => k.moveToNewVersion(on, p.user, activity, { apply: true, toVersionId: two })],
    ];
    for (const [name, write] of writes) {
      const p = await x.person(name.replace(" ", ""));
      await x.start(p, w);
      const was = await state(p);
      const [moved, written] = await queued(
        c,
        (q) => q.query(`SELECT 1 FROM workbook_progress WHERE enrolment_id = $1 FOR UPDATE`, [p.enrolment]),
        (on) => k.moveToNewVersion(on, p.user, activity, { apply: true, toVersionId: two }),
        (on) => write(on, p),
      );
      assert.deepEqual(moved.ok && moved.applied, true, name);
      if (name === "second move") assert.deepEqual((written as { applied?: boolean }).applied, false, "moved once");
      else assert.equal(said(written), "version_unknown", `${name}: the version she was looking at is no longer hers`);
      assert.deepEqual(await state(p), { version: two, done: false, revision: was.revision + 1, parts: was.parts }, name);
    }
  });
});

test("locks a change of her work takes: the progress row, a new attempt, and the row before the copy lock", { skip }, async () => {
  await inWorld("wbr-rows", async (x, _db, c) => {
    const k = await release();
    const admin = adminOf(x);
    const w = await x.workbook("submit");
    const next = await x.version(w.activity, { definition: v2() });
    const holding = async (body: (holder: Client, caller: Client) => Promise<void>) => {
      const [holder, caller] = [await connect(), await connect()];
      try {
        await holder.query("BEGIN");
        await body(holder, caller);
      } finally {
        await Promise.all([holder.end(), caller.end()]);
      }
    };
    const exemption = (p: Person) => ({ enrolmentId: p.enrolment, activityId: w.activity, reason: "Invented" });

    // An exemption reads her progress under its lock: a write made meanwhile is counted, not written over.
    const counted = await x.person("counted");
    await x.start(counted, w);
    await holding(async (holder, caller) => {
      const was = (await progressOf(c, counted))[0].revision as number;
      await holder.query(`UPDATE workbook_progress SET revision = revision + 1 WHERE enrolment_id = $1`, [counted.enrolment]);
      const answer = k.exempt(drizzle(caller) as unknown as Db, admin, exemption(counted));
      answer.catch(() => undefined);
      await waiting(c, caller);
      await holder.query("COMMIT");
      assert.deepEqual(await answer, { ok: true, changed: true });
      assert.equal((await progressOf(c, counted))[0].revision, was + 2);
    });

    // An attempt made while it waits for the attempts' lock is found, and locked, before anything is decided.
    const late = await x.person("late");
    await x.start(late, w);
    const rows = await connect();
    try {
      await holding(async (holder, caller) => {
        await rows.query("BEGIN");
        await rows.query(`SELECT 1 FROM workbook_progress WHERE enrolment_id = $1 FOR UPDATE`, [late.enrolment]);
        await holder.query(`SELECT pg_advisory_xact_lock(hashtext($1::text || $2::text))`, [w.assignment, late.enrolment]);
        const answer = k.exempt(drizzle(caller) as unknown as Db, admin, exemption(late));
        answer.catch(() => undefined);
        await waiting(c, caller);
        const attempt = (
          await holder.query(
            `INSERT INTO assignment_submissions (assignment_id, programme_id, enrolment_id, attempt, activity_version_id, answers, revision)
             SELECT $1, programme_id, id, 1, $3, '{}'::jsonb, 1 FROM programme_enrolments WHERE id = $2 RETURNING id`,
            [w.assignment, late.enrolment, w.version],
          )
        ).rows[0].id as string;
        await holder.query("COMMIT");
        await waiting(c, caller); // now for her progress row, with the new attempt in hand
        await assert.rejects(c.query(`SELECT 1 FROM assignment_submissions WHERE id = $1 FOR UPDATE NOWAIT`, [attempt]), { code: "55P03" });
        await rows.query("COMMIT");
        assert.deepEqual(await answer, { ok: true, changed: true });
      });
    } finally {
      await rows.end();
    }

    // Her own move takes the progress row before the lock of her copies, as a note being saved does.
    const mover = await x.person("mover");
    await x.start(mover, w);
    await x.draft(mover, w, answersOf("Invented long reason"));
    await c.query(`UPDATE workbook_releases SET version_id = $2 WHERE id = $1`, [w.release, next]);
    await holding(async (holder, caller) => {
      await holder.query(`SELECT 1 FROM workbook_progress WHERE enrolment_id = $1 FOR UPDATE`, [mover.enrolment]);
      const answer = k.moveToNewVersion(drizzle(caller) as unknown as Db, mover.user, w.activity, { apply: true, toVersionId: next });
      answer.catch(() => undefined);
      await waiting(c, caller);
      const key = `workbook-copy:${mover.enrolment}:${w.activity}`;
      assert.equal((await holder.query(`SELECT pg_try_advisory_xact_lock(hashtextextended($1, 0)) AS free`, [key])).rows[0].free, true);
      await holder.query("COMMIT");
      assert.equal(said(await answer), "ok");
    });
  });
});

test("added to a course under way is judged by India's day, and a module is taken in one order", { skip }, async () => {
  await inWorld("wbr-order", async (x, db, c) => {
    const k = await release();
    const admin = adminOf(x);
    // Given late yesterday, India time: less than a day ago, and yet an earlier day.
    const lastNight = new Date(Date.parse(`${ist(new Date())}T00:00:00+05:30`) - 1000).toISOString();
    const w = await x.workbook("submit", { opensAt: lastNight });
    await c.query(`UPDATE workbook_releases SET created_at = $2 WHERE id = $1`, [w.release, lastNight]);
    const [a, b] = [await ready(x), await ready(x)].sort((one, two) => one.activity.localeCompare(two.activity));
    const item = (r: { activity: string; version: string }) => ({ activityId: r.activity, versionId: r.version, required: true });
    assert.equal(said(await k.releaseActivity(db, admin, { ...item(a!), cohortId: x.cohort })), "reason_required");

    const [holder, caller] = [await connect(), await connect()];
    try {
      await holder.query("BEGIN");
      await holder.query(`SELECT 1 FROM workbook_activities WHERE id = $1 FOR UPDATE`, [a!.activity]);
      const answer = k.releaseModule(drizzle(caller) as unknown as Db, admin, { moduleId: x.module, cohortId: x.cohort, reason: "Invented", activities: [item(b!), item(a!)] });
      answer.catch(() => undefined);
      await waiting(c, caller);
      // Listed second, taken first: the other one is still free.
      await c.query(`SELECT 1 FROM workbook_activities WHERE id = $1 FOR NO KEY UPDATE NOWAIT`, [b!.activity]);
      await holder.query("COMMIT");
      assert.equal(said(await answer), "ok");
    } finally {
      await Promise.all([holder.end(), caller.end()]);
    }
  });
});

test("nobody sets aside their own work through a teacher record either", { skip }, async () => {
  await inWorld("wbr-teacher", async (x, db) => {
    const k = await release();
    const w = await x.workbook("submit");
    const at = await x.place();
    const school = await x.f.row("schools", { zone_id: at.zone1, name: `Invented school ${x.t}`, code: x.t.slice(-12) });
    const teacher = await x.f.row("teachers", { user_id: x.admin, school_id: school, full_name: "Invented Teacher" });
    const enrolment = await x.f.row("programme_enrolments", { programme_id: ASCEND, cohort_id: x.cohort, teacher_id: teacher });
    x.f.defer(`DELETE FROM workbook_progress WHERE enrolment_id = $1`, [enrolment]);
    assert.equal(said(await k.exempt(db, adminOf(x), { enrolmentId: enrolment, activityId: w.activity, reason: "Invented" })), "own");
  });
});
