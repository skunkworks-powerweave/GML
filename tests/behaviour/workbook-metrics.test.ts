// The workbook's progress figures and style summary (spec 174; plan E7): a small
// invented cohort counted by hand, against the real database. All text is
// invented.

import "./_ui.js";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { needsDatabase, withClient } from "./_harness.js";
import { closeAppDb } from "./_server-actions.js";
import { ASCEND, daysFromNow, definition, workbookWorld, type Person, type Workbook, type DonePolicy } from "./_workbook-world.js";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const metrics = () => import("../../apps/web/src/lib/workbook/metrics.ts");
const stateLib = () => import("../../apps/web/src/lib/workbook/state.ts");

type World = Awaited<ReturnType<typeof workbookWorld>>;
type Db = Parameters<Awaited<ReturnType<typeof metrics>>["progressRows"]>[0];
const inWorld = (label: string, body: (x: World, db: Db, c: Client) => Promise<void>) =>
  withClient(async (c) => {
    const x = await workbookWorld(c, label);
    try {
      await body(x, drizzle(c) as unknown as Db, c);
    } finally {
      await x.finish();
    }
  });

const ist = (days: number) => new Date(Date.now() + days * 86_400_000 + 330 * 60_000).toISOString().slice(0, 10);

// ── one state for each person and activity ──────────────────────────────────

test("reportStateOf: every combination gives the first state of plan E7 that applies", async () => {
  const { reportStateOf } = await stateLib();
  const before = new Date("2026-01-01T00:00:00Z");
  const at = new Date("2026-01-02T00:00:00Z");
  const later = new Date("2026-01-03T00:00:00Z");
  const sentStatuses = [null, "submitted", "approved", "changes_requested", "rejected"] as const;
  let seen = 0;
  for (const policy of ["confirm", "submit", "approve"])
    for (const exempt of ["no", "beforeDone", "afterDone"] as const)
      for (const opened of [true, false])
        for (const started of [true, false])
          for (const confirmed of [true, false])
            for (const status of sentStatuses) {
              const f = {
                policy,
                exemptAt: exempt === "no" ? null : exempt === "beforeDone" ? before : later,
                opened,
                started,
                confirmedAt: confirmed ? at : null,
                sent: status ? { status, submittedAt: at, decidedAt: status === "submitted" ? null : at } : null,
              };
              const done = policy === "confirm" ? confirmed : policy === "submit" ? status !== null : status === "approved";
              // The E7 table, in its order; "rejected" is a state of its own in Approve activities.
              const table: [string, boolean][] = [
                ["exempt", exempt === "beforeDone" || (exempt === "afterDone" && !done)],
                ["completed", done],
                ["pending_review", policy === "approve" && status === "submitted"],
                ["changes_requested", policy === "approve" && status === "changes_requested"],
                ["rejected", policy === "approve" && status === "rejected"],
                ["started", started],
                ["scheduled", !opened],
                ["not_started", true],
              ];
              assert.equal(reportStateOf(f), table.find(([, yes]) => yes)![0], JSON.stringify({ policy, exempt, opened, started, confirmed, status }));
              seen++;
            }
  assert.equal(seen, 3 * 3 * 2 * 2 * 2 * 5);
});

test("reportStateOf: work sent back stays 'changes requested' although a new draft exists", async () => {
  const { reportStateOf } = await stateLib();
  const at = new Date("2026-01-02T00:00:00Z");
  const base = { policy: "approve", exemptAt: null, opened: true, started: true, confirmedAt: null };
  assert.equal(reportStateOf({ ...base, sent: { status: "changes_requested", submittedAt: at, decidedAt: at } }), "changes_requested");
});

// ── the cohort counted by hand ──────────────────────────────────────────────

type Built = { C: Workbook; S: Workbook; P: Workbook; F: Workbook; X: Workbook; cohort: string; second: string; p: Record<string, Person>; place: Awaited<ReturnType<World["place"]>> };

async function cohortWorld(x: World, c: Client): Promise<Built> {
  const cohort = await x.newCohort("counted");
  const second = await x.newCohort("second");
  const make = async (policy: DonePolicy, opts: Parameters<World["release"]>[3] = {}): Promise<Workbook> => {
    const activity = await x.activity(policy);
    const version = await x.version(activity, { definition: definition([], `Invented ${policy} activity`) });
    return { activity, version, cohort, policy, ...(await x.release(activity, version, policy, { cohort, ...opts })) };
  };
  const past = { opensAt: daysFromNow(-10), dueOn: ist(-2) };
  const C = await make("confirm", past);
  const S = await make("submit", past);
  const P = await make("approve", past);
  const F = await make("submit", { opensAt: daysFromNow(5), dueOn: ist(20) });
  const X = await make("submit", past);

  const place = await x.place();
  const names = ["one", "two", "three", "four", "five", "six", "seven"];
  const p: Record<string, Person> = {};
  for (const [i, n] of names.entries()) p[n] = await x.person(n, { cohortId: cohort, profile: place.at(i < 3 ? place.zone1 : place.zone2) });
  const { one, two, three, four, five, six, seven } = p as Record<string, Person>;

  const done = (who: Person, w: Workbook) => x.start(who, w, { done_at: daysFromNow(0) });
  const exempt = (who: Person, w: Workbook) =>
    x.insert("workbook_progress", { programme_id: ASCEND, enrolment_id: who.enrolment, activity_id: w.activity, exempt_at: daysFromNow(0), exempt_reason: "Invented reason", exempt_by_user_id: x.admin });
  const sent = async (who: Person, w: Workbook, attempt = 1) => {
    const id = await x.draft(who, w, undefined, { attempt });
    await x.submit(who, id);
    return id;
  };
  const decide = (id: string, status: "approved" | "changes_requested" | "rejected") =>
    c.query(`UPDATE assignment_submissions SET status = $2, decided_at = now(), decided_by_user_id = $3 WHERE id = $1`, [id, status, x.admin]);

  // one: everything she can
  await done(one, C);
  await sent(one, S);
  await decide(await sent(one, P), "approved");
  // two: exempt on C, a draft on S, P waiting
  await exempt(two, C);
  await x.draft(two, S);
  await sent(two, P);
  // three: P sent back, a new draft since
  await decide(await sent(three, P), "changes_requested");
  await x.draft(three, P, undefined, { attempt: 2 });
  // four: paused; C started only; three attempts at P count once
  await x.start(four, C);
  await decide(await sent(four, P, 1), "changes_requested");
  await decide(await sent(four, P, 2), "changes_requested");
  await sent(four, P, 3);
  await x.setStatus(four, "paused");
  // five: handed in S and finished her programme today; also in the second cohort
  await sent(five, S);
  await x.setStatus(five, "completed");
  await x.f.row("programme_enrolments", { programme_id: ASCEND, cohort_id: second, ascend_participant_id: five.participant });
  // six: withdrawn, with work
  await sent(six, S);
  await x.setStatus(six, "withdrawn");
  // seven: rejected on P
  await decide(await sent(seven, P), "rejected");
  // The second cohort has one release.
  const C2v = await x.version(C.activity, { definition: definition([], "Invented confirm activity") });
  await x.release(C.activity, C2v, "confirm", { cohort: second, opensAt: daysFromNow(-1) });

  // X is stopped: only two (who submitted) keeps it in her count.
  await sent(two, X);
  await x.start(three, X);
  await x.stop(X);
  return { C, S, P, F, X, cohort, second, p, place };
}

const noStates = { exempt: 0, completed: 0, pending_review: 0, changes_requested: 0, rejected: 0, started: 0, scheduled: 0, not_started: 0 };

test("the cohort counted by hand: states add up to Assigned and each fraction is as plan E7 defines it", { skip }, () =>
  inWorld("wbm-count", async (x, db, c) => {
    const { progressRows, summarise, enrolmentCounts, progressFilter } = await metrics();
    const b = await cohortWorld(x, c);
    const filter = progressFilter({ cohort: b.cohort }).filter;
    const rows = await progressRows(db, filter);
    const s = summarise(rows);
    const of = (w: Workbook) => s.activities.find((a) => a.activityId === w.activity)!.figures;

    // Enrolments never withdrawn: one two three four five seven (6).
    // five ended today: F opens later, so it was never for her.
    assert.deepEqual(of(b.C).states, { ...noStates, completed: 1, exempt: 1, started: 1, not_started: 3 });
    assert.equal(of(b.C).assigned, 6);
    assert.deepEqual(of(b.C).completed, { n: 1, of: 5 });
    assert.equal(of(b.C).availableNow, 5, "not five, whose programme ended");
    // Overdue: available, past due, active, not started or started: three, seven. Not four (paused), not two (exempt), not one (done).
    assert.deepEqual(of(b.C).overdue, { n: 2, of: 5 });

    assert.deepEqual(of(b.S).states, { ...noStates, completed: 2, started: 1, not_started: 3 });
    assert.equal(of(b.S).assigned, 6);
    assert.deepEqual(of(b.S).submitted, { n: 2, of: 6 });
    assert.deepEqual(of(b.S).completed, { n: 2, of: 6 });
    // two (started), three, seven: active and not handed in.
    assert.deepEqual(of(b.S).overdue, { n: 3, of: 5 });

    assert.deepEqual(of(b.P).states, { ...noStates, completed: 1, pending_review: 2, changes_requested: 1, rejected: 1, not_started: 1 });
    // one two three four seven handed something in: each once, although four tried three times.
    assert.deepEqual(of(b.P).submitted, { n: 5, of: 6 });
    assert.deepEqual(of(b.P).approved, { n: 1, of: 5 });
    assert.deepEqual(of(b.P).completed, { n: 1, of: 6 });
    // Sent back, rejected and waiting are never overdue; five has ended.
    assert.deepEqual(of(b.P).overdue, { n: 0, of: 5 });

    // F is scheduled for five of them and never overdue.
    assert.deepEqual(of(b.F).states, { ...noStates, scheduled: 5 });
    assert.deepEqual(of(b.F).completed, { n: 0, of: 0 });
    assert.deepEqual(of(b.F).overdue, { n: 0, of: 0 });

    // X stopped: only the person who handed in still counts it (D-10).
    assert.deepEqual(of(b.X).states, { ...noStates, completed: 1 });
    assert.equal(of(b.X).availableNow, 0);

    for (const a of s.activities) assert.equal(Object.values(a.figures.states).reduce((m, n) => m + n, 0), a.figures.assigned, a.activityId);
    assert.equal(s.total.assigned, 6 + 6 + 6 + 5 + 1);
    assert.deepEqual([s.enrolments, s.people], [6, 6]);
    assert.deepEqual(await enrolmentCounts(db, filter), { withdrawn: 1, completed: 1 });

    // Two cohorts together: enrolments and people are different numbers.
    const both = summarise(await progressRows(db, progressFilter({}).filter));
    const mine = new Set([b.cohort, b.second]);
    const ours = (await progressRows(db, progressFilter({}).filter)).filter((r) => mine.has(r.cohortId));
    assert.deepEqual([summarise(ours).enrolments, summarise(ours).people], [7, 6]);
    assert.ok(both.enrolments >= 7);

    // A module is completed when every required, non-exempt activity is: nobody here, because F is still to come.
    assert.equal(s.modules.length, 1);
    assert.equal(s.modules[0]!.completed, 0);
  }));

test("module completed counts an enrolment whose required, non-exempt activities are all done", { skip }, () =>
  inWorld("wbm-module", async (x, db) => {
    const { progressRows, summarise, progressFilter } = await metrics();
    const cohort = await x.newCohort("module");
    const make = async (required: boolean) => {
      const activity = await x.activity("confirm");
      const version = await x.version(activity);
      return { activity, version, cohort, policy: "confirm" as const, ...(await x.release(activity, version, "confirm", { cohort, required })) };
    };
    const [must, may] = [await make(true), await make(false)];
    const done = await x.person("done", { cohortId: cohort });
    await x.person("not", { cohortId: cohort });
    await x.start(done, must, { done_at: daysFromNow(0) });
    const s = summarise(await progressRows(db, progressFilter({ cohort }).filter));
    assert.deepEqual(s.modules.map((m) => [m.completed, m.of]), [[1, 2]]);
    assert.equal(s.activities.find((a) => a.activityId === may.activity)!.figures.completed.n, 0);
  }));

test("filters: module, district and zone narrow the rows; a value that is not an id is refused", { skip }, () =>
  inWorld("wbm-filter", async (x, db, c) => {
    const { progressRows, progressFilter, enrolmentCounts } = await metrics();
    const b = await cohortWorld(x, c);
    const rows = async (q: Record<string, string>) => progressRows(db, progressFilter({ cohort: b.cohort, ...q }).filter);
    const enrolments = async (q: Record<string, string>) => new Set((await rows(q)).map((r) => r.enrolmentId)).size;
    assert.equal(await enrolments({ zone: b.place.zone1 }), 3);
    assert.equal(await enrolments({ zone: b.place.zone2 }), 3);
    assert.equal(await enrolments({ district: b.place.district }), 6);
    assert.equal((await rows({ module: randomUUID() })).length, 0);
    assert.ok((await rows({ module: x.module })).length > 0);
    assert.deepEqual(await enrolmentCounts(db, progressFilter({ cohort: b.cohort, zone: b.place.zone1 }).filter), { withdrawn: 0, completed: 0 });
    assert.equal(progressFilter({ cohort: "" }).ok, true);
    assert.deepEqual([progressFilter({ zone: "x" }).ok, progressFilter({ zone: ["a", "b"] }).ok], [false, false]);
  }));

// ── the self-described style summary ────────────────────────────────────────

const STYLES = ["alpha", "beta", "gamma", "delta"];
const styled = (multiple = false) => ({
  schema: 1,
  title: { en: "Invented styles" },
  purpose: { en: "Invented purpose." },
  parts: [
    {
      id: "think",
      title: { en: "Think" },
      blocks: [{ id: "style", type: "choice", label: { en: "Which one" }, multiple, required: true, options: STYLES.map((id) => ({ id, label: { en: `Invented ${id}` } })) }],
    },
  ],
});

/** A submit activity with a due date two days ago, and `n` people of its cohort who answered as `picks` says, the day before it. */
async function summaryWorld(x: World, c: Client, picks: (string | string[])[], opts: { dueOn?: string; multiple?: boolean } = {}) {
  const cohort = await x.newCohort("styles");
  const activity = await x.activity("submit");
  const version = await x.version(activity, { definition: styled(opts.multiple) });
  const w: Workbook = { activity, version, cohort, policy: "submit", ...(await x.release(activity, version, "submit", { cohort, opensAt: daysFromNow(-20), dueOn: opts.dueOn ?? ist(-2) })) };
  const people: Person[] = [];
  const answer = async (pick: string | string[], submittedAt = daysFromNow(-5)) => {
    const person = await x.person(`s${++named}`, { cohortId: cohort });
    await x.consent(person, "received");
    const id = await x.draft(person, w, { style: Array.isArray(pick) ? pick : [pick] });
    await c.query(`UPDATE assignment_submissions SET status = 'submitted', submitted_at = $2, submitted_by_user_id = $3, submit_key = $4 WHERE id = $1`, [id, submittedAt, person.user, randomUUID()]);
    people.push(person);
    return person;
  };
  for (const p of picks) await answer(p);
  return { w, cohort, people, answer };
}
let named = 0;
const of = (n: number, id: string) => Array<string>(n).fill(id);
/** `n` who say alpha beside five who say beta: with only one choice in use nothing is shown. */
const mixed = (n: number) => [...of(n, "alpha"), ...of(5, "beta")];
const summaryOf = async (db: Db, s: { w: Workbook; cohort: string }) => (await metrics()).styleSummary(db, { cohortId: s.cohort, activityId: s.w.activity });
const counts = (r: Awaited<ReturnType<typeof summaryOf>>) => Object.fromEntries(r.questions[0]!.options.map((o) => [o.id, o.count]));

test("nothing appears under 5 answers, nor when everybody chose the same", { skip }, () =>
  inWorld("wbm-under", async (x, db, c) => {
    const s = await summaryWorld(x, c, of(4, "alpha"));
    const r = await summaryOf(db, s);
    assert.equal(r.status, "ok");
    assert.deepEqual(r.questions, []);
    await s.answer("alpha");
    assert.deepEqual(await summaryOf(db, s), { ...r, questions: [] }, "five times the same: the figure would be each one's answer");
    for (let i = 0; i < 5; i++) await s.answer("beta");
    assert.deepEqual(counts(await summaryOf(db, s)), { alpha: 5, beta: 5, gamma: 0, delta: 0 });
    const several = await summaryWorld(x, c, [...Array<string[]>(5).fill(["alpha", "beta"]), "alpha"], { multiple: true });
    assert.deepEqual((await summaryOf(db, several)).questions, [], "alpha was chosen by all six");
  }));

test("a style named by 1 to 4 is hidden, the next smallest with it when it is the only one, and no total is given", { skip }, () =>
  inWorld("wbm-one-small", async (x, db, c) => {
    const s = await summaryWorld(x, c, [...of(7, "alpha"), ...of(5, "beta"), ...of(2, "gamma")]);
    const r = await summaryOf(db, s);
    assert.deepEqual(counts(r), { alpha: 7, beta: null, gamma: null, delta: 0 });
    // One of the hidden ones has 5 or more, so neither is called "fewer than 5".
    assert.equal(r.questions[0]!.withheld, true);
    assert.doesNotMatch(JSON.stringify(r), /total|answered|respondents/);
  }));

test("two small styles hide each other; no larger one is held back", { skip }, () =>
  inWorld("wbm-two-small", async (x, db, c) => {
    const s = await summaryWorld(x, c, [...of(6, "alpha"), ...of(2, "beta"), "gamma"]);
    const r = await summaryOf(db, s);
    assert.deepEqual(counts(r), { alpha: 6, beta: null, gamma: null, delta: 0 });
    assert.equal(r.questions[0]!.withheld, false);
  }));

test("with several choices the same rule holds: the one small style takes the next smallest with it", { skip }, () =>
  inWorld("wbm-multi", async (x, db, c) => {
    const s = await summaryWorld(x, c, [...of(3, "alpha"), ...of(3, "beta"), ["alpha", "beta"], ["alpha", "beta"], ["alpha", "gamma"]], { multiple: true });
    // alpha 6, beta 5, gamma 1.
    assert.deepEqual(counts(await summaryOf(db, s)), { alpha: 6, beta: null, gamma: null, delta: 0 });
  }));

test("only after the due date; answers sent after it do not move the figure", { skip }, () =>
  inWorld("wbm-moment", async (x, db, c) => {
    const early = await summaryWorld(x, c, of(6, "alpha"), { dueOn: ist(0) });
    assert.deepEqual(await summaryOf(db, early), { status: "not_yet", dueOn: ist(0), questions: [] });
    const s = await summaryWorld(x, c, mixed(6));
    const before = await summaryOf(db, s);
    for (let i = 0; i < 6; i++) await s.answer("gamma", daysFromNow(0));
    assert.deepEqual(await summaryOf(db, s), before);
    assert.deepEqual(counts(before), { alpha: 6, beta: 5, gamma: 0, delta: 0 });
    // An activity with no due date has no summary.
    const activity = await x.activity("submit");
    const version = await x.version(activity, { definition: styled() });
    const release = await x.release(activity, version, "submit", { cohort: s.cohort });
    assert.equal((await summaryOf(db, { w: { ...s.w, activity, version, ...release }, cohort: s.cohort })).status, "no_due_date");
  }));

test("a withdrawal before the due date leaves that person out; one after it, or recorded after it, hides the summary", { skip }, () =>
  inWorld("wbm-withdrawn", async (x, db, c) => {
    const s = await summaryWorld(x, c, mixed(7));
    const [gone, finished] = [s.people[0]!.enrolment, s.people[1]!];
    const left = (endedOn: string, recorded: string) => c.query(`UPDATE programme_enrolments SET ended_on = $2, status_changed_at = $3 WHERE id = $1`, [gone, endedOn, recorded]);
    await x.setStatus(s.people[0]!, "withdrawn");
    await left(ist(-3), daysFromNow(-3));
    assert.equal(counts(await summaryOf(db, s)).alpha, 6);
    await left(ist(0), daysFromNow(-3));
    assert.equal((await summaryOf(db, s)).status, "withdrawal");
    await left(ist(-3), daysFromNow(0));
    assert.equal((await summaryOf(db, s)).status, "withdrawal", "recorded late: the summary was already there to see");

    // Completing the programme after the date changes nothing.
    await left(ist(-3), daysFromNow(-3));
    await x.setStatus(finished, "completed");
    await c.query(`UPDATE programme_enrolments SET status_changed_at = now() WHERE id = $1`, [finished.enrolment]);
    assert.equal(counts(await summaryOf(db, s)).alpha, 6);
    // Coming back after the date would add one answer to a summary already seen: both ways it is recorded.
    const log = (type: string, id: string, action: string, metadata: unknown) => c.query(`INSERT INTO audit_log (action, entity_type, entity_id, user_id, metadata) VALUES ($1, $2, $3, $4, $5) RETURNING id`, [action, type, id, x.admin, JSON.stringify(metadata)]);
    await x.setStatus(s.people[0]!, "active");
    assert.equal(counts(await summaryOf(db, s)).alpha, 7, "nothing on record says that she had left");
    const returned = { op: "update", changes: { status: { from: "withdrawn", to: "active" } } };
    await c.query(`INSERT INTO audit_log (action, entity_type, entity_id, user_id, metadata, created_at) VALUES ('admin.row.update', 'programme-enrolments', $1, $2, $3, $4)`, [gone, x.admin, JSON.stringify(returned), daysFromNow(-3)]);
    assert.equal(counts(await summaryOf(db, s)).alpha, 7, "back before the date: counted from the first summary on");
    await log("programme-enrolments", gone, "admin.row.update", returned);
    assert.equal((await summaryOf(db, s)).status, "withdrawal");
    const u = await summaryWorld(x, c, mixed(6));
    const back = { userId: u.people[0]!.user, profile: "existing", enrolment: "reopened" };
    await log("ascend_participant", u.people[0]!.participant, "ascend.membership_assigned", { ...back, cohortId: x.cohort });
    assert.equal((await summaryOf(db, u)).status, "ok", "another cohort");
    await log("ascend_participant", u.people[0]!.participant, "ascend.membership_assigned", { ...back, cohortId: u.cohort });
    assert.equal((await summaryOf(db, u)).status, "withdrawal");

    const t = await summaryWorld(x, c, mixed(7));
    assert.equal(counts(await summaryOf(db, t)).alpha, 7);
    await x.consent(t.people[0]!, "withdrawn");
    const hidden = await summaryOf(db, t);
    assert.deepEqual([hidden.status, hidden.questions], ["withdrawal", []]);
  }));

test("consent: withdrawn by the due date leaves her out, given anew after it hides the summary; tidying up an old form does nothing", { skip }, () =>
  inWorld("wbm-consent", async (x, db, c) => {
    const s = await summaryWorld(x, c, mixed(7));
    const her = s.people[0]!;
    await c.query(`UPDATE consent_documents SET status = 'withdrawn', withdrawn_at = $2, created_at = $3 WHERE participant_id = $1`, [her.participant, daysFromNow(-4), daysFromNow(-10)]);
    assert.equal(counts(await summaryOf(db, s)).alpha, 6);
    await x.consent(her, "received");
    assert.equal((await summaryOf(db, s)).status, "withdrawal", "counting her again would tell her answer");

    const t = await summaryWorld(x, c, mixed(7));
    const old = await x.consent(t.people[0]!, "rejected");
    await c.query(`UPDATE consent_documents SET status = 'erased', erased_at = now() WHERE id = $1`, [old]);
    assert.equal((await summaryOf(db, t)).status, "withdrawal", "no record of why it was erased: read as a withdrawal");
    await c.query(`INSERT INTO audit_log (action, entity_type, entity_id, user_id, metadata) VALUES ('consent.erased', 'consent_document', $1, $2, '{"from":"rejected"}')`, [old, x.admin]);
    assert.equal(counts(await summaryOf(db, t)).alpha, 7);
  }));

test("consent decided or withdrawn on the approvals page after the due date hides the summary, whatever forms came before it", { skip }, () =>
  inWorld("wbm-late", async (x, db, c) => {
    const { changeConsent } = await import("../../apps/web/src/lib/documents.ts");
    const admin = { id: x.admin, role: "programme_admin" } as Parameters<typeof changeConsent>[0];
    const s = await summaryWorld(x, c, mixed(6));
    // Forms were handed in before the date, as in life; the world's own are from today.
    await c.query(`UPDATE consent_documents SET created_at = $2 WHERE participant_id = ANY($1)`, [s.people.map((p) => p.participant), daysFromNow(-10)]);
    const formOf = async (i: number) => (await c.query(`SELECT id FROM consent_documents WHERE participant_id = $1 AND status = 'received'`, [s.people[i]!.participant])).rows[0].id as string;
    const decided = async (id: string, change: "withdrawn" | "rejected" | "verified") => {
      assert.deepEqual(await changeConsent(admin, id, change, "invented reason"), { ok: true });
      const { status } = await summaryOf(db, s);
      await c.query(`UPDATE consent_documents SET status = 'received', withdrawn_at = NULL, reviewed_at = NULL, reviewed_by_user_id = NULL WHERE id = $1`, [id]);
      return status;
    };
    const plain = await formOf(1);
    assert.equal(await decided(plain, "verified"), "ok", "the same person, the same answer");
    assert.equal(await decided(plain, "withdrawn"), "withdrawal");
    assert.equal(await decided(plain, "rejected"), "withdrawal");

    // Withdrawn and given anew, both before the date: counted. Then the new form is decided on.
    await c.query(`UPDATE consent_documents SET status = 'withdrawn', withdrawn_at = $2 WHERE id = $1`, [await formOf(0), daysFromNow(-6)]);
    const anew = await x.consent(s.people[0]!, "received");
    await c.query(`UPDATE consent_documents SET created_at = $2 WHERE id = $1`, [anew, daysFromNow(-5)]);
    assert.deepEqual(counts(await summaryOf(db, s)), { alpha: 6, beta: 5, gamma: 0, delta: 0 });
    assert.equal(await decided(anew, "rejected"), "withdrawal", "5 where 6 had been shown would tell her answer");
    assert.equal(counts(await summaryOf(db, s)).alpha, 6);
  }));

test("subtraction: a due date changed after it passed hides the summary for good, and it takes no other filter", { skip }, () =>
  inWorld("wbm-subtract", async (x, db, c) => {
    const s = await summaryWorld(x, c, mixed(6));
    const log = (action: string, dueOn: string, at: string) =>
      c.query(`INSERT INTO audit_log (action, entity_type, entity_id, user_id, metadata, created_at) VALUES ($1, 'workbook_release', $2, $3, $4, $5)`, [action, s.w.release, x.admin, JSON.stringify({ dueOn }), at]);
    await log("workbook.released", ist(-2), daysFromNow(-20));
    // Changed while the first date had not passed: nothing was shown yet.
    assert.equal((await summaryOf(db, s)).status, "ok");
    await log("workbook.release_updated", ist(-1), daysFromNow(0));
    const r = await summaryOf(db, s);
    assert.deepEqual([r.status, r.questions], ["due_changed", []]);
    const { styleSummary } = await metrics();
    assert.equal(styleSummary.length, 2, "the database and which cohort and activity: no district, zone, date or status");
  }));
