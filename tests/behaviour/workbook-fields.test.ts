// The Phase 4 blocks (CONTRACT_PHASE4.md) through the real libraries, against the real database: tables and short
// answers saved cell by cell, sent, moved to a new version and read back; practice picks in `resume`; publishing and
// releasing. The pure rules are in workbook-rules.test.ts. All text is invented.

import { React, render, withAppRouter, decodeEntities, stubSupabaseServer } from "./_ui.js";
import { signIn, closeAppDb } from "./_server-actions.js";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { connect, needsDatabase, withClient } from "./_harness.js";
import { ASCEND, daysFromNow, workbookWorld, type Person, type Workbook, type DonePolicy } from "./_workbook-world.js";

stubSupabaseServer();
const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const LIB = "../../apps/web/src/lib";
const drafts = () => import("../../apps/web/src/lib/workbook/draft.ts");
const sending = () => import("../../apps/web/src/lib/workbook/submit.ts");
const releasing = () => import("../../apps/web/src/lib/workbook/release.ts");

type World = Awaited<ReturnType<typeof workbookWorld>>;
type Db = Parameters<Awaited<ReturnType<typeof drafts>>["saveAnswers"]>[0];

const inWorld = (label: string, body: (x: World, db: Db, c: Client) => Promise<void>) =>
  withClient(async (c) => {
    const x = await workbookWorld(c, label);
    try {
      await body(x, drizzle(c) as unknown as Db, c);
    } finally {
      await x.finish();
    }
  });

// ---- an invented activity with the new blocks ----------------------------------

const T = (en: string) => ({ en });
const named = (id: string, label: string) => ({ id, label: T(label) });
const yesNo = [named("yes", "Yes"), named("no", "No")];
const item = (id: string) => ({ id, prompt: T(`Invented prompt ${id}`), options: [named("aa", "First"), named("bb", "Second")], correct: ["aa"], explanation: T("Invented because.") });
const practiceBlock = (id: string, items: string[]) => ({ id, type: "practice", label: T("Invented practice"), items: items.map(item) });

type Def = { schema: 1; title: { en: string }; purpose: { en: string }; parts: { id: string; title: { en: string }; blocks: any[] }[] };
const activityOf = (blocks: unknown[]): Def => ({
  schema: 1,
  title: T("Invented table activity"),
  purpose: T("Invented purpose."),
  parts: [{ id: "start", title: T("Start"), blocks }],
});
const tables = () =>
  activityOf([
    { id: "pick", type: "choice", label: T("Pick one"), multiple: false, required: true, options: yesNo },
    { id: "short", type: "shortText", label: T("In a line"), required: true },
    {
      id: "plan",
      type: "rows",
      label: T("Your plan"),
      minRows: 2,
      columns: [named("who", "Who"), named("when", "When")],
      rows: [named("goals", "Goals"), named("roles", "Roles"), named("feedback", "Feedback")],
    },
    { id: "extra", type: "rows", label: T("More ways"), columns: [named("way", "Way")], slots: 3, showIf: { block: "pick", is: ["yes"] } },
    practiceBlock("try-it", ["q1", "q2"]),
  ]);

async function released(x: World, def: unknown = tables(), policy: DonePolicy = "submit", opts: Parameters<World["release"]>[3] = {}): Promise<Workbook> {
  const activity = await x.activity(policy);
  const version = await x.version(activity, { definition: def });
  return { activity, version, cohort: opts.cohort ?? x.cohort, policy, ...(await x.release(activity, version, policy, opts)) };
}
const member = async (x: World, name: string, cohortId?: string) => {
  const p = await x.person(name, cohortId ? { cohortId } : {});
  await x.consent(p);
  return p;
};
const admin = (x: World) => ({ id: x.admin, role: "programme_admin" as const });

const attemptsOf = async (c: Client, p: Person) =>
  (await c.query(`SELECT attempt, status, revision, answers FROM assignment_submissions WHERE enrolment_id = $1 ORDER BY attempt`, [p.enrolment])).rows;
const answersNow = async (c: Client, p: Person) => ((await attemptsOf(c, p)).at(-1)?.answers ?? {}) as Record<string, unknown>;
const progressOf = async (c: Client, p: Person) => (await c.query(`SELECT revision, resume FROM workbook_progress WHERE enrolment_id = $1`, [p.enrolment])).rows[0];
const copiesOf = async (c: Client, p: Person) => (await c.query(`SELECT reason, payload FROM workbook_saved_copies WHERE enrolment_id = $1 ORDER BY created_at, reason`, [p.enrolment])).rows;

/** A save as an up-to-date page sends it: `base` is what the server has. */
async function save(c: Client, db: Db, p: Person, w: Workbook, answers: unknown, more: Record<string, unknown> = {}) {
  const { saveAnswers } = await drafts();
  return saveAnswers(db, p.user, { activityId: w.activity, versionId: w.version, baseRevision: 0, answers, base: await answersNow(c, p), ...more });
}
const send = async (db: Db, p: Person, w: Workbook, revision: number) => {
  const { submitWorkbookAttempt } = await sending();
  return submitWorkbookAttempt(db as never, { id: p.user, role: "member" } as never, { activityId: w.activity, versionId: w.version, submitKey: randomUUID(), attempt: 1, baseRevision: revision });
};

async function waiting(c: Client, client: Client) {
  const pid = (client as unknown as { processID: number }).processID;
  for (const until = Date.now() + 10_000; ; ) {
    if ((await c.query("SELECT cardinality(pg_blocking_pids($1)) AS n", [pid])).rows[0].n > 0) return;
    assert.ok(Date.now() < until, "it waits for the lock");
    await new Promise((r) => setTimeout(r, 20));
  }
}
/** Two devices of hers: both wait behind a lock another connection holds on her enrolment, then go in the order they came. */
async function twoDevices<A, B>(c: Client, p: Person, first: (db: Db) => Promise<A>, second: (db: Db) => Promise<B>) {
  const [blocker, a, b] = [await connect(), await connect(), await connect()];
  try {
    await blocker.query("BEGIN");
    await blocker.query("SELECT id FROM programme_enrolments WHERE id = $1 FOR UPDATE", [p.enrolment]);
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

// ---- cells -----------------------------------------------------------------------

test("a table is saved cell by cell: keys the activity does not have store nothing; two devices with different cells both keep; one cell conflicts", { skip }, () =>
  inWorld("wbf-cells", async (x, db, c) => {
    const w = await released(x);
    const her = await member(x, "her");

    const hostile = JSON.parse(
      '{"__proto__":"a","a.b":"b","a.b.c.d":"c","plan":"d","plan.goals.nope":"e","plan.nope.who":"f","extra.r4.way":"g","extra.r0.way":"h","try-it":"i","constructor":"j"}',
    ) as Record<string, unknown>;
    const refused = await save(c, db, her, w, hostile);
    assert.equal(!refused.ok && refused.error, "invalid_answers");
    assert.deepEqual(!refused.ok && refused.problems?.map((p) => `${p.block}:${p.code}`).sort(), Object.keys(hostile).map((k) => `${k}:unknown`).sort());
    assert.deepEqual(await attemptsOf(c, her), []);

    const first = await save(c, db, her, w, { "plan.goals.who": "Invented A" });
    assert.equal(first.ok, true, JSON.stringify(first));
    const [one, two] = await twoDevices(
      c,
      her,
      (d) => save(c, d, her, w, { "plan.goals.when": "Invented B" }, { base: {} }),
      (d) => save(c, d, her, w, { "plan.roles.who": "Invented C" }, { base: {} }),
    );
    assert.equal(one.ok && two.ok, true, JSON.stringify([one, two]));
    assert.deepEqual(await answersNow(c, her), { "plan.goals.who": "Invented A", "plan.goals.when": "Invented B", "plan.roles.who": "Invented C" });

    const [kept, lost] = await twoDevices(
      c,
      her,
      (d) => save(c, d, her, w, { "plan.feedback.who": "Invented D" }, { base: {} }),
      (d) => save(c, d, her, w, { "plan.feedback.who": "Invented E" }, { base: {} }),
    );
    assert.equal(kept.ok, true);
    assert.deepEqual(!lost.ok && [lost.error, lost.conflicts], ["revision_conflict", ["plan.feedback.who"]]);
    assert.deepEqual(await copiesOf(c, her), [{ reason: "draft_conflict", payload: { "plan.feedback.who": "Invented E" } }]);

    // The same request again after a lost reply changes nothing.
    const before = await attemptsOf(c, her);
    const again = await save(c, db, her, w, { "plan.feedback.who": "Invented D" }, { base: {} });
    assert.equal(again.ok, true, JSON.stringify(again));
    assert.deepEqual(await attemptsOf(c, her), before);
  }));

test("sending: too few rows is refused by the table's name; hidden cells are kept for her; the reviewer reads the cells, and nothing without consent", { skip }, () =>
  inWorld("wbf-send", async (x, db, c) => {
    const w = await released(x);
    const her = await member(x, "her");
    const first = await save(c, db, her, w, { pick: ["yes"], short: "Invented line", "plan.goals.who": "Invented who", "plan.goals.when": "Invented when", "extra.r1.way": "Invented way" });
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.deepEqual(await send(db, her, w, 1), { ok: false, error: "invalid_answers", problems: [{ block: "plan", code: "required" }] });

    const next = await save(c, db, her, w, { "plan.roles.who": "Invented other", pick: ["no"] });
    assert.equal(next.ok && next.revision, 2, JSON.stringify(next));
    const sent = await send(db, her, w, 2);
    assert.equal(sent.ok, true, JSON.stringify(sent));
    const submitted = { pick: ["no"], short: "Invented line", "plan.goals.who": "Invented who", "plan.goals.when": "Invented when", "plan.roles.who": "Invented other" };
    assert.deepEqual(await answersNow(c, her), submitted);
    assert.deepEqual(await copiesOf(c, her), [{ reason: "hidden_answer", payload: { "extra.r1.way": "Invented way" } }]);

    const id = sent.ok ? sent.submissionId : "";
    const { submissionForReview } = await import("../../apps/web/src/lib/programmes/submission.ts");
    const { myAttempt } = await import("../../apps/web/src/lib/programmes/assignments.ts");
    const review = (await submissionForReview(db as never, id))!;
    assert.deepEqual(review.answers, submitted);
    assert.deepEqual(review.version!.parts.flatMap((p) => p.blocks.map((b) => b.id)), ["pick", "short", "plan", "extra"]);
    const mine = (await myAttempt(db as never, her.user, id))!;
    assert.deepEqual(mine.version!.parts.flatMap((p) => p.blocks.map((b) => b.id)), ["pick", "short", "plan", "extra"]);

    // The reviewer's page: every cell she filled, beside its way in words; the table she was not asked is not there.
    const { SubmissionDetail } = await import("../../apps/web/src/components/programmes/SubmissionDetail.tsx");
    const h = await render(withAppRouter(React.createElement(SubmissionDetail as never, { submission: review })));
    const seen = decodeEntities(h.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");
    for (const wanted of ["In a line", "Invented line", "Your plan – Goals – Who", "Invented who", "Your plan – Goals – When", "Your plan – Roles – Who", "Invented other"]) assert.ok(seen.includes(wanted), wanted);
    for (const no of ["More ways", "Invented way", "Feedback", "Invented practice"]) assert.ok(!seen.includes(no), no);
    // A table of one column: its title once, then each filled row.
    const listed = { ...review, answers: { ...review.answers!, pick: ["yes"], "extra.r1.way": "Invented first", "extra.r3.way": "Invented third" } };
    const one = await render(withAppRouter(React.createElement(SubmissionDetail as never, { submission: listed })));
    assert.match(decodeEntities(one.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " "), /More ways Row 1 Invented first Row 3 Invented third/);

    await c.query(`UPDATE consent_documents SET status = 'withdrawn', withdrawn_at = now() WHERE participant_id = $1`, [her.participant]);
    const withheld = (await submissionForReview(db as never, id))!;
    assert.deepEqual([withheld.withheld, withheld.answers, withheld.version, withheld.evidence], [true, null, null, []]);
  }));

// ---- a new version -----------------------------------------------------------------

test("moving to a new version goes cell by cell: what has no place is kept in a saved copy, named as it was asked", { skip }, () =>
  inWorld("wbf-move", async (x, db, c) => {
    const w = await released(x);
    const her = await member(x, "her");
    await save(c, db, her, w, { pick: ["yes"], short: "Invented line", "plan.goals.who": "Invented who", "plan.goals.when": "Invented when", "extra.r1.way": "Invented one", "extra.r3.way": "Invented three" });

    // Version 2: the column "When" is gone, and there are two slots, not three.
    const next = tables();
    next.parts[0]!.blocks[2].columns = [named("who", "Who")];
    next.parts[0]!.blocks[3].slots = 2;
    const version = await x.version(w.activity, { definition: next });
    const { useVersion, moveToNewVersion } = await releasing();
    const used = await useVersion(db as never, admin(x), { releaseId: w.release, versionId: version, apply: true });
    assert.equal(used.ok && used.changed, true, JSON.stringify(used));

    const moved = await moveToNewVersion(db as never, her.user, w.activity, { apply: true, toVersionId: version });
    assert.equal(moved.ok && moved.applied, true, JSON.stringify(moved));
    assert.deepEqual(await answersNow(c, her), { pick: ["yes"], short: "Invented line", "plan.goals.who": "Invented who", "extra.r1.way": "Invented one" });
    assert.deepEqual(await copiesOf(c, her), [{ reason: "version_move", payload: { "plan.goals.when": "Invented when", "extra.r3.way": "Invented three" } }]);

    const { mySavedCopies } = await import("../../apps/web/src/lib/workbook/notes.ts");
    const [copy] = await mySavedCopies(db, her.user);
    assert.deepEqual(copy!.labels["plan.goals.when"], { en: "Your plan – Goals – When" });
    assert.deepEqual(copy!.labels["extra.r3.way"], { en: "More ways – 3 – Way" });
    assert.deepEqual(copy!.options.pick, { yes: { en: "Yes" }, no: { en: "No" } });
  }));

test("a table that turns into another kind of table, or a question of another kind, needs a new id to be published", { skip }, () =>
  inWorld("wbf-meaning", async (x, db) => {
    const w = await released(x);
    const { draftProblems } = await import("../../apps/web/src/lib/workbook/publish.ts");
    const problemsAfter = async (change: (d: Def) => void) => {
      const d = tables();
      change(d);
      await x.version(w.activity, { definition: d, publish: false });
      const r = await draftProblems(db as never, admin(x), { activityId: w.activity });
      await x.c.query(`DELETE FROM workbook_activity_versions WHERE activity_id = $1 AND published_at IS NULL`, [w.activity]);
      assert.equal(r.ok, true, JSON.stringify(r));
      return r.ok ? r.problems : [];
    };
    // A row or a column more, or less, is fine: each cell keeps its own key.
    assert.deepEqual(await problemsAfter((d) => (d.parts[0]!.blocks[2].rows.push(named("vision", "Vision")), void d.parts[0]!.blocks[2].columns.pop())), []);
    assert.deepEqual(
      await problemsAfter((d) => {
        const plan = d.parts[0]!.blocks[2];
        delete plan.rows;
        plan.slots = 3;
      }),
      [{ where: "parts.0.blocks.2.id", code: "changed_question" }],
    );
    assert.deepEqual(await problemsAfter((d) => void (d.parts[0]!.blocks[1].type = "longText")), [{ where: "parts.0.blocks.1.id", code: "changed_question" }]);
    assert.deepEqual(await problemsAfter((d) => void (d.parts[0]!.blocks[4] = { id: "try-it", type: "upload", label: T("Invented") })), [{ where: "parts.0.blocks.4.id", code: "changed_question" }]);
  }));

// ---- publishing and releasing -------------------------------------------------------

test("publishing: a picture and a PDF are media of kind file with their own content type", { skip }, () =>
  inWorld("wbf-media", async (x, db, c) => {
    const stored = async (mime: string, rights = "approved") => {
      const file = await x.f.row("files", { bucket: "pdfs", object_key: `test/${x.t}/${randomUUID()}`, mime_type: mime, kind: mime === "application/pdf" ? "pdf" : "attachment", status: "stored", owner_user_id: x.admin });
      return x.media({ kind: "file", file_id: file, rights_status: rights });
    };
    const [png, pdf, pending] = [await stored("image/png"), await stored("application/pdf"), await stored("image/png", "pending")];
    const { draftProblems, publishVersion } = await import("../../apps/web/src/lib/workbook/publish.ts");
    const { activityView } = await import("../../apps/web/src/lib/workbook/admin-view.ts");
    const withMedia = (picture: string, paper: string) =>
      activityOf([
        { id: "drawing", type: "image", mediaId: picture, alt: T("Invented picture") },
        { id: "sheet", type: "file", mediaId: paper, title: T("Invented sheet") },
      ]);
    const activity = await x.activity("confirm");
    await x.version(activity, { definition: withMedia(png, pdf), publish: false });
    const problems = async (def: unknown) => {
      await c.query(`UPDATE workbook_activity_versions SET definition = $2 WHERE activity_id = $1 AND published_at IS NULL`, [activity, JSON.stringify(def)]);
      const r = await draftProblems(db as never, admin(x), { activityId: activity });
      assert.equal(r.ok, true, JSON.stringify(r));
      return r.ok ? r.problems : [];
    };
    assert.deepEqual(await problems(withMedia(pdf, png)), [
      { where: "parts.0.blocks.0.mediaId", code: "media_wrong_kind" },
      { where: "parts.0.blocks.1.mediaId", code: "media_wrong_kind" },
    ]);
    assert.deepEqual(await problems(withMedia(pending, pdf)), [{ where: "parts.0.blocks.0.mediaId", code: "media_not_approved" }]);
    assert.deepEqual(await problems(withMedia(png, pdf)), []);
    const view = (await activityView(db as never, activity))!;
    const published = await publishVersion(db as never, admin(x), { activityId: activity, seen: view.seen! });
    assert.equal(published.ok && published.changed, true, JSON.stringify(published));
  }));

test("releasing: tables and short answers are handed in, never just marked done; files need a task", { skip }, () =>
  inWorld("wbf-release", async (x, db) => {
    const { releaseActivity } = await releasing();
    const tryRelease = async (def: unknown, donePolicy: DonePolicy) => {
      const activity = await x.activity(donePolicy);
      const versionId = await x.version(activity, { definition: def });
      const r = await releaseActivity(db as never, admin(x), { activityId: activity, cohortId: x.cohort, versionId, required: true, donePolicy, reason: "Invented reason" });
      return r.ok ? "ok" : r.error;
    };
    const short = activityOf([{ id: "short", type: "shortText", label: T("In a line"), required: false }]);
    const table = activityOf([{ id: "list", type: "rows", label: T("List"), columns: [named("way", "Way")], slots: 2 }]);
    for (const def of [short, table]) {
      assert.equal(await tryRelease(def, "confirm"), "has_questions");
      assert.equal(await tryRelease(def, "submit"), "ok");
    }
    const filesOnly = activityOf([{ id: "drawing", type: "upload", label: T("Invented drawing") }]);
    assert.equal(await tryRelease(filesOnly, "confirm"), "has_questions");
    assert.equal(await tryRelease(filesOnly, "approve"), "no_questions");
    assert.equal(await tryRelease(activityOf([practiceBlock("try-it", ["q1"])]), "confirm"), "ok");
  }));

// ---- practice --------------------------------------------------------------------

const picks = (items: Record<string, unknown>, block = "try-it") => ({ resume: { practice: { [block]: items } } });
const picked = async (c: Client, p: Person) => ((await progressOf(c, p))?.resume as { practice?: unknown } | undefined)?.practice;

test("practice picks: only ids of the definition, the last one wins item by item, a repeat writes nothing", { skip }, () =>
  inWorld("wbf-practice", async (x, db, c) => {
    const w = await released(x);
    const her = await member(x, "her");
    const hostile = JSON.parse('{"try-it":{"q1":"aa","q2":"zz","q9":"aa","__proto__":"aa","constructor":"aa"},"plan":{"q1":"aa"},"nope":{"q1":"aa"},"__proto__":{"q1":"aa"},"constructor":{"q1":"aa"}}');
    const first = await save(c, db, her, w, {}, { resume: { part: "start", practice: hostile } });
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.deepEqual(await picked(c, her), { "try-it": { q1: "aa" } });
    assert.deepEqual(first.ok && first.resume, { part: "start", practice: { "try-it": { q1: "aa" } } });
    assert.deepEqual(await attemptsOf(c, her), [], "a pick is not an answer");

    for (const bad of [4, "x", [], { "try-it": "aa" }, { "try-it": ["aa"] }, { "try-it": { q1: 1 } }, { "try-it": { q1: null } }]) {
      const r = await save(c, db, her, w, {}, { resume: { practice: bad } });
      assert.equal(!r.ok && r.error, "invalid_answers", JSON.stringify(bad));
    }

    await save(c, db, her, w, {}, picks({ q1: "bb" }));
    await save(c, db, her, w, {}, picks({ q2: "aa" }));
    assert.deepEqual(await picked(c, her), { "try-it": { q1: "bb", q2: "aa" } });
    const before = await progressOf(c, her);
    await save(c, db, her, w, {}, picks({ q2: "aa" }));
    assert.deepEqual(await progressOf(c, her), before);
    // A page that knows nothing of practice leaves the picks alone.
    await save(c, db, her, w, {}, { resume: { part: "start" } });
    assert.deepEqual(await picked(c, her), { "try-it": { q1: "bb", q2: "aa" } });

    const [one, two] = await twoDevices(
      c,
      her,
      (d) => save(c, d, her, w, {}, picks({ q1: "aa" })),
      (d) => save(c, d, her, w, {}, picks({ q2: "bb" })),
    );
    assert.equal(one.ok && two.ok, true, JSON.stringify([one, two]));
    assert.deepEqual(await picked(c, her), { "try-it": { q1: "aa", q2: "bb" } });
  }));

test("practice picks: not on a closed activity or an ended enrolment, and in no staff read", { skip }, () =>
  inWorld("wbf-closed", async (x, db, c) => {
    const w = await released(x);
    const her = await member(x, "her");
    const gone = await member(x, "gone");
    await save(c, db, her, w, { pick: ["no"], short: "Invented line", "plan.goals.who": "a", "plan.roles.who": "b" }, picks({ q1: "bb" }));
    const sent = await send(db, her, w, 1);
    assert.equal(sent.ok, true, JSON.stringify(sent));

    const { submissionForReview } = await import("../../apps/web/src/lib/programmes/submission.ts");
    const { progressRows, progressFilter } = await import("../../apps/web/src/lib/workbook/metrics.ts");
    const staff = JSON.stringify([await submissionForReview(db as never, sent.ok ? sent.submissionId : ""), await progressRows(db as never, progressFilter({ cohort: x.cohort }).filter)]);
    assert.ok(staff.includes("Invented line"), "the staff reads were read");
    assert.ok(!staff.includes("practice") && !staff.includes("try-it"), staff);

    await save(c, db, gone, w, {}, picks({ q1: "bb" }));
    await x.setStatus(gone, "withdrawn");
    const withdrawn = await save(c, db, gone, w, {}, picks({ q1: "aa" }));
    assert.equal(!withdrawn.ok && withdrawn.error, "enrolment_closed");
    assert.deepEqual(await picked(c, gone), { "try-it": { q1: "bb" } });

    const late = await member(x, "late");
    await x.stop(w);
    const stopped = await save(c, db, late, w, {}, picks({ q1: "aa" }));
    assert.equal(stopped.ok, false, JSON.stringify(stopped));
    assert.equal(await progressOf(c, late), undefined);
  }));

test("practice picks have a size limit: what would not fit is left out, and the rest of the save stands", { skip }, () =>
  inWorld("wbf-size", async (x, db, c) => {
    // Invented ids as long as ids may be: 40 blocks of 12 items are more than the limit, one block is far under it.
    const long = (prefix: string, n: number) => `${prefix}-${String(n).padStart(3, "0")}-${"x".repeat(30)}`;
    const items = Array.from({ length: 12 }, (_, i) => long("item", i));
    const blocks = Array.from({ length: 40 }, (_, i) => long("block", i));
    const choose = long("pick", 0);
    const longOptions = (id: string) => ({ ...practiceBlock(id, []), items: items.map((i) => ({ id: i, prompt: T("Invented"), options: [named(choose, "Only")] })) });
    const def = activityOf([{ id: "why", type: "longText", label: T("Say why"), required: false }, ...blocks.map(longOptions)]);
    const w = await released(x, def);
    const her = await member(x, "her");
    const all = (ids: string[]) => Object.fromEntries(ids.map((b) => [b, Object.fromEntries(items.map((i) => [i, choose]))]));

    await save(c, db, her, w, {}, { resume: { practice: all(blocks.slice(0, 1)) } });
    const r = await save(c, db, her, w, { why: "Invented" }, { resume: { part: "start", practice: all(blocks) } });
    assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300));
    assert.deepEqual(await answersNow(c, her), { why: "Invented" });
    const { resume } = await progressOf(c, her);
    assert.deepEqual(resume, { part: "start", practice: all(blocks.slice(0, 1)) });
  }));

// ---- what a summary and a withdrawn participant see -------------------------------

test("the style summary counts choice questions only: no table or short answer enters it", { skip }, () =>
  inWorld("wbf-summary", async (x, db, c) => {
    const cohort = await x.newCohort("sum");
    const due = new Date(Date.now() - 2 * 86_400_000 + 330 * 60_000).toISOString().slice(0, 10);
    const w = await released(x, tables(), "submit", { cohort, opensAt: daysFromNow(-20), dueOn: due });
    for (let i = 0; i < 6; i++) {
      const p = await member(x, `s${i}`, cohort);
      const id = await x.draft(p, w, { pick: [i < 5 ? "yes" : "no"], short: "Invented same", "plan.goals.who": "Invented same" });
      await c.query(`UPDATE assignment_submissions SET status = 'submitted', submitted_at = $2, submitted_by_user_id = $3, submit_key = $4 WHERE id = $1`, [id, daysFromNow(-5), p.user, randomUUID()]);
    }
    const { styleSummary } = await import("../../apps/web/src/lib/workbook/metrics.ts");
    const summary = await styleSummary(db as never, { cohortId: cohort, activityId: w.activity });
    assert.deepEqual([summary.status, summary.questions.map((q) => q.blockId)], ["ok", ["pick"]]);
  }));

test("her own work after withdrawal still has the tables and short answers, named; the content stays behind", { skip }, () =>
  inWorld("wbf-own", async (x, db, c) => {
    const w = await released(x);
    const her = await member(x, "her");
    await save(c, db, her, w, { short: "Invented line", "plan.goals.who": "Invented who" });
    await x.setStatus(her, "withdrawn");
    const { workbookAccess } = await import(`${LIB}/workbook/access.ts`);
    const own = await workbookAccess(db, her.user, w.activity);
    assert.deepEqual([own.mode, own.version.definition.parts[0].blocks.map((b: { id: string }) => b.id)], ["own", ["pick", "short", "plan", "extra"]]);

    const { module, activity } = (await c.query(`SELECT m.code AS module, a.code AS activity FROM workbook_activities a JOIN workbook_modules m ON m.id = a.module_id WHERE a.id = $1`, [w.activity])).rows[0];
    signIn({ id: her.user, role: "member" });
    const { default: Page } = await import("../../apps/web/src/app/(authenticated)/programmes/learn/[module]/[activity]/page.tsx");
    const h = await render(withAppRouter(await Page({ params: Promise.resolve({ module, activity }), searchParams: Promise.resolve({}) })));
    signIn(null);
    const seen = decodeEntities(h.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");
    for (const wanted of ["In a line", "Invented line", "Your plan – Goals – Who", "Invented who"]) assert.ok(seen.includes(wanted), wanted);
  }));

// ---- nothing crashes before the screens of the new blocks exist --------------------

test("the player and its check view take every new block; a table's filled cells are listed by their way in words", { skip }, async () => {
  const { Player } = await import("../../apps/web/src/components/workbook/Player.tsx");
  const { parseActivity } = await import("../../packages/shared/src/workbook/index.ts");
  const media = randomUUID();
  const def = tables();
  def.parts[0]!.blocks.push(
    { id: "in-class", type: "classActivity", title: T("Class"), steps: [{ id: "one", text: T("Step") }] },
    { id: "shape", type: "diagram", title: T("Shape"), levels: [{ boxes: [T("a")] }, { boxes: [T("b")] }], explanation: T("Words") },
    { id: "drawing", type: "image", mediaId: media, alt: T("Picture") },
    { id: "sheet", type: "file", mediaId: media, title: T("Sheet") },
    { id: "film", type: "link", url: "https://example.org/x", title: T("Film"), source: T("Source") },
    { id: "photo", type: "upload", label: T("Photo") },
  );
  const parsed = parseActivity(def);
  assert.equal(parsed.ok, true, parsed.ok ? "" : JSON.stringify(parsed.problems));
  const answers = { pick: ["yes"], "plan.roles.when": "Invented when", "extra.r2.way": "Invented way" };
  const screen = async (part: string) => {
    const h = await render(
      withAppRouter(
        React.createElement(Player as never, {
          userId: "user-1", activityId: "activity-1", enrolmentId: "enrolment-1", versionId: "version-1", definition: def, locale: "en",
          editAnswers: true, editNotes: true, policy: "submit", consentMissing: false, notes: [], media: {}, backHref: "/programmes/learn",
          initial: { answers, parts: [], part, attempt: 1, revision: 1 },
        }),
      ),
    );
    return decodeEntities(h.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");
  };
  assert.match(await screen("start"), /Pick one/);
  const seen = await screen("check");
  for (const wanted of ["Your plan – Roles – When", "Invented when", "More ways Row 2 Invented way", "In a line"]) assert.ok(seen.includes(wanted), wanted);
  assert.ok(!seen.includes("Your plan – Goals – Who"), "an empty cell has no line of its own");
});
