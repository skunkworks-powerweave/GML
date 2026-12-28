// Saving on the ASCEND workbook (spec 174; plan E3, F8), against the real
// database: starting, autosave, two devices, closings that land during a save,
// work sent back, finishing. All text is invented.

import "./_ui.js";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { connect, needsDatabase, withClient } from "./_harness.js";
import { closeAppDb } from "./_server-actions.js";
import { answersOf, ASCEND, definition, workbookWorld, type Person, type Workbook } from "./_workbook-world.js";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const lib = () => import("../../apps/web/src/lib/workbook/draft.ts");

type World = Awaited<ReturnType<typeof workbookWorld>>;
type Db = Parameters<Awaited<ReturnType<typeof lib>>["saveAnswers"]>[0];

const inWorld = (label: string, body: (x: World, db: Db, c: Client) => Promise<void>) =>
  withClient(async (c) => {
    const x = await workbookWorld(c, label);
    try {
      await body(x, drizzle(c) as unknown as Db, c);
    } finally {
      await x.finish();
    }
  });

const attemptsOf = async (c: Client, p: Person) =>
  (await c.query(`SELECT attempt, status, revision, answers, activity_version_id AS version FROM assignment_submissions WHERE enrolment_id = $1 ORDER BY attempt`, [p.enrolment])).rows;
const progressOf = async (c: Client, p: Person) =>
  (await c.query(`SELECT revision, parts, resume, done_at IS NOT NULL AS done, started_at IS NOT NULL AS started, version_id AS version FROM workbook_progress WHERE enrolment_id = $1`, [p.enrolment])).rows;
const copiesOf = async (c: Client, p: Person) =>
  (await c.query(`SELECT reason, kind, payload, version_id AS version FROM workbook_saved_copies WHERE enrolment_id = $1 ORDER BY created_at, reason`, [p.enrolment])).rows;

/** The answers an up-to-date page of hers holds: what to send as `base`. */
const shown = async (c: Client, p: Person, w: { assignment: string | null }) =>
  ((await c.query(`SELECT answers FROM assignment_submissions WHERE enrolment_id = $1 AND assignment_id = $2 ORDER BY attempt DESC LIMIT 1`, [p.enrolment, w.assignment])).rows[0]?.answers ?? {}) as Record<string, unknown>;

/** Resolves once the server says `client` is waiting for a lock. */
async function waiting(c: Client, client: Client) {
  const pid = (client as unknown as { processID: number }).processID;
  for (const until = Date.now() + 10_000; ; ) {
    if ((await c.query("SELECT cardinality(pg_blocking_pids($1)) AS n", [pid])).rows[0].n > 0) return;
    assert.ok(Date.now() < until, "it waits for the lock");
    await new Promise((r) => setTimeout(r, 20));
  }
}

/**
 * `hold` takes a lock in an open transaction; `first` and then `second`, each on
 * a connection of its own, queue behind it; the lock is given up. They are let
 * through in the order they came.
 */
async function queued<A, B>(c: Client, hold: (blocker: Client) => Promise<unknown>, first: (db: Db) => Promise<A>, second: (db: Db, client: Client) => Promise<B>, end: "COMMIT" | "ROLLBACK" = "COMMIT") {
  const [blocker, a, b] = [await connect(), await connect(), await connect()];
  try {
    await blocker.query("BEGIN");
    await hold(blocker);
    const one = first(drizzle(a) as unknown as Db);
    one.catch(() => undefined);
    await waiting(c, a);
    const two = second(drizzle(b) as unknown as Db, b);
    two.catch(() => undefined);
    await waiting(c, b);
    await blocker.query(end);
    return [await one, await two] as const;
  } finally {
    await Promise.all([blocker.end(), a.end(), b.end()]);
  }
}

/** The advisory lock every new attempt and every save of her task takes. */
const taskLock = (w: Workbook, p: Person) => [`SELECT pg_advisory_xact_lock(hashtext($1::text || $2::text))`, [w.assignment, p.enrolment]] as const;

/** A definition with a video, two written questions and a part shown only for one choice. */
const rich = (media: string[] = []) => {
  const d = definition(media);
  d.parts[1]!.blocks.push(
    { id: "more", type: "longText", label: { en: "More" }, required: false } as never,
    { id: "tags", type: "choice", label: { en: "Several" }, multiple: true, required: false, options: [{ id: "one", label: { en: "One" } }, { id: "two", label: { en: "Two" } }] } as never,
    { id: "if-no", type: "longText", label: { en: "Why not" }, required: true, showIf: { block: "pick", is: ["no"] } } as never,
  );
  return d;
};
async function richWorkbook(x: World, policy: "submit" | "approve" = "submit", media: string[] = []): Promise<Workbook> {
  const activity = await x.activity(policy);
  const version = await x.version(activity, { definition: rich(media), media });
  return { activity, version, cohort: x.cohort, policy, ...(await x.release(activity, version, policy)) };
}

test("looking writes nothing; start and the first save make one progress and one draft; repeats change nothing; no audit row", { skip }, async () => {
  await inWorld("wbd-first", async (x, db, c) => {
    const { openActivity, saveAnswers } = await lib();
    const file = await x.f.row("files", { bucket: "videos-original", object_key: `test/${x.t}/${randomUUID()}.mp4`, mime_type: "video/mp4", kind: "video_original", status: "stored" });
    const video = await x.f.row("video_submissions", { file_id: file, source: "direct", status: "queued", context_type: "generic", submitted_by_user_id: x.admin });
    const clip = await x.media({ kind: "video", video_submission_id: video });
    const w = await richWorkbook(x, "submit", [clip]);
    const her = await x.person("her");
    const save = async (baseRevision: number, answers: Record<string, unknown>, more: Record<string, unknown> = {}) =>
      saveAnswers(db, her.user, { activityId: w.activity, versionId: w.version, baseRevision, answers, base: await shown(c, her, w), ...more });

    const opened = await openActivity(db, her.user, w.activity, { versionId: w.version });
    assert.deepEqual(opened, { ok: true, attempt: 0, revision: 0, answers: {}, parts: [], resume: {} });
    assert.deepEqual(await openActivity(db, her.user, w.activity, { versionId: w.version }), opened);
    assert.deepEqual(await progressOf(c, her), [{ revision: 1, parts: [], resume: {}, done: false, started: true, version: w.version }]);
    assert.deepEqual(await attemptsOf(c, her), [], "nothing to hand in until she writes something");

    // Nothing written, nothing made.
    assert.equal((await save(0, { why: "" })).ok, true);
    assert.deepEqual(await attemptsOf(c, her), []);

    const first = await save(0, { why: "Invented first" }, { parts: ["start", "seen", "nonsense"], resume: { part: "think", video: { [clip]: 40, [randomUUID()]: 9 } } });
    assert.deepEqual(first, { ok: true, attempt: 1, revision: 1, answers: { why: "Invented first" }, parts: ["start", "seen"], resume: { part: "think", video: { [clip]: 40 } } });
    // The same request again, as after a lost answer.
    assert.deepEqual(await save(0, { why: "Invented first" }, { parts: ["start", "seen"], resume: { video: { [clip]: 40 } } }), first);
    assert.equal((await progressOf(c, her))[0].revision, 2);
    assert.deepEqual(await attemptsOf(c, her), [{ attempt: 1, status: "draft", revision: 1, answers: { why: "Invented first" }, version: w.version }]);

    // Parts only grow; a video's place is the furthest reached; the part is the last one said.
    const moved = await save(1, {}, { parts: [], resume: { part: "start", video: { [clip]: 12 } } });
    assert.deepEqual(moved.ok && [moved.revision, moved.parts, moved.resume], [1, ["start", "seen"], { part: "start", video: { [clip]: 40 } }]);
    const second = await save(1, { pick: ["yes"] });
    assert.deepEqual(second.ok && [second.revision, second.answers], [2, { why: "Invented first", pick: ["yes"] }]);
    const cleared = await save(2, { why: "" });
    assert.deepEqual(cleared.ok && cleared.answers, { pick: ["yes"] });

    const { rows } = await c.query(
      `SELECT count(*)::int AS n FROM audit_log l WHERE to_jsonb(l)::text ~ $1`,
      [[her.user, her.enrolment, (await c.query(`SELECT id FROM assignment_submissions WHERE enrolment_id = $1`, [her.enrolment])).rows[0].id].join("|")],
    );
    assert.equal(rows[0].n, 0, "autosaves write no audit rows");

    // What no page of ours would send.
    for (const bad of [{ baseRevision: -1 }, { baseRevision: 1.5 }, { parts: "start" }, { parts: [1] }, { base: [] }, { resume: { video: { x: -1 } } }, { resume: { video: { x: "3" } } }, { resume: 4 }]) {
      assert.deepEqual(await saveAnswers(db, her.user, { activityId: w.activity, versionId: w.version, baseRevision: 3, answers: {}, ...bad } as never), { ok: false, error: "invalid_answers" }, JSON.stringify(bad));
    }
    assert.equal((await attemptsOf(c, her))[0].revision, 3);
  });
});

test("one after another: different questions merge without a question; the same question keeps both, in the server and in a copy", { skip }, async () => {
  await inWorld("wbd-seq", async (x, db, c) => {
    const { saveAnswers } = await lib();
    const w = await richWorkbook(x);
    const her = await x.person("her");
    const save = (baseRevision: number, answers: Record<string, unknown>, base: Record<string, unknown> = {}) =>
      saveAnswers(db, her.user, { activityId: w.activity, versionId: w.version, baseRevision, answers, base });

    await save(0, { why: "Phone words", pick: ["yes"] });
    // The tablet never saw revision 1. Other questions go in; "why" is kept aside.
    const tablet = await save(0, { why: "Tablet words", more: "Tablet more" });
    assert.deepEqual(tablet, {
      ok: false,
      error: "revision_conflict",
      conflicts: ["why"],
      attempt: 1,
      revision: 2,
      answers: { why: "Phone words", pick: ["yes"], more: "Tablet more" },
      parts: [],
      resume: {},
    });
    assert.deepEqual((await copiesOf(c, her)).map((r) => [r.reason, r.kind, r.payload, r.version]), [["draft_conflict", "answers", { why: "Tablet words" }, w.version]]);
    await save(0, { why: "Tablet words", more: "Tablet more" });
    assert.equal((await copiesOf(c, her)).length, 1, "a repeated request keeps one copy");

    // With what she saw, a change made elsewhere is told from her own, whatever the revision says.
    const late = await save(0, { pick: ["no"] }, { pick: ["yes"] });
    assert.deepEqual(late.ok && late.answers, { why: "Phone words", pick: ["no"], more: "Tablet more" }, "stale revision, but nobody touched this question");
    const clash = await save(3, { more: "Third" }, { more: "Something older" });
    assert.deepEqual(clash.ok === false && clash.conflicts, ["more"], "current revision, but what she edited is not what is there");

    // The order of ticks in a multiple choice is not a difference.
    await save(3, { tags: ["one", "two"] });
    const again = await save(0, { tags: ["two", "one"] });
    assert.deepEqual(again.ok && again.revision, 4);
    // Clearing what changed elsewhere is refused too, with nothing to keep.
    const n = (await copiesOf(c, her)).length;
    const clear = await save(1, { why: "" }, { why: "Tablet words" });
    assert.deepEqual(clear.ok === false && [clear.error, clear.conflicts], ["revision_conflict", ["why"]]);
    assert.equal((await copiesOf(c, her)).length, n);
  });
});

test("two savers on two connections, in both orders: a first save, the same question, different questions", { skip }, async () => {
  await inWorld("wbd-race", async (x, _db, c) => {
    const { saveAnswers } = await lib();
    const w = await richWorkbook(x);

    for (const swap of [false, true]) {
      for (const sameQuestion of [true, false]) {
        const label = `swap ${swap}, same question ${sameQuestion}`;
        const fromPhone = { why: "Phone words" };
        const fromTablet = sameQuestion ? { why: "Tablet words" } : { more: "Tablet words" };
        const [a, b] = swap ? [fromTablet, fromPhone] : [fromPhone, fromTablet];

        // No draft yet: both wait on the lock a new attempt takes.
        const fresh = await x.person(`fresh-${swap}-${sameQuestion}`);
        const [f1, f2] = await queued(
          c,
          (q) => q.query(...(taskLock(w, fresh) as unknown as [string, unknown[]])),
          (db) => saveAnswers(db, fresh.user, { activityId: w.activity, versionId: w.version, baseRevision: 0, base: {}, answers: a }),
          (db) => saveAnswers(db, fresh.user, { activityId: w.activity, versionId: w.version, baseRevision: 0, base: {}, answers: b }),
        );
        assert.equal(f1.ok, true, `${label}: the first one through`);
        assert.equal(f2.ok, !sameQuestion, `${label}: ${JSON.stringify(f2)}`);
        const [freshRow, ...more] = await attemptsOf(c, fresh);
        assert.equal(more.length, 0, label);
        assert.deepEqual(freshRow.answers, sameQuestion ? a : { ...a, ...b }, label);
        assert.equal(freshRow.revision, sameQuestion ? 1 : 2, label);
        assert.deepEqual((await copiesOf(c, fresh)).map((r) => r.payload), sameQuestion ? [b] : [], label);
        assert.equal((await progressOf(c, fresh)).length, 1, label);

        // A draft both have seen: they wait on its row.
        const later = await x.person(`later-${swap}-${sameQuestion}`);
        await x.start(later, w);
        const id = await x.draft(later, w, { pick: ["yes"] }, { revision: 1 });
        const [l1, l2] = await queued(
          c,
          (q) => q.query(`SELECT 1 FROM assignment_submissions WHERE id = $1 FOR UPDATE`, [id]),
          (db) => saveAnswers(db, later.user, { activityId: w.activity, versionId: w.version, baseRevision: 1, base: { pick: ["yes"] }, answers: a }),
          (db) => saveAnswers(db, later.user, { activityId: w.activity, versionId: w.version, baseRevision: 1, base: { pick: ["yes"] }, answers: b }),
        );
        assert.equal(l1.ok, true, label);
        assert.equal(l2.ok, !sameQuestion, `${label}: ${JSON.stringify(l2)}`);
        if (l2.ok === false) assert.deepEqual([l2.error, l2.conflicts, l2.answers], ["revision_conflict", ["why"], { pick: ["yes"], ...a }], label);
        const [laterRow] = await attemptsOf(c, later);
        assert.deepEqual(laterRow.answers, { pick: ["yes"], ...a, ...(sameQuestion ? {} : b) }, label);
        assert.deepEqual((await copiesOf(c, later)).map((r) => r.payload), sameQuestion ? [b] : [], label);
      }
    }
  });
});

test("a first draft that appears while one save waits and another has its row is not a deadlock", { skip }, async () => {
  await inWorld("wbd-deadlock", async (x, _db, c) => {
    const { saveAnswers } = await lib();
    const w = await x.workbook("submit");
    const her = await x.person("her");
    await x.start(her, w);
    const [a, b] = [await connect(), await connect()];
    const key = [w.assignment, her.enrolment];
    try {
      // This session holds the lock of her next attempt; the first save finds no draft and waits for it.
      await c.query(`SELECT pg_advisory_lock(hashtext($1::text || $2::text))`, key);
      const one = saveAnswers(drizzle(a) as unknown as Db, her.user, { activityId: w.activity, versionId: w.version, baseRevision: 0, base: {}, answers: { why: "Invented one" } });
      one.catch(() => undefined);
      await waiting(c, a);
      await x.draft(her, w, { pick: ["yes"] }, { revision: 1 });
      // The second finds the draft, takes its row, and queues behind the first.
      const two = saveAnswers(drizzle(b) as unknown as Db, her.user, { activityId: w.activity, versionId: w.version, baseRevision: 1, base: { pick: ["yes"] }, answers: { pick: ["no"] } });
      two.catch(() => undefined);
      await waiting(c, b);
      await c.query(`SELECT pg_advisory_unlock(hashtext($1::text || $2::text))`, key);
      const results = await Promise.all([one, two]);
      assert.deepEqual(results.map((r) => r.ok), [true, true], JSON.stringify(results));
      assert.deepEqual((await attemptsOf(c, her)).map((r) => r.answers), [{ pick: ["no"], why: "Invented one" }]);
    } finally {
      await c.query("SELECT pg_advisory_unlock_all()");
      await Promise.all([a.end(), b.end()]);
    }
  });
});

test("a stop or a withdrawal that lands around a save: whoever is first, nothing is written past it and nothing is lost", { skip }, async () => {
  await inWorld("wbd-closing", async (x, _db, c) => {
    const { saveAnswers } = await lib();
    for (const closing of ["stop", "withdraw", "complete"] as const) {
      // The closing first: the save waits for it, then keeps her words aside.
      const w = await x.workbook("submit");
      const her = await x.person(`late-${closing}`);
      await x.start(her, w);
      await x.draft(her, w, { pick: ["yes"] }, { revision: 1 });
      const close = (q: Client, p: Person, wb: Workbook) =>
        closing === "stop" ? x.stop(wb, q) : x.setStatus(p, closing === "withdraw" ? "withdrawn" : "completed", q);
      const [blocker, a] = [await connect(), await connect()];
      try {
        await blocker.query("BEGIN");
        await close(blocker, her, w);
        const saving = saveAnswers(drizzle(a) as unknown as Db, her.user, { activityId: w.activity, versionId: w.version, baseRevision: 1, base: {}, answers: { why: "Too late" } });
        saving.catch(() => undefined);
        await waiting(c, a);
        await blocker.query("COMMIT");
        const result = await saving;
        assert.equal(result.ok === false && result.error, closing === "stop" ? "closed" : "enrolment_closed", `${closing}: ${JSON.stringify(result)}`);
        assert.deepEqual((await attemptsOf(c, her))[0].answers, { pick: ["yes"] }, closing);
        assert.deepEqual((await copiesOf(c, her)).map((r) => r.payload), closing === "withdraw" ? [] : [{ why: "Too late" }], closing);
      } finally {
        await Promise.all([blocker.end(), a.end()]);
      }

      // The save first (held up on its way): the closing waits for it.
      const w2 = await x.workbook("submit");
      const early = await x.person(`early-${closing}`);
      await x.start(early, w2);
      const [saved] = await queued(
        c,
        (q) => q.query(...(taskLock(w2, early) as unknown as [string, unknown[]])),
        (db) => saveAnswers(db, early.user, { activityId: w2.activity, versionId: w2.version, baseRevision: 0, base: {}, answers: { why: "In time" } }),
        async (_db, other) => {
          await other.query("BEGIN");
          await close(other, early, w2);
          await other.query("COMMIT");
        },
      );
      assert.equal(saved.ok, true, `${closing}: ${JSON.stringify(saved)}`);
      assert.deepEqual((await attemptsOf(c, early)).map((r) => r.answers), [{ why: "In time" }], closing);
    }
  });
});

test("handed in, stopped, completed, withdrawn: what a save from an old page does", { skip }, async () => {
  await inWorld("wbd-refused", async (x, db, c) => {
    const { saveAnswers, openActivity } = await lib();
    const save = (p: Person, w: Workbook, answers: Record<string, unknown>) => saveAnswers(db, p.user, { activityId: w.activity, versionId: w.version, baseRevision: 1, base: {}, answers });
    const code = (r: { ok: boolean; error?: string }) => r.error;

    for (const policy of ["submit", "approve"] as const) {
      const w = await x.workbook(policy);
      const her = await x.person(`sent-${policy}`);
      await x.start(her, w);
      await x.submit(her, await x.draft(her, w, answersOf("Handed in")));
      const late = await save(her, w, { why: "Written elsewhere", pick: ["yes"] });
      assert.equal(code(late), "already_submitted");
      assert.equal(late.ok === false && late.answers!.why, "Handed in");
      await save(her, w, { why: "Written elsewhere", pick: ["yes"] });
      assert.deepEqual((await copiesOf(c, her)).map((r) => [r.reason, r.payload]), [["second_submission", { why: "Written elsewhere" }]]);
      // The same words again are no conflict at all.
      assert.equal(code(await save(her, w, { why: "Handed in" })), "already_submitted");
      assert.equal((await copiesOf(c, her)).length, 1);
      assert.equal((await openActivity(db, her.user, w.activity, { versionId: w.version })).ok, true);
      assert.equal((await attemptsOf(c, her)).length, 1);
    }

    const stopped = await x.workbook("submit");
    const a = await x.person("a");
    await x.start(a, stopped);
    await x.draft(a, stopped, { why: "Kept" });
    await x.stop(stopped);
    assert.equal(code(await save(a, stopped, { why: "After the stop" })), "closed");
    assert.equal(code(await openActivity(db, a.user, stopped.activity, { versionId: stopped.version })), "closed");

    const w = await x.workbook("submit");
    const [done, gone] = [await x.person("done"), await x.person("gone")];
    for (const p of [done, gone]) {
      await x.start(p, w);
      await x.draft(p, w, { why: "Kept" });
    }
    await x.setStatus(done, "completed");
    await x.setStatus(gone, "withdrawn");
    assert.equal(code(await save(done, w, { why: "After" })), "enrolment_closed");
    assert.equal(code(await save(gone, w, { why: "After" })), "enrolment_closed");
    assert.deepEqual([(await copiesOf(c, done)).length, (await copiesOf(c, gone)).length], [1, 0]);
    assert.deepEqual([(await attemptsOf(c, done))[0].answers, (await attemptsOf(c, gone))[0].answers], [{ why: "Kept" }, { why: "Kept" }]);
    assert.equal(code(await saveAnswers(db, done.user, { activityId: randomUUID(), versionId: w.version, baseRevision: 0, answers: {} })), "not_found");
    assert.equal(code(await saveAnswers(db, done.user, { activityId: "x", versionId: w.version, baseRevision: 0, answers: {} })), "not_found");

    // Paused is like active.
    const paused = await x.person("paused");
    await x.setStatus(paused, "paused");
    assert.equal((await saveAnswers(db, paused.user, { activityId: w.activity, versionId: w.version, baseRevision: 0, base: {}, answers: { why: "Still here" } })).ok, true);
  });
});

test("sent back: the next attempt starts from the earlier answers; on a newer version what has no place is kept aside", { skip }, async () => {
  await inWorld("wbd-back", async (x, db, c) => {
    const { openActivity, saveAnswers } = await lib();
    const sendBack = async (p: Person, w: Workbook) => {
      await x.start(p, w);
      const id = await x.draft(p, w, answersOf("Earlier words"));
      await x.submit(p, id);
      await c.query(`UPDATE assignment_submissions SET status = 'changes_requested', decided_at = now(), feedback = 'Invented' WHERE id = $1`, [id]);
    };
    const w = await x.workbook("approve");
    const [opens, types] = [await x.person("opens"), await x.person("types")];
    await sendBack(opens, w);
    await sendBack(types, w);

    const opened = await openActivity(db, opens.user, w.activity, { versionId: w.version });
    assert.deepEqual(opened.ok && [opened.revision, opened.answers], [1, answersOf("Earlier words")]);
    assert.equal((await openActivity(db, opens.user, w.activity, { versionId: w.version })).ok, true);
    assert.deepEqual((await attemptsOf(c, opens)).map((r) => [r.attempt, r.status, r.answers]), [
      [1, "changes_requested", answersOf("Earlier words")],
      [2, "draft", answersOf("Earlier words")],
    ]);

    // Typing without "Start again": she edits what was sent back.
    const typed = await saveAnswers(db, types.user, { activityId: w.activity, versionId: w.version, baseRevision: 0, answers: { why: "Better words" }, base: { why: "Earlier words" } });
    assert.deepEqual(typed.ok && [typed.revision, typed.answers], [1, answersOf("Better words")]);
    assert.equal((await attemptsOf(c, types)).length, 2);

    // Her progress is moved to a version without the choice question (package 1.5's step).
    const moved = await x.person("moved");
    await sendBack(moved, w);
    const d = definition();
    d.parts[1]!.blocks = d.parts[1]!.blocks.filter((b) => b.id !== "pick");
    const v2 = await x.version(w.activity, { definition: d });
    await c.query(`UPDATE workbook_progress SET version_id = $2, revision = revision + 1 WHERE enrolment_id = $1`, [moved.enrolment, v2]);
    const onTwo = await openActivity(db, moved.user, w.activity, { versionId: v2 });
    assert.deepEqual(onTwo.ok && onTwo.answers, { why: "Earlier words" });
    assert.equal((await attemptsOf(c, moved))[1].version, v2);
    assert.deepEqual((await copiesOf(c, moved)).map((r) => [r.reason, r.payload, r.version]), [["version_move", { pick: ["yes"] }, w.version]]);
  });
});

test("answers to hidden questions stay; long text and large drafts are refused whole, never cut", { skip }, async () => {
  await inWorld("wbd-limits", async (x, db, c) => {
    const { saveAnswers } = await lib();
    const w = await richWorkbook(x);
    const her = await x.person("her");
    const save = async (baseRevision: number, answers: unknown) => saveAnswers(db, her.user, { activityId: w.activity, versionId: w.version, baseRevision, answers, base: await shown(c, her, w) });

    await save(0, { pick: ["no"], "if-no": "Because of this" });
    const changed = await save(1, { pick: ["yes"] });
    assert.deepEqual(changed.ok && changed.answers, { pick: ["yes"], "if-no": "Because of this" }, "hidden now, still hers");

    const long = "x".repeat(20001);
    assert.deepEqual(await save(2, { why: long }), { ok: false, error: "invalid_answers", problems: [{ block: "why", code: "too_long" }] });
    for (const [answers, code] of [
      [{ nothing: "x" }, "unknown"],
      [{ pick: ["maybe"] }, "bad_option"],
      [{ pick: ["yes", "no"] }, "too_many"],
      [{ why: ["x"] }, "wrong_type"],
      [{ why: "a\u0000b" }, "wrong_type"],
    ] as const) {
      const r = await save(2, answers);
      assert.deepEqual(r.ok === false && r.problems?.map((p) => p.code), [code]);
    }
    assert.deepEqual((await save(2, "text")), { ok: false, error: "invalid_answers", problems: [{ block: "", code: "wrong_type" }] });
    assert.equal((await attemptsOf(c, her))[0].revision, 2);
    assert.equal((await save(2, { why: "x".repeat(20000) })).ok, true);
    assert.equal((await attemptsOf(c, her))[0].answers.why.length, 20000);

    // Sixty full answers are more than one draft holds.
    const activity = await x.activity("submit");
    const ids = Array.from({ length: 60 }, (_, i) => `q-${i}`);
    const big = { schema: 1, title: { en: "Invented large" }, purpose: { en: "Invented." }, parts: [{ id: "only", title: { en: "Only" }, blocks: ids.map((id) => ({ id, type: "longText", label: { en: "Write" }, required: false })) }] };
    const version = await x.version(activity, { definition: big });
    const { assignment } = await x.release(activity, version, "submit");
    const full = (from: number, to: number) => Object.fromEntries(ids.slice(from, to).map((id) => [id, "y".repeat(20000)]));
    const put = async (baseRevision: number, answers: unknown) => saveAnswers(db, her.user, { activityId: activity, versionId: version, baseRevision, answers, base: await shown(c, her, { assignment }) });
    assert.deepEqual(await put(0, full(0, 60)), { ok: false, error: "too_large" });
    assert.equal((await put(0, full(0, 40))).ok, true);
    assert.deepEqual(await put(1, full(40, 60)), { ok: false, error: "too_large" }, "too large together");
    const { rows } = await c.query(`SELECT revision, (SELECT count(*)::int FROM jsonb_object_keys(answers)) AS n FROM assignment_submissions s JOIN workbook_releases r ON r.assignment_id = s.assignment_id WHERE r.activity_id = $1`, [activity]);
    assert.deepEqual(rows, [{ revision: 1, n: 40 }]);
  });
});

test("mark as done: every counted part, once; an activity that hands in takes no 'done', and one that does not takes no answers", { skip }, async () => {
  await inWorld("wbd-confirm", async (x, db, c) => {
    const { finishConfirm, saveAnswers, openActivity } = await lib();
    const activity = await x.activity("confirm");
    const reading = {
      schema: 1,
      title: { en: "Invented reading" },
      purpose: { en: "Invented." },
      parts: [
        { id: "one", title: { en: "One" }, blocks: [{ id: "intro", type: "text", body: { en: "Invented." } }, { id: "seen", type: "acknowledge", label: { en: "Read" }, required: true }] },
        { id: "two", title: { en: "Two" }, blocks: [{ id: "more", type: "text", body: { en: "Invented." } }, { id: "mine", type: "note", label: { en: "For yourself" } }] },
      ],
    };
    const version = await x.version(activity, { definition: reading });
    await x.release(activity, version, "confirm");
    const her = await x.person("her");

    const early = await finishConfirm(db, her.user, activity, { versionId: version });
    assert.deepEqual(early, { ok: false, error: "invalid_answers", problems: [{ block: "one", code: "required" }] });
    assert.deepEqual(await progressOf(c, her), [], "a refusal starts nothing");
    assert.deepEqual(await saveAnswers(db, her.user, { activityId: activity, versionId: version, baseRevision: 0, base: {}, answers: { why: "x" } }), { ok: false, error: "invalid_answers", problems: [{ block: "why", code: "unknown" }] });

    assert.equal((await saveAnswers(db, her.user, { activityId: activity, versionId: version, baseRevision: 0, answers: {}, parts: ["one", "seen"] })).ok, true);
    const done = await finishConfirm(db, her.user, activity, { versionId: version });
    assert.deepEqual(done.ok && done.parts, ["one", "seen", "two"], "the tap passes the last part");
    assert.deepEqual(await progressOf(c, her), [{ revision: 3, parts: ["one", "seen", "two"], resume: {}, done: true, started: true, version }]);
    const stamp = async () => (await c.query(`SELECT done_at, revision FROM workbook_progress WHERE enrolment_id = $1`, [her.enrolment])).rows[0];
    const before = await stamp();
    assert.equal((await finishConfirm(db, her.user, activity, { versionId: version })).ok, true);
    assert.deepEqual(await stamp(), before);

    // Two taps at once, on two connections.
    const twice = await x.person("twice");
    await x.start(twice, { activity, version } as Workbook, { parts: JSON.stringify(["one", "seen"]) });
    const [t1, t2] = await queued(
      c,
      (q) => q.query(`SELECT 1 FROM workbook_progress WHERE enrolment_id = $1 FOR UPDATE`, [twice.enrolment]),
      (d) => finishConfirm(d, twice.user, activity, { versionId: version }),
      (d) => finishConfirm(d, twice.user, activity, { versionId: version }),
    );
    assert.deepEqual([t1.ok, t2.ok], [true, true]);
    assert.equal((await progressOf(c, twice))[0].revision, 2);

    // Done stays done after her enrolment ends; someone who was not done cannot become it.
    await x.setStatus(her, "completed");
    assert.equal((await finishConfirm(db, her.user, activity, { versionId: version })).ok, true);
    assert.equal((await openActivity(db, her.user, activity, { versionId: version })).ok, false);

    const w = await x.workbook("submit");
    assert.deepEqual(await finishConfirm(db, twice.user, w.activity, { versionId: w.version }), { ok: false, error: "forbidden" });

    // Exempted before she started: starting keeps the exemption and records the start.
    const excused = await x.person("excused");
    await x.insert("workbook_progress", { programme_id: ASCEND, enrolment_id: excused.enrolment, activity_id: w.activity, exempt_at: new Date().toISOString(), exempt_by_user_id: x.admin, exempt_reason: "Invented" });
    assert.equal((await openActivity(db, excused.user, w.activity, { versionId: w.version })).ok, true);
    assert.deepEqual((await progressOf(c, excused)).map((r) => [r.started, r.version, r.revision]), [[true, w.version, 2]]);
  });
});

test("1: base is required with answers, and the revision alone overwrites nothing, across attempts", { skip }, async () => {
  await inWorld("wbd-base", async (x, db, c) => {
    const { openActivity, saveAnswers } = await lib();
    const w = await x.workbook("approve");
    const her = await x.person("her");
    const save = (input: Record<string, unknown>) => saveAnswers(db, her.user, { activityId: w.activity, versionId: w.version, baseRevision: 0, ...input } as never);

    assert.deepEqual(await save({ answers: { why: "No base" } }), { ok: false, error: "invalid_answers" });
    assert.deepEqual(await save({ answers: { why: "No base" }, base: null }), { ok: false, error: "invalid_answers" });
    assert.deepEqual(await progressOf(c, her), [], "nothing started by a refused request");
    assert.equal((await save({ answers: {}, parts: ["start"] })).ok, true, "ticks alone need none");

    // The phone holds attempt 1 at revision 1. The work is sent back, and the tablet writes attempt 2.
    const phone = await save({ answers: { why: "first words" }, base: {} });
    assert.deepEqual(phone.ok && [phone.attempt, phone.revision], [1, 1]);
    const { rows } = await c.query(`SELECT id FROM assignment_submissions WHERE enrolment_id = $1`, [her.enrolment]);
    await x.submit(her, rows[0].id);
    await c.query(`UPDATE assignment_submissions SET status = 'changes_requested', decided_at = now() WHERE id = $1`, [rows[0].id]);
    const tablet = await openActivity(db, her.user, w.activity, { versionId: w.version });
    assert.deepEqual(tablet.ok && [tablet.attempt, tablet.revision], [2, 1]);
    await c.query(`UPDATE assignment_submissions SET answers = '{"why":"TABLET better words"}', revision = 2 WHERE enrolment_id = $1 AND attempt = 2`, [her.enrolment]);

    for (const [baseRevision, base] of [[1, { why: "first words" }], [1, {}], [2, {}]] as const) {
      const late = await save({ baseRevision, base, answers: { why: "phone old words" } });
      assert.deepEqual(late.ok === false && [late.error, late.conflicts, late.attempt, late.answers!.why], ["revision_conflict", ["why"], 2, "TABLET better words"], JSON.stringify(base));
    }
    assert.equal((await attemptsOf(c, her))[1].answers.why, "TABLET better words");
    assert.deepEqual((await copiesOf(c, her)).map((r) => r.payload), [{ why: "phone old words" }]);
    // What she saw decides, not the number.
    const right = await save({ baseRevision: 0, base: { why: "TABLET better words" }, answers: { why: "agreed" } });
    assert.equal(right.ok, true);
  });
});

test("2: every write names the version she was looking at; text written for another is kept beside that version", { skip }, async () => {
  await inWorld("wbd-version", async (x, db, c) => {
    const { openActivity, saveAnswers, finishConfirm } = await lib();
    const w = await x.workbook("submit");
    const [her, other] = [await x.person("her"), await x.person("other")];
    const without = definition([], "Invented second");
    without.parts[1]!.blocks = without.parts[1]!.blocks.filter((b) => b.id !== "why");
    const v2 = await x.version(w.activity, { definition: without });
    await c.query(`UPDATE workbook_releases SET version_id = $2 WHERE id = $1`, [w.release, v2]);
    const draftVersion = await x.version(w.activity, { publish: false });
    const elsewhere = await x.workbook("submit");

    assert.deepEqual(await openActivity(db, her.user, w.activity, { versionId: w.version }), { ok: false, error: "version_unknown" });
    assert.deepEqual(await progressOf(c, her), []);

    // Her page shows version 1, and she types into a question version 2 has not.
    const save = (versionId: unknown, answers: Record<string, unknown>) => saveAnswers(db, her.user, { activityId: w.activity, versionId, baseRevision: 0, base: {}, answers } as never);
    assert.deepEqual(await save(w.version, { why: "Long text for version 1", pick: ["yes"] }), { ok: false, error: "version_unknown" });
    assert.deepEqual(await save(w.version, { why: "Long text for version 1", pick: ["yes"] }), { ok: false, error: "version_unknown" });
    assert.deepEqual(await attemptsOf(c, her), []);
    assert.deepEqual(await progressOf(c, her), []);
    assert.deepEqual((await copiesOf(c, her)).map((r) => [r.reason, r.kind, r.payload, r.version]), [["version_move", "answers", { pick: ["yes"], why: "Long text for version 1" }, w.version]]);

    // Not a published version of this activity: nothing to keep it beside.
    for (const versionId of [draftVersion, elsewhere.version, randomUUID(), "nonsense", undefined, 7]) {
      assert.deepEqual(await save(versionId, { why: "Nowhere" }), { ok: false, error: "version_unknown" }, String(versionId));
    }
    // Answers the version they were written for would not take are not kept either.
    assert.deepEqual(await save(w.version, { nothing: "x" }), { ok: false, error: "invalid_answers", problems: [{ block: "nothing", code: "unknown" }] });
    assert.equal((await copiesOf(c, her)).length, 1);
    // On the right version it goes in.
    assert.equal((await save(v2, { pick: ["no"] })).ok, true);
    assert.equal((await attemptsOf(c, her))[0].version, v2);

    // A draft keeps her on its version.
    await x.start(other, w);
    await x.draft(other, w, { why: "On version 1" });
    const late = await saveAnswers(db, other.user, { activityId: w.activity, versionId: v2, baseRevision: 0, base: {}, answers: { pick: ["yes"] } });
    assert.deepEqual(late, { ok: false, error: "version_unknown" });
    assert.deepEqual((await copiesOf(c, other)).map((r) => [r.payload, r.version]), [[{ pick: ["yes"] }, v2]]);

    // "Mark as done" from an old page records nothing.
    const reading = (text: string) => ({ schema: 1, title: { en: "Invented" }, purpose: { en: "Invented." }, parts: [{ id: "only", title: { en: "Only" }, blocks: [{ id: "intro", type: "text", body: { en: text } }] }] });
    const activity = await x.activity("confirm");
    const c1 = await x.version(activity, { definition: reading("one") });
    const { release } = await x.release(activity, c1, "confirm");
    const c2 = await x.version(activity, { definition: reading("two") });
    await c.query(`UPDATE workbook_releases SET version_id = $2 WHERE id = $1`, [release, c2]);
    const fresh = await x.person("fresh");
    assert.deepEqual(await finishConfirm(db, fresh.user, activity, { versionId: c1 }), { ok: false, error: "version_unknown" });
    assert.deepEqual(await progressOf(c, fresh), []);
    assert.equal((await finishConfirm(db, fresh.user, activity, { versionId: c2 })).ok, true);
    assert.deepEqual(await finishConfirm(db, fresh.user, activity, { versionId: c1 }), { ok: false, error: "version_unknown" });
  });
});

/** Takes the release "alone", as whoever changes it does, and stops it. */
const stopper = async (w: Workbook, x: World, client: Client) => {
  const { releaseTurn } = await lib();
  await client.query("BEGIN");
  await releaseTurn(drizzle(client) as never, w.release, "alone");
  await x.stop(w, client);
  await client.query("COMMIT");
};

test("3: a change to the release waits only for the savers that came before it", { skip }, async () => {
  await inWorld("wbd-turn", async (x, _db, c) => {
    const { saveAnswers } = await lib();
    const w = await x.workbook("submit");
    const [first, later] = [await x.person("first"), await x.person("later")];
    const [blocker, a, s, b] = [await connect(), await connect(), await connect(), await connect()];
    const save = (client: Client, p: Person) => saveAnswers(drizzle(client) as unknown as Db, p.user, { activityId: w.activity, versionId: w.version, baseRevision: 0, base: {}, answers: { why: p.name } });
    try {
      await blocker.query("BEGIN");
      await blocker.query(...(taskLock(w, first) as unknown as [string, unknown[]]));
      const one = save(a, first);
      one.catch(() => undefined);
      await waiting(c, a);
      const change = stopper(w, x, s);
      change.catch(() => undefined);
      await waiting(c, s);
      const two = save(b, later);
      two.catch(() => undefined);
      await waiting(c, b);
      await blocker.query("COMMIT");
      assert.equal((await one).ok, true, "she was there before the change");
      await change;
      const result = await two;
      assert.equal(result.ok === false && result.error, "closed", JSON.stringify(result));
    } finally {
      await Promise.all([blocker.end(), a.end(), s.end(), b.end()]);
    }
  });
});

test("6: the release is held while she finishes, and two first taps at once are one", { skip }, async () => {
  await inWorld("wbd-held", async (x, _db, c) => {
    const { finishConfirm } = await lib();
    const reading = { schema: 1, title: { en: "Invented" }, purpose: { en: "Invented." }, parts: [{ id: "only", title: { en: "Only" }, blocks: [{ id: "intro", type: "text", body: { en: "Invented." } }] }] };
    const activity = await x.activity("confirm");
    const version = await x.version(activity, { definition: reading });
    const { release } = await x.release(activity, version, "confirm");

    // A change to the release that takes no turn still waits for a write that has looked at it.
    const her = await x.person("her");
    await x.start(her, { activity, version } as Workbook);
    const [done] = await queued(
      c,
      (q) => q.query(`SELECT 1 FROM workbook_progress WHERE enrolment_id = $1 FOR UPDATE`, [her.enrolment]),
      (db) => finishConfirm(db, her.user, activity, { versionId: version }),
      (_db, other) => other.query(`UPDATE workbook_releases SET position = position + 1 WHERE id = $1`, [release]),
    );
    assert.equal(done.ok, true);

    // Neither tap finds a row when it looks; the second one meets the first one's when it writes.
    const twice = await x.person("twice");
    const [one, two] = await queued(
      c,
      (q) => q.query(`INSERT INTO workbook_progress (programme_id, enrolment_id, activity_id, version_id, started_at) VALUES ($1, $2, $3, $4, now())`, [ASCEND, twice.enrolment, activity, version]),
      (db) => finishConfirm(db, twice.user, activity, { versionId: version }),
      (db) => finishConfirm(db, twice.user, activity, { versionId: version }),
      "ROLLBACK",
    );
    assert.deepEqual([one.ok, two.ok], [true, true], JSON.stringify([one, two]));
    assert.equal((await progressOf(c, twice))[0].done, true);
  });
});

test("7: typed while the enrolment ends: kept, unless she was withdrawn", { skip }, async () => {
  await inWorld("wbd-ended", async (x, db, c) => {
    const { saveAnswers } = await lib();
    const w = await x.workbook("submit");
    const save = (on: Db, p: Person) => saveAnswers(on, p.user, { activityId: w.activity, versionId: w.version, baseRevision: 1, base: {}, answers: { why: "Typed as it ended" } });
    for (const status of ["completed", "not_completed", "withdrawn"] as const) {
      const kept = status === "withdrawn" ? [] : [{ why: "Typed as it ended" }];
      for (const during of [false, true]) {
        const label = `${status}, while waiting ${during}`;
        const her = await x.person(`${status}-${during}`);
        await x.start(her, w);
        await x.draft(her, w, { pick: ["yes"] }, { revision: 1 });
        let result;
        if (!during) {
          await x.setStatus(her, status);
          result = await save(db, her);
        } else {
          const [blocker, a] = [await connect(), await connect()];
          try {
            await blocker.query("BEGIN");
            await x.setStatus(her, status, blocker);
            const saving = save(drizzle(a) as unknown as Db, her);
            saving.catch(() => undefined);
            await waiting(c, a);
            await blocker.query("COMMIT");
            result = await saving;
          } finally {
            await Promise.all([blocker.end(), a.end()]);
          }
        }
        assert.equal(result.ok === false && result.error, "enrolment_closed", `${label}: ${JSON.stringify(result)}`);
        assert.deepEqual((await copiesOf(c, her)).map((r) => r.payload), kept, label);
        assert.deepEqual((await attemptsOf(c, her))[0].answers, { pick: ["yes"] }, label);
      }
    }
  });
});

test("9: a move to another cohort while a save waits: found again, and saved on the new release", { skip }, async () => {
  await inWorld("wbd-moved", async (x, _db, c) => {
    const { saveAnswers, releaseTurn } = await lib();
    const w = await richWorkbook(x);
    const cohort2 = await x.newCohort("moved");
    const second = await x.release(w.activity, w.version, "submit", { cohort: cohort2 });
    // Started, nothing written: the database keeps an enrolment with attempts in its cohort.
    const her = await x.person("her");
    await x.start(her, w);
    const [first, newer, a] = [await connect(), await connect(), await connect()];
    try {
      await first.query("BEGIN");
      await releaseTurn(drizzle(first) as never, w.release, "alone");
      await first.query(`UPDATE programme_enrolments SET cohort_id = $2 WHERE id = $1`, [her.enrolment, cohort2]);
      await newer.query("BEGIN");
      await releaseTurn(drizzle(newer) as never, second.release, "alone");
      const saving = saveAnswers(drizzle(a) as unknown as Db, her.user, { activityId: w.activity, versionId: w.version, baseRevision: 0, base: {}, answers: { more: "After the move" } });
      saving.catch(() => undefined);
      await waiting(c, a);
      await first.query("COMMIT");
      await waiting(c, a); // now for the turn of the release she is on
      await newer.query("COMMIT");
      const result = await saving;
      assert.equal(result.ok, true, JSON.stringify(result));
      const { rows } = await c.query(`SELECT assignment_id, answers FROM assignment_submissions WHERE enrolment_id = $1`, [her.enrolment]);
      assert.deepEqual(rows, [{ assignment_id: second.assignment, answers: { more: "After the move" } }]);
    } finally {
      await Promise.all([first.end(), newer.end(), a.end()]);
    }
  });
});

test("12: an id in capitals is the same id", { skip }, async () => {
  await inWorld("wbd-capitals", async (x, db, c) => {
    const { openActivity, saveAnswers } = await lib();
    const clip = await x.media();
    const w = await richWorkbook(x, "submit", [clip]);
    const her = await x.person("her");
    const ids = { versionId: w.version.toUpperCase(), enrolmentId: her.enrolment.toUpperCase() };
    assert.equal((await openActivity(db, her.user, w.activity.toUpperCase(), ids)).ok, true);
    const saved = await saveAnswers(db, her.user, { activityId: w.activity.toUpperCase(), ...ids, baseRevision: 0, base: {}, answers: { why: "Capitals" }, resume: { video: { [clip.toUpperCase()]: 30 } } });
    assert.deepEqual(saved.ok && [saved.answers, saved.resume], [{ why: "Capitals" }, { video: { [clip]: 30 } }], JSON.stringify(saved));
    assert.equal((await copiesOf(c, her)).length, 0);
  });
});

test("12: the turn on a release is the same turn whatever the case of its id", { skip }, async () => {
  await inWorld("wbd-turncase", async (x) => {
    const { releaseTurn } = await lib();
    const w = await x.workbook("submit");
    const [change, saver] = [await connect(), await connect()];
    try {
      await change.query("BEGIN");
      await releaseTurn(drizzle(change) as never, w.release.toUpperCase(), "alone");
      await saver.query("BEGIN");
      await saver.query(`SET LOCAL lock_timeout = '300ms'`);
      await assert.rejects(
        async () => void (await releaseTurn(drizzle(saver) as never, w.release, "shared")),
        (err: { cause?: { code?: string }; code?: string }) => (err.cause?.code ?? err.code) === "55P03",
        "a saver waits for the change",
      );
      await saver.query("ROLLBACK");
      await change.query("ROLLBACK");
    } finally {
      await Promise.all([change.end(), saver.end()]);
    }
  });
});
