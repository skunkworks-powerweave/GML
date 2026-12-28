// Sending ASCEND workbook work (spec 174; plan E3, acceptance S1-S6 and
// S9-S14), against the real database. A page saves and then submits, so these do
// too. S7 and S8, the old routes, are in workbook-old-routes.test.ts. All text
// is invented.

import "./_ui.js";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { connect, needsDatabase, withClient } from "./_harness.js";
import { closeAppDb } from "./_server-actions.js";
import { withRowFault } from "./_fake_gotrue.js";
import { ASCEND, beforeTheRule, daysFromNow, definition, workbookWorld, type Person, type Workbook } from "./_workbook-world.js";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const lib = () => import("../../apps/web/src/lib/workbook/submit.ts");
const drafts = () => import("../../apps/web/src/lib/workbook/draft.ts");

type World = Awaited<ReturnType<typeof workbookWorld>>;
type Db = Parameters<Awaited<ReturnType<typeof lib>>["submitWorkbookAttempt"]>[0];

const inWorld = (label: string, body: (x: World, db: Db, c: Client) => Promise<void>) =>
  withClient(async (c) => {
    const x = await workbookWorld(c, label);
    try {
      await body(x, drizzle(c) as unknown as Db, c);
    } finally {
      await x.finish();
    }
  });

/** The world's two questions, and a third one asked only after "yes". */
const branching = () => {
  const d = definition();
  d.parts[1]!.blocks.push({ id: "detail", type: "longText", label: { en: "Tell more" }, required: true, showIf: { block: "pick", is: ["yes"] } } as never);
  return d;
};
async function released(x: World, policy: "submit" | "approve" = "submit", opts: Parameters<World["release"]>[3] = {}, def: unknown = branching()): Promise<Workbook> {
  const activity = await x.activity(policy);
  const version = await x.version(activity, { definition: def });
  return { activity, version, cohort: x.cohort, policy, ...(await x.release(activity, version, policy, opts)) };
}

/** A participant of the cohort with her consent on file. */
const member = async (x: World, name: string) => {
  const p = await x.person(name);
  await x.consent(p);
  return p;
};

const save = async (db: Db, p: Person, w: Workbook, answers: Record<string, unknown>, baseRevision: number, base: Record<string, unknown>) =>
  (await drafts()).saveAnswers(db as never, p.user, { activityId: w.activity, versionId: w.version, baseRevision, answers, base } as never);
/** Her draft, saved as a page saves it; `base` is what she saw for the questions she changes. Returns the revision it is now at. */
async function saved(db: Db, p: Person, w: Workbook, answers: Record<string, unknown>, baseRevision = 0, base: Record<string, unknown> = {}) {
  const r = await save(db, p, w, answers, baseRevision, base);
  assert.ok(r.ok, JSON.stringify(r));
  return r.revision;
}
/** What she last saw: the words every `FILLED` draft holds. */
const SEEN = { why: "Invented reason" };
const FILLED = { pick: ["no"], why: "Invented reason" };

type More = Partial<{ submitKey: string; versionId: string; attempt: number; enrolmentId: string; shown: unknown }>;
/** "Send", from a screen showing the first attempt on the released version unless said otherwise. */
const send = async (db: Db, p: Person, w: Workbook, baseRevision: number, more: More = {}) =>
  (await lib()).submitWorkbookAttempt(db, { id: p.user, role: "member" }, { activityId: w.activity, submitKey: randomUUID(), versionId: w.version, attempt: 1, baseRevision, ...more });
const unanswered = (...blocks: string[]) => ({ ok: false, error: "invalid_answers", problems: blocks.map((block) => ({ block, code: "required" })) });

const attempts = async (c: Client, p: Person, w: Workbook) =>
  (
    await c.query(
      `SELECT id, status, revision, answers, submit_key AS key, submitted_by_user_id AS by, submitted_at IS NOT NULL AS sent
         FROM assignment_submissions WHERE enrolment_id = $1 AND assignment_id = $2 ORDER BY attempt`,
      [p.enrolment, w.assignment],
    )
  ).rows;
const copies = async (c: Client, p: Person, w: Workbook) =>
  (await c.query(`SELECT reason, payload FROM workbook_saved_copies WHERE enrolment_id = $1 AND activity_id = $2 ORDER BY reason, payload::text`, [p.enrolment, w.activity])).rows;
/** What a submission leaves beside the attempt: the request, the audit rows, the notices. */
const traces = async (c: Client, attempt: string) =>
  (
    await c.query(
      `SELECT (SELECT count(*) FROM approvals WHERE item_id = $1::uuid)::int AS approvals,
              (SELECT count(*) FROM audit_log WHERE entity_id = $2::text AND action IN ('assignment.submitted', 'approval.submitted'))::int AS audits,
              (SELECT count(*) FROM notifications n JOIN approvals a ON a.id::text = n.entity_id WHERE a.item_id = $1::uuid)::int AS notices`,
      [attempt, attempt],
    )
  ).rows[0] as { approvals: number; audits: number; notices: number };
const nothing = { approvals: 0, audits: 0, notices: 0 };

/** Her draft as it was, not sent. */
async function stillDraft(c: Client, p: Person, w: Workbook, revision: number, answers: unknown = FILLED) {
  const [a, ...more] = await attempts(c, p, w);
  assert.equal(more.length, 0);
  assert.deepEqual(a, { id: a.id, status: "draft", revision, answers, key: null, by: null, sent: false });
  return a.id as string;
}

/** Resolves once the server says `client` is waiting for a lock, or once `done` says there is nothing left to wait for. */
async function waiting(c: Client, client: Client, done: () => boolean = () => false) {
  const pid = (client as unknown as { processID: number }).processID;
  for (const until = Date.now() + 10_000; !done(); ) {
    if ((await c.query("SELECT cardinality(pg_blocking_pids($1)) AS n", [pid])).rows[0].n > 0) return;
    assert.ok(Date.now() < until, "it waits for the lock");
    await new Promise((r) => setTimeout(r, 20));
  }
}

/**
 * `hold` takes a lock in an open transaction; `first` and then `second`, each on
 * a connection of its own, queue behind it (`second` may queue behind `first`);
 * the lock is given up. They are let through in the order they came.
 */
async function queued<A, B>(c: Client, hold: (blocker: Client) => Promise<unknown>, first: (db: Db, client: Client) => Promise<A>, second: (db: Db, client: Client) => Promise<B>) {
  const [blocker, a, b] = [await connect(), await connect(), await connect()];
  try {
    await blocker.query("BEGIN");
    await hold(blocker);
    const one = first(drizzle(a) as unknown as Db, a);
    one.catch(() => undefined);
    await waiting(c, a);
    const two = second(drizzle(b) as unknown as Db, b);
    two.catch(() => undefined);
    await waiting(c, b);
    await blocker.query("COMMIT");
    return [await one, await two] as const;
  } finally {
    await Promise.all([blocker.end(), a.end(), b.end()]);
  }
}
/** `change` is made and not yet committed when `request` starts; then it commits. */
async function during<A>(c: Client, change: (blocker: Client) => Promise<unknown>, request: (db: Db) => Promise<A>) {
  const [blocker, a] = [await connect(), await connect()];
  try {
    await blocker.query("BEGIN");
    await change(blocker);
    const one = request(drizzle(a) as unknown as Db);
    one.catch(() => undefined);
    await waiting(c, a);
    await blocker.query("COMMIT");
    return await one;
  } finally {
    await Promise.all([blocker.end(), a.end()]);
  }
}
const row = (table: string, id: string) => (blocker: Client) => blocker.query(`SELECT 1 FROM ${table} WHERE id = $1 FOR UPDATE`, [id]);
const withdraw = (consentId: string) => (on: Client) => on.query(`UPDATE consent_documents SET status = 'withdrawn', withdrawn_at = now(), updated_at = now() WHERE id = $1`, [consentId]);

test("S1: structured answers alone are accepted, with one audit row; with review on they also reach the queue and the administrators", { skip }, async () => {
  await inWorld("wbs-s1", async (x, db, c) => {
    const her = await member(x, "her");
    const plain = await released(x, "submit");
    const reviewed = await released(x, "approve");

    const r = await saved(db, her, plain, FILLED);
    const key = randomUUID();
    const sent = await send(db, her, plain, r, { submitKey: key });
    const [a] = await attempts(c, her, plain);
    assert.deepEqual(sent, { ok: true, submissionId: a.id });
    assert.deepEqual(a, { id: a.id, status: "submitted", revision: r + 1, answers: FILLED, key, by: her.user, sent: true });
    assert.deepEqual(await traces(c, a.id), { approvals: 0, audits: 1, notices: 0 });
    assert.deepEqual(
      (await c.query(`SELECT action, entity_type, user_id, metadata FROM audit_log WHERE entity_id = $1`, [a.id])).rows,
      [{ action: "assignment.submitted", entity_type: "assignment_submission", user_id: her.user, metadata: { review: false } }],
    );

    const r2 = await saved(db, her, reviewed, FILLED);
    const asked = await send(db, her, reviewed, r2);
    const [b] = await attempts(c, her, reviewed);
    assert.deepEqual(asked, { ok: true, submissionId: b.id });
    assert.deepEqual([b.status, b.revision, b.answers, b.by], ["submitted", r2 + 1, FILLED, her.user]);
    const left = await traces(c, b.id);
    assert.deepEqual([left.approvals, left.audits], [1, 1]);
    assert.ok(left.notices >= 1, "the administrators are told");
    assert.deepEqual((await c.query(`SELECT status, submitted_by_user_id AS by FROM approvals WHERE item_id = $1`, [b.id])).rows, [{ status: "pending", by: her.user }]);
    assert.equal((await c.query(`SELECT count(*)::int AS n FROM notifications n JOIN approvals a ON a.id::text = n.entity_id WHERE a.item_id = $1 AND n.user_id = $2`, [b.id, x.admin])).rows[0].n, 1);
  });
});

test("S2: nothing answered, or only spaces, is refused and the questions are named", { skip }, async () => {
  await inWorld("wbs-s2", async (x, db, c) => {
    const her = await member(x, "her");
    const w = await released(x);
    assert.deepEqual(await send(db, her, w, 0), unanswered("pick", "why"));
    // Only spaces: saving keeps nothing, so there is still nothing to send.
    await saved(db, her, w, { why: "   ", pick: [] });
    assert.deepEqual(await send(db, her, w, 0), unanswered("pick", "why"));
    assert.deepEqual(await attempts(c, her, w), []);
    assert.deepEqual(await copies(c, her, w), []);
    // A draft whose written answer is now only spaces.
    const r = await saved(db, her, w, FILLED);
    const r2 = await saved(db, her, w, { why: " \n " }, r, SEEN);
    assert.deepEqual(await send(db, her, w, r2), unanswered("why"));
    await stillDraft(c, her, w, r2, { pick: ["no"] });
  });
});

test("S3: one missing required answer names that question, and nothing is saved", { skip }, async () => {
  await inWorld("wbs-s3", async (x, db, c) => {
    const her = await member(x, "her");
    const w = await released(x);
    const r = await saved(db, her, w, { pick: ["no"] });
    assert.deepEqual(await send(db, her, w, r), unanswered("why"));
    const r2 = await saved(db, her, w, { pick: ["yes"] }, r, { pick: ["no"] });
    assert.deepEqual(await send(db, her, w, r2), unanswered("why", "detail"));
    const id = await stillDraft(c, her, w, r2, { pick: ["yes"] });
    assert.deepEqual(await copies(c, her, w), []);
    assert.deepEqual(await traces(c, id), nothing);
  });
});

test("S4: a question shown by 'yes' and left empty is refused; after changing to 'no' the work is accepted", { skip }, async () => {
  await inWorld("wbs-s4", async (x, db, c) => {
    const her = await member(x, "her");
    const w = await released(x);
    const r = await saved(db, her, w, { pick: ["yes"], why: "Invented reason" });
    assert.deepEqual(await send(db, her, w, r), unanswered("detail"));
    const r2 = await saved(db, her, w, { pick: ["no"] }, r, { pick: ["yes"] });
    assert.equal((await send(db, her, w, r2)).ok, true);
    assert.deepEqual((await attempts(c, her, w))[0].answers, FILLED);
  });
});

test("S5: an answer to a question that is now hidden stays out of the submission and is kept for its author", { skip }, async () => {
  await inWorld("wbs-s5", async (x, db, c) => {
    const her = await member(x, "her");
    const w = await released(x);
    let r = await saved(db, her, w, { pick: ["yes"], why: "Invented reason", detail: "Invented hidden detail" });
    r = await saved(db, her, w, { pick: ["no"] }, r, { pick: ["yes"] });
    const key = randomUUID();
    const sent = await send(db, her, w, r, { submitKey: key });
    assert.equal(sent.ok, true, JSON.stringify(sent));
    assert.deepEqual((await attempts(c, her, w))[0].answers, FILLED);
    const kept = [{ reason: "hidden_answer", payload: { detail: "Invented hidden detail" } }];
    assert.deepEqual(await copies(c, her, w), kept);
    assert.deepEqual(await send(db, her, w, r, { submitKey: key }), sent);
    assert.deepEqual(await copies(c, her, w), kept, "a repeat keeps it once");
    assert.equal((await c.query(`SELECT user_id FROM workbook_saved_copies WHERE activity_id = $1`, [w.activity])).rows[0].user_id, her.user);
  });
});

test("S6: an unknown question, a wrong option, a long or wrong value and a malformed request are refused; nothing changes", { skip }, async () => {
  await inWorld("wbs-s6", async (x, db, c) => {
    const her = await member(x, "her");
    const w = await released(x);
    const r = await saved(db, her, w, FILLED);
    const [{ id }] = await attempts(c, her, w);
    // Saving refuses all of these. Sending checks the stored draft again, so put them there as saving never would.
    let at = r;
    const put = (answers: Record<string, unknown>) => c.query(`UPDATE assignment_submissions SET answers = $2::jsonb, revision = $3 WHERE id = $1`, [id, JSON.stringify(answers), ++at]);
    for (const [bad, block, code] of [
      [{ nope: "x" }, "nope", "unknown"],
      [{ "own-note": "x" }, "own-note", "unknown"],
      [{ pick: ["maybe"] }, "pick", "bad_option"],
      [{ pick: ["no", "maybe"] }, "pick", "bad_option"],
      [{ why: "a".repeat(20001) }, "why", "too_long"],
      [{ why: 7 }, "why", "wrong_type"],
    ] as const) {
      await put({ ...FILLED, ...bad });
      assert.deepEqual(await send(db, her, w, at), { ok: false, error: "invalid_answers", problems: [{ block, code }] }, `${block} ${code}`);
    }
    await put(FILLED);
    for (const [more, error] of [
      [{ submitKey: "not-a-key" }, "invalid_answers"],
      [{ versionId: "not-a-version" }, "version_unknown"],
      [{ versionId: undefined }, "version_unknown"],
      [{ attempt: undefined }, "revision_conflict"],
      [{ attempt: 2 }, "revision_conflict"],
    ] as const) {
      const got = await send(db, her, w, at, more);
      assert.equal(!got.ok && got.error, error, JSON.stringify(more));
    }
    for (const revision of [-1, 1.5]) assert.equal((await send(db, her, w, revision)).ok, false, String(revision));
    await stillDraft(c, her, w, at);
    assert.deepEqual(await traces(c, id), nothing);
    assert.deepEqual(await copies(c, her, w), []);
  });
});

test("S9: before its opening an activity is not there; a stopped one takes nothing", { skip }, async () => {
  await inWorld("wbs-s9", async (x, db, c) => {
    const her = await member(x, "her");
    const later = await released(x, "submit", { opensAt: daysFromNow(1) });
    assert.deepEqual(await send(db, her, later, 0), { ok: false, error: "not_found" });
    assert.deepEqual(await attempts(c, her, later), []);

    const w = await released(x);
    const r = await saved(db, her, w, FILLED);
    await x.stop(w);
    assert.deepEqual(await send(db, her, w, r), { ok: false, error: "closed" });
    assert.deepEqual(await copies(c, her, w), []);
    await stillDraft(c, her, w, r);
  });
});

test("S9: sending takes the release's turn before any other lock, so a change that holds it goes first", { skip }, async () => {
  await inWorld("wbs-s9-turn", async (x, db, c) => {
    const her = await member(x, "her");
    const w = await released(x);
    const r = await saved(db, her, w, FILLED);
    const [{ id }] = await attempts(c, her, w);
    const [change, a] = [await connect(), await connect()];
    try {
      await change.query("BEGIN");
      // releaseTurn(..., "alone"), as whoever changes a release takes it.
      await change.query("SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))", [w.release]);
      const one = send(drizzle(a) as unknown as Db, her, w, r);
      one.catch(() => undefined);
      await waiting(c, a);
      // Waiting, it holds nothing the change needs.
      await change.query(`SELECT 1 FROM assignments WHERE id = $1 FOR UPDATE NOWAIT`, [w.assignment]);
      await change.query(`SELECT 1 FROM assignment_submissions WHERE id = $1 FOR UPDATE NOWAIT`, [id]);
      await x.stop(w, change);
      await change.query("COMMIT");
      assert.deepEqual(await one, { ok: false, error: "closed" });
    } finally {
      await Promise.all([change.end(), a.end()]);
    }
    await stillDraft(c, her, w, r);
  });
});

test("S9: a stop that arrives while the work is being sent has one clear winner", { skip }, async () => {
  await inWorld("wbs-s9-race", async (x, db, c) => {
    const her = await member(x, "her");
    // The stop came first: the submit waits for it, then sees it.
    const w = await released(x);
    const r = await saved(db, her, w, FILLED);
    assert.deepEqual(await during(c, (b) => x.stop(w, b), (d) => send(d, her, w, r)), { ok: false, error: "closed" });
    await stillDraft(c, her, w, r);

    // The submit came first: the stop waits for it, and her work is in.
    const w2 = await released(x);
    const r2 = await saved(db, her, w2, FILLED);
    const [{ id }] = await attempts(c, her, w2);
    const [sent] = await queued(
      c,
      row("assignment_submissions", id),
      (d) => send(d, her, w2, r2),
      async (_db, client) => {
        await client.query("BEGIN");
        await x.stop(w2, client);
        await client.query("COMMIT");
      },
    );
    assert.deepEqual(sent, { ok: true, submissionId: id });
    assert.equal((await c.query(`SELECT stopped_at IS NOT NULL AS stopped FROM workbook_releases WHERE id = $1`, [w2.release])).rows[0].stopped, true);
  });
});

test("S10: without consent, or after withdrawing it, nothing is sent; with consent given again it is", { skip }, async () => {
  await inWorld("wbs-s10", async (x, db, c) => {
    const her = await x.person("her");
    const w = await released(x);
    const r = await saved(db, her, w, FILLED);
    assert.deepEqual(await send(db, her, w, r), { ok: false, error: "no_consent" });
    const first = await x.consent(her);
    await withdraw(first)(c);
    assert.deepEqual(await send(db, her, w, r), { ok: false, error: "no_consent" });
    await stillDraft(c, her, w, r);
    await x.consent(her);
    assert.equal((await send(db, her, w, r)).ok, true);
  });
});

test("S10: consent withdrawn while the work is being sent has one clear winner, also when an older form is still on file", { skip }, async () => {
  await inWorld("wbs-s10-race", async (x, db, c) => {
    // The withdrawal came first.
    const her = await x.person("her");
    const mine = await x.consent(her);
    const w = await released(x);
    const r = await saved(db, her, w, FILLED);
    assert.deepEqual(await during(c, withdraw(mine), (d) => send(d, her, w, r)), { ok: false, error: "no_consent" });
    await stillDraft(c, her, w, r);

    // The submit came first: the withdrawal waits for it.
    const next = await x.person("next");
    const hers = await x.consent(next);
    const r2 = await saved(db, next, w, FILLED);
    const [sent] = await queued(c, row("workbook_releases", w.release), (d) => send(d, next, w, r2), (_db, client) => withdraw(hers)(client));
    assert.equal(sent.ok, true, JSON.stringify(sent));
    assert.equal((await c.query(`SELECT status FROM consent_documents WHERE id = $1`, [hers])).rows[0].status, "withdrawn");

    // A general form from before, and the ASCEND one being withdrawn: the older one no longer counts either.
    const both = await x.person("both");
    await x.consent(both, "received", null);
    const newer = await x.consent(both);
    const r3 = await saved(db, both, w, FILLED);
    assert.deepEqual(await during(c, withdraw(newer), (d) => send(d, both, w, r3)), { ok: false, error: "no_consent" });
    await stillDraft(c, both, w, r3);
  });
});

test("S11: nobody else sends her work, not another participant or an administrator; an ended enrolment sends nothing; a paused one does", { skip }, async () => {
  await inWorld("wbs-s11", async (x, db, c) => {
    const her = await member(x, "her");
    const other = await member(x, "other");
    const stranger = await x.person("stranger", { cohortId: await x.newCohort("elsewhere") });
    await x.consent(stranger);
    const w = await released(x);
    const r = await saved(db, her, w, FILLED);

    // Another participant acts on her own work only, which is empty.
    assert.deepEqual(await send(db, other, w, r), unanswered("pick", "why"));
    assert.deepEqual(await send(db, stranger, w, r), { ok: false, error: "not_found" });
    const { submitWorkbookAttempt } = await lib();
    for (const role of ["programme_admin", "super_admin"] as const) {
      const staff = await x.f.user(role, role);
      const theirs = { activityId: w.activity, submitKey: randomUUID(), versionId: w.version, attempt: 1, baseRevision: r };
      assert.deepEqual(await submitWorkbookAttempt(db, { id: staff, role }, theirs), { ok: false, error: "not_found" }, role);
    }
    await stillDraft(c, her, w, r);
    assert.deepEqual(await attempts(c, other, w), []);

    // Her key in another's hands tells nothing.
    const key = randomUUID();
    assert.equal((await send(db, her, w, r, { submitKey: key })).ok, true);
    assert.deepEqual(await send(db, other, w, 0, { submitKey: key }), { ok: false, error: "not_found" });
    assert.deepEqual(await send(db, stranger, w, 0, { submitKey: key }), { ok: false, error: "not_found" });
    assert.deepEqual(await attempts(c, other, w), []);

    for (const [name, status] of [["gone", "withdrawn"], ["done", "completed"]] as const) {
      const p = await member(x, name);
      const at = await saved(db, p, w, FILLED);
      await x.setStatus(p, status);
      assert.deepEqual(await send(db, p, w, at), { ok: false, error: "enrolment_closed" }, status);
      await stillDraft(c, p, w, at);
      assert.deepEqual(await copies(c, p, w), [], status);
    }

    const paused = await member(x, "paused");
    const rp = await saved(db, paused, w, FILLED);
    await x.setStatus(paused, "paused");
    assert.equal((await send(db, paused, w, rp)).ok, true);
  });
});

test("S11: an enrolment that ends while the work is being sent has one clear winner", { skip }, async () => {
  await inWorld("wbs-s11-race", async (x, db, c) => {
    const w = await released(x);
    for (const status of ["completed", "withdrawn"] as const) {
      const p = await member(x, status);
      const r = await saved(db, p, w, FILLED);
      assert.deepEqual(await during(c, (b) => x.setStatus(p, status, b), (d) => send(d, p, w, r)), { ok: false, error: "enrolment_closed" }, status);
      await stillDraft(c, p, w, r);
    }
  });
});

test("S12: the same request twice, at the same moment and later, is one submission with one answer", { skip }, async () => {
  await inWorld("wbs-s12", async (x, db, c) => {
    const her = await member(x, "her");
    for (const policy of ["approve", "submit"] as const) {
      const w = await released(x, policy);
      const r = await saved(db, her, w, FILLED);
      const [{ id }] = await attempts(c, her, w);
      const key = randomUUID();
      const again = (d: Db) => send(d, her, w, r, { submitKey: key });
      const [one, two] = await queued(c, row("assignment_submissions", id), again, again);
      assert.deepEqual(one, { ok: true, submissionId: id }, policy);
      assert.deepEqual(two, one, policy);
      const once = await traces(c, id);
      assert.deepEqual([once.approvals, once.audits, once.notices > 0], policy === "approve" ? [1, 1, true] : [0, 1, false], policy);
      assert.deepEqual(await again(db), one, "later");
      await x.stop(w);
      assert.deepEqual(await again(db), one, "after the activity closed");
      assert.deepEqual(await traces(c, id), once, "no second audit row, request or notice");
      assert.equal((await attempts(c, her, w)).length, 1);
      // The key belongs to that activity.
      const other = await released(x, policy);
      assert.deepEqual(await send(db, her, other, 0, { submitKey: key }), { ok: false, error: "not_found" });
      assert.deepEqual(await attempts(c, her, other), []);
    }
  });
});

test("S12: a key another activity takes at the same moment is refused, and that activity's draft is untouched", { skip }, async () => {
  await inWorld("wbs-s12-key", async (x, db, c) => {
    const her = await member(x, "her");
    const [w, other] = [await released(x), await released(x)];
    const r = await saved(db, her, w, FILLED);
    await saved(db, her, other, FILLED);
    const [{ id: taken }] = await attempts(c, her, other);
    const key = randomUUID();
    assert.deepEqual(await during(c, (b) => x.submit(her, taken, b, key), (d) => send(d, her, w, r, { submitKey: key })), { ok: false, error: "not_found" });
    await stillDraft(c, her, w, r);
  });
});

test("S13: two tabs with different text: one is sent, the other is told and its text kept", { skip }, async () => {
  await inWorld("wbs-s13", async (x, db, c) => {
    const her = await member(x, "her");
    for (const policy of ["submit", "approve"] as const) {
      const w = await released(x, policy);
      const r = await saved(db, her, w, FILLED);
      const [{ id }] = await attempts(c, her, w);
      // Each tab saves its text and, if that is accepted, sends what the save answered.
      const tab = (why: string) => async (d: Db) => {
        const s = await save(d, her, w, { why }, r, SEEN);
        return s.ok ? send(d, her, w, s.revision) : s;
      };
      const [a, b] = await queued(c, row("assignment_submissions", id), tab("Invented tab A"), tab("Invented tab B"));
      assert.deepEqual(a, { ok: true, submissionId: id }, policy);
      assert.deepEqual([b.ok, !b.ok && b.error], [false, "revision_conflict"], policy);
      assert.deepEqual((await attempts(c, her, w))[0].answers, { pick: ["no"], why: "Invented tab A" });
      assert.deepEqual(await copies(c, her, w), [{ reason: "draft_conflict", payload: { why: "Invented tab B" } }], policy);
      assert.equal((await traces(c, id)).audits, 1);
    }
  });
});

test("S13: 'Send' pressed in two tabs sends once", { skip }, async () => {
  await inWorld("wbs-s13-twice", async (x, db, c) => {
    const her = await member(x, "her");
    for (const policy of ["submit", "approve"] as const) {
      const w = await released(x, policy);
      const r = await saved(db, her, w, FILLED);
      const [{ id }] = await attempts(c, her, w);
      const press = (d: Db) => send(d, her, w, r);
      const [one, two] = await queued(c, row("assignment_submissions", id), press, press);
      assert.deepEqual(one, { ok: true, submissionId: id }, policy);
      assert.deepEqual(two, { ok: false, error: "already_submitted" }, policy);
      const left = await traces(c, id);
      assert.deepEqual([left.audits, left.approvals], [1, policy === "approve" ? 1 : 0], policy);
    }
  });
});

test("S13: an older view is not sent over a newer draft: the revision says so", { skip }, async () => {
  await inWorld("wbs-s13-old", async (x, db, c) => {
    const her = await member(x, "her");
    const w = await released(x);
    const r = await saved(db, her, w, FILLED);
    const newer = await saved(db, her, w, { why: "Invented newer" }, r, SEEN);
    assert.deepEqual(await send(db, her, w, r), { ok: false, error: "revision_conflict", attempt: 1, revision: newer });
    await stillDraft(c, her, w, newer, { pick: ["no"], why: "Invented newer" });
    assert.equal((await send(db, her, w, newer)).ok, true);
  });
});

test("S13: what the save just before brought in from another tab is not sent unseen", { skip }, async () => {
  await inWorld("wbs-s13-unseen", async (x, db, c) => {
    const her = await member(x, "her");
    const w = await released(x);
    const r = await saved(db, her, w, FILLED);
    await saved(db, her, w, { why: "Half a sentence in the other tab and" }, r, SEEN);
    // This tab changes other questions only, so its save is accepted and answers with both.
    const mine = { pick: ["yes"], detail: "Invented detail" };
    const merged = await saved(db, her, w, mine, r, { pick: ["no"] });
    const both = { ...mine, why: "Half a sentence in the other tab and" };
    for (const shown of [{ ...mine, ...SEEN }, mine, { ...both, more: "x" }, null, "text"]) {
      assert.deepEqual(await send(db, her, w, merged, { shown }), { ok: false, error: "revision_conflict", attempt: 1, revision: merged }, JSON.stringify(shown));
    }
    await stillDraft(c, her, w, merged, both);
    assert.equal((await send(db, her, w, merged, { shown: both })).ok, true);
  });
});

/** The administrator's decision on the one request waiting for this task. */
async function decide(db: Db, c: Client, x: World, w: Workbook, decision: "approved" | "changes_requested") {
  const { decideApproval } = await import("../../apps/web/src/lib/approvals/index.ts");
  const { rows } = await c.query(`SELECT a.id FROM approvals a JOIN assignment_submissions s ON s.id = a.item_id WHERE s.assignment_id = $1 AND a.status = 'pending'`, [w.assignment]);
  const done = await decideApproval(db as never, { approvalId: rows[0].id, decision, comment: "Invented comment", actor: { id: x.admin, role: "programme_admin" } });
  assert.equal(done.ok, true, JSON.stringify(done));
}

test("S13: a device that still shows an earlier attempt sends nothing, even at the same revision", { skip }, async () => {
  await inWorld("wbs-s13-attempt", async (x, db, c) => {
    const her = await member(x, "her");
    const w = await released(x, "approve");
    const r = await saved(db, her, w, FILLED);
    // Sent from another device, sent back, and started again there.
    assert.equal((await send(db, her, w, r)).ok, true);
    await decide(db, c, x, w, "changes_requested");
    const opened = await (await drafts()).openActivity(db as never, her.user, w.activity, { versionId: w.version });
    assert.ok(opened.ok, JSON.stringify(opened));
    assert.equal(opened.revision, r, "the second attempt is at the revision the first device saw");

    assert.deepEqual(await send(db, her, w, r), { ok: false, error: "revision_conflict", attempt: 2, revision: r });
    const [first, second] = await attempts(c, her, w);
    assert.deepEqual([first.status, second.status, second.key], ["changes_requested", "draft", null]);
    assert.deepEqual(await traces(c, second.id), nothing);
    assert.equal((await send(db, her, w, r, { attempt: 2 })).ok, true);
  });
});

test("the version she was looking at must be her draft's, and the draft is checked against that one", { skip }, async () => {
  await inWorld("wbs-version", async (x, db, c) => {
    const her = await member(x, "her");
    const w = await released(x);
    const r = await saved(db, her, w, FILLED);
    // The release moves on to a version that asks more.
    const more = branching();
    more.parts[1]!.blocks.push({ id: "extra", type: "longText", label: { en: "Invented extra" }, required: true } as never);
    const next = await x.version(w.activity, { definition: more });
    await c.query(`UPDATE workbook_releases SET version_id = $2 WHERE id = $1`, [w.release, next]);
    for (const versionId of [next, randomUUID()]) {
      assert.deepEqual(await send(db, her, w, r, { versionId }), { ok: false, error: "version_unknown" });
    }
    await stillDraft(c, her, w, r);
    // Her progress row now says another version than her draft does: the draft's own is the one that counts.
    await c.query(`UPDATE workbook_progress SET version_id = $1, revision = revision + 1 WHERE enrolment_id = $2 AND activity_id = $3`, [next, her.enrolment, w.activity]);
    assert.deepEqual(await send(db, her, w, r, { versionId: next }), { ok: false, error: "version_unknown" });
    assert.equal((await send(db, her, w, r)).ok, true);
  });
});

test("a save and a submit at the same moment: each sees what the other did", { skip }, async () => {
  await inWorld("wbs-save-race", async (x, db, c) => {
    const her = await member(x, "her");
    const otherTab = (w: Workbook, baseRevision: number) => (d: Db) => save(d, her, w, { why: "Invented other tab" }, baseRevision, SEEN);

    const w = await released(x);
    const r = await saved(db, her, w, FILLED);
    const [{ id }] = await attempts(c, her, w);
    const [sent, late] = await queued(c, row("assignment_submissions", id), (d) => send(d, her, w, r), otherTab(w, r));
    assert.deepEqual(sent, { ok: true, submissionId: id });
    assert.deepEqual([late.ok, !late.ok && late.error], [false, "already_submitted"]);
    assert.deepEqual(await copies(c, her, w), [{ reason: "second_submission", payload: { why: "Invented other tab" } }]);

    const w2 = await released(x);
    const r2 = await saved(db, her, w2, FILLED);
    const [{ id: id2 }] = await attempts(c, her, w2);
    const [first, after] = await queued(c, row("assignment_submissions", id2), otherTab(w2, r2), (d) => send(d, her, w2, r2));
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.deepEqual(after, { ok: false, error: "revision_conflict", attempt: 1, revision: r2 + 1 });
    await stillDraft(c, her, w2, r2 + 1, { pick: ["no"], why: "Invented other tab" });
  });
});

test("S14: a failure between the checks and the approval leaves a draft, no request, no audit row and no notice", { skip }, async () => {
  await inWorld("wbs-s14", async (x, db, c) => {
    const her = await member(x, "her");
    const w = await released(x, "approve");
    const r = await saved(db, her, w, FILLED);
    const [{ id }] = await attempts(c, her, w);
    const change = () => send(db, her, w, r);
    const fault = (err: unknown) => {
      const e = err as Error;
      assert.equal(e.name, "WorkbookFault", String(e));
      assert.ok(!`${e.message} ${e.stack} ${JSON.stringify(e)}`.includes("Invented reason"));
      return true;
    };
    for (const [table, when] of [
      ["approvals", `NEW.item_id = '${id}'::uuid`],
      // The notice is written inside the same transaction: if it cannot be, nothing is, and success is not claimed.
      ["notifications", `EXISTS (SELECT 1 FROM public.approvals a WHERE a.id::text = NEW.entity_id AND a.item_id = '${id}'::uuid)`],
      ["audit_log", `NEW.entity_id = '${id}'`],
    ] as const) {
      await withRowFault(c, table, "INSERT", when, () => assert.rejects(change(), fault, table));
      await stillDraft(c, her, w, r);
      assert.deepEqual(await traces(c, id), nothing, table);
      assert.deepEqual(await copies(c, her, w), [], table);
    }
    assert.equal((await change()).ok, true, "and then it goes through");
    assert.equal((await traces(c, id)).approvals, 1);
  });
});

test("a database refusal during submit leaves only its code and constraint: no row text in the error", { skip }, async () => {
  await inWorld("wbs-private", async (x, db, c) => {
    const her = await member(x, "her");
    const w = await released(x);
    const r = await saved(db, her, w, { pick: ["no"], why: "Invented PRIVATEMARKER" });
    const [{ id }] = await attempts(c, her, w);
    // A CHECK failure puts the whole row in the error's detail.
    await c.query(`ALTER TABLE assignment_submissions ADD CONSTRAINT zz_test_private CHECK (id <> '${id}'::uuid OR status = 'draft') NOT VALID`);
    try {
      await assert.rejects(send(db, her, w, r), (err: unknown) => {
        const e = err as Error & Record<string, unknown>;
        const all = [String(e), e.stack, JSON.stringify(e), ...Object.getOwnPropertyNames(e).map((k) => String(e[k]))].join(" ");
        assert.ok(!all.includes("PRIVATEMARKER"), all);
        assert.deepEqual([e.name, e.code, e.constraint, e.cause], ["WorkbookFault", "23514", "zz_test_private", undefined]);
        return true;
      });
    } finally {
      await c.query(`ALTER TABLE assignment_submissions DROP CONSTRAINT zz_test_private`);
    }
  });
});

test("work sent back is sent again from a new draft; without one, or once approved, there is nothing to send", { skip }, async () => {
  await inWorld("wbs-back", async (x, db, c) => {
    const her = await member(x, "her");
    const w = await released(x, "approve");
    const r = await saved(db, her, w, FILLED);
    assert.equal((await send(db, her, w, r)).ok, true);
    await decide(db, c, x, w, "changes_requested");

    assert.deepEqual(await send(db, her, w, 0), { ok: false, error: "not_a_draft" });
    assert.equal((await attempts(c, her, w)).length, 1);

    const opened = await (await drafts()).openActivity(db as never, her.user, w.activity, { versionId: w.version });
    assert.ok(opened.ok, JSON.stringify(opened));
    const sent = await send(db, her, w, opened.revision, { attempt: 2 });
    assert.equal(sent.ok, true, JSON.stringify(sent));
    assert.deepEqual((await attempts(c, her, w)).map((a) => a.status), ["changes_requested", "submitted"]);
    await decide(db, c, x, w, "approved");
    assert.deepEqual(await send(db, her, w, 0, { attempt: 2 }), { ok: false, error: "already_submitted" });
  });
});

/** `her` with her first enrolment ended and a second one, in a cohort given the same activity. */
async function enrolAgain(x: World, her: Person, w: Workbook) {
  const cohort = await x.newCohort("second");
  const there: Workbook = { ...w, cohort, ...(await x.release(w.activity, w.version, w.policy, { cohort })) };
  await x.setStatus(her, "completed");
  const enrolment = await x.f.row("programme_enrolments", { programme_id: ASCEND, cohort_id: cohort, ascend_participant_id: her.participant });
  return { second: { ...her, cohort, enrolment }, there };
}

test("S12: a key answers only for the attempt it sent", { skip }, async () => {
  await inWorld("wbs-key-attempt", async (x, db, c) => {
    const her = await member(x, "her");
    const w = await released(x, "approve");
    const r = await saved(db, her, w, FILLED);
    const key = randomUUID();
    const first = await send(db, her, w, r, { submitKey: key });
    assert.equal(first.ok, true, JSON.stringify(first));
    await decide(db, c, x, w, "changes_requested");
    const opened = await (await drafts()).openActivity(db as never, her.user, w.activity, { versionId: w.version });
    assert.ok(opened.ok, JSON.stringify(opened));
    assert.deepEqual(await send(db, her, w, opened.revision, { submitKey: key, attempt: 2 }), { ok: false, error: "revision_conflict" });
    assert.deepEqual((await attempts(c, her, w)).map((a) => a.status), ["changes_requested", "draft"]);
    assert.deepEqual(await send(db, her, w, r, { submitKey: key }), first, "the attempt it sent still answers");

    // Another enrolment of hers, when she names it.
    const w2 = await released(x);
    const r2 = await saved(db, her, w2, FILLED);
    const key2 = randomUUID();
    const first2 = await send(db, her, w2, r2, { submitKey: key2 });
    const { second, there } = await enrolAgain(x, her, w2);
    const r3 = await saved(db, second, there, FILLED);
    assert.deepEqual(await send(db, second, there, r3, { submitKey: key2, enrolmentId: second.enrolment }), { ok: false, error: "revision_conflict" });
    await stillDraft(c, second, there, r3);
    // Not named, it is not compared: an honest repeat after a second enrolment still gets its first answer.
    assert.deepEqual(await send(db, second, there, r3, { submitKey: key2 }), first2);
    assert.deepEqual(await send(db, her, w2, r2, { submitKey: key2, enrolmentId: her.enrolment.toUpperCase() }), first2);
  });
});

test("S12: the answer follows the participant to a new sign-in", { skip }, async () => {
  await inWorld("wbs-relogin", async (x, db, c) => {
    const her = await member(x, "her");
    const w = await released(x);
    const r = await saved(db, her, w, FILLED);
    const key = randomUUID();
    const first = await send(db, her, w, r, { submitKey: key });
    assert.equal(first.ok, true, JSON.stringify(first));
    await x.note(her, w, "Invented private note of the first sign-in");
    const relogin = await x.f.user("member", "relogin");
    const move = `UPDATE ascend_participants SET user_id = $2 WHERE id = $1`;
    await assert.rejects(c.query(move, [her.participant, relogin]), (e: { constraint?: string }) => e.constraint === "ascend_login_fixed");
    // A sign-in replaced before that rule: what was handed in follows the participant, the private text does not.
    await beforeTheRule(c, move, [her.participant, relogin]);
    const { myNotes } = await import("../../apps/web/src/lib/workbook/notes.ts");
    assert.deepEqual(await myNotes(db, relogin), []);
    assert.deepEqual(await send(db, { ...her, user: relogin }, w, r, { submitKey: key }), first);
    // The old sign-in is no longer that participant.
    assert.deepEqual(await send(db, her, w, r, { submitKey: key }), { ok: false, error: "not_found" });
  });
});

test("S11: the enrolment she names is the one asked, though another would answer better", { skip }, async () => {
  await inWorld("wbs-named", async (x, db, c) => {
    const her = await member(x, "her");
    const w = await released(x);
    const r = await saved(db, her, w, FILLED);
    const { second, there } = await enrolAgain(x, her, w);
    const r2 = await saved(db, second, there, FILLED);
    assert.deepEqual(await send(db, her, w, r, { enrolmentId: her.enrolment }), { ok: false, error: "enrolment_closed" });
    await stillDraft(c, her, w, r);
    await stillDraft(c, second, there, r2);
    assert.equal((await send(db, second, there, r2, { enrolmentId: second.enrolment })).ok, true);
  });
});

test("S11: moved to another cohort while the send waits, her draft there is what is sent", { skip }, async () => {
  await inWorld("wbs-moved", async (x, db, c) => {
    const her = await member(x, "her");
    const w = await released(x);
    const cohort = await x.newCohort("moved");
    const there: Workbook = { ...w, cohort, ...(await x.release(w.activity, w.version, "submit", { cohort })) };
    const [change, a] = [await connect(), await connect()];
    try {
      await change.query("BEGIN");
      await change.query("SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))", [w.release]);
      const one = send(drizzle(a) as unknown as Db, her, w, 1);
      one.catch(() => undefined);
      await waiting(c, a);
      // She has no attempt yet, so she can be moved; then another device saves her first draft there.
      await c.query(`UPDATE programme_enrolments SET cohort_id = $2 WHERE id = $1`, [her.enrolment, cohort]);
      assert.equal(await saved(db, her, there, FILLED), 1);
      await change.query("COMMIT");
      const sent = await one;
      const [at] = await attempts(c, her, there);
      assert.deepEqual(sent, { ok: true, submissionId: at.id });
      assert.equal(at.status, "submitted");
      assert.deepEqual(await attempts(c, her, w), []);
    } finally {
      await Promise.all([change.end(), a.end()]);
    }
  });
});

test("a first draft that appears while the send waits is locked before it is read: newer words are not sent over", { skip }, async () => {
  await inWorld("wbs-again", async (x, db, c) => {
    const her = await member(x, "her");
    const w = await released(x);
    const [consents, copying, sender, other] = [await connect(), await connect(), await connect(), await connect()];
    try {
      // The send stops at her consent form, having found no attempt to lock.
      await consents.query("BEGIN");
      await consents.query(`SELECT 1 FROM consent_documents WHERE participant_id = $1 FOR UPDATE`, [her.participant]);
      // And again before it writes, where the hidden answer is copied (the lock keepCopy of draft.ts takes).
      await copying.query("BEGIN");
      await copying.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`workbook-copy:${her.enrolment}:${w.activity}`]);
      const one = send(drizzle(sender) as unknown as Db, her, w, 1);
      one.catch(() => undefined);
      await waiting(c, sender);
      assert.equal(await saved(db, her, w, { ...FILLED, detail: "Invented hidden detail" }), 1);
      await consents.query("COMMIT");
      await waiting(c, sender);
      let done = false;
      const newer = save(drizzle(other) as unknown as Db, her, w, { why: "Invented newer" }, 1, SEEN).finally(() => {
        done = true;
      });
      newer.catch(() => undefined);
      await waiting(c, other, () => done);
      await copying.query("COMMIT");
      const [sent, late] = await Promise.all([one, newer]);
      assert.equal(sent.ok, true, JSON.stringify(sent));
      assert.deepEqual([late.ok, !late.ok && late.error], [false, "already_submitted"]);
      assert.deepEqual((await attempts(c, her, w))[0].answers, FILLED);
      assert.deepEqual((await copies(c, her, w)).filter((k) => k.reason === "second_submission"), [{ reason: "second_submission", payload: { why: "Invented newer" } }]);
    } finally {
      await Promise.all([consents.end(), copying.end(), sender.end(), other.end()]);
    }
  });
});

test("an activity that hands nothing in has nothing to send", { skip }, async () => {
  await inWorld("wbs-confirm", async (x, db) => {
    const her = await member(x, "her");
    const w = await x.workbook("confirm");
    assert.deepEqual(await send(db, her, w, 0), { ok: false, error: "forbidden" });
  });
});
