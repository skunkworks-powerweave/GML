// Trainers review ASCEND work (cycle 1, package P5): who may, what they are sent,
// the two actions, and what the participant is told. The libraries, the real
// pages and the real form action against Postgres. All text is invented; each
// private text carries its own marker word.

import { stubSupabaseServer, request, resetRequest, render, withAppRouter, decodeEntities } from "./_ui.js";
import { signIn, outcome, closeAppDb, form } from "./_server-actions.js";
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { Client } from "pg";
import { connect, needsDatabase, withClient } from "./_harness.js";
import { appDb, day } from "./_review-world.js";
import { ASCEND, definition, workbookWorld, type Person, type Workbook, type DonePolicy } from "./_workbook-world.js";

stubSupabaseServer();
const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});
beforeEach(() => {
  resetRequest();
  signIn(null);
});

const APP = "../../apps/web/src/app/(authenticated)";
const lib = () => import("../../apps/web/src/lib/workbook/review.ts");
const rights = () => import("../../apps/web/src/lib/programmes/review.ts");
const listPage = () => import(`${APP}/programmes/review/page.tsx`);
const workPage = () => import(`${APP}/programmes/review/[enrolment]/[activity]/page.tsx`);
const actions = () => import(`${APP}/programmes/review/actions.ts`);
const adminSubmissionPage = () => import(`${APP}/admin/programmes/submissions/[id]/page.tsx`);
const activityPage = () => import(`${APP}/programmes/learn/[module]/[activity]/page.tsx`);
const taskListPage = () => import(`${APP}/programmes/assignments/page.tsx`);
const recordPage = () => import(`${APP}/record/page.tsx`);
const db = () => appDb() as never;

type World = Awaited<ReturnType<typeof workbookWorld>>;
type Actor = { id: string; role: string };
type Query = Record<string, string>;

const inWorld = (label: string, body: (x: World, c: Client) => Promise<void>) =>
  withClient(async (c) => {
    const x = await workbookWorld(c, label);
    try {
      await body(x, c);
    } finally {
      await x.finish();
    }
  });

const member = (p: Person): Actor => ({ id: p.user, role: "member" });

/** A login with a programme role: a trainer of `cohort` with the tick, unless `values` say otherwise. */
async function trainer(x: World, name: string, cohort: string | null, values: Record<string, unknown> = {}): Promise<Actor & { roleId: string }> {
  const id = await x.f.user("member", name);
  const roleId = await x.f.row("programme_staff", { user_id: id, programme_id: ASCEND, cohort_id: cohort, staff_role: "trainer", reviews_submissions: true, ...values });
  return { id, role: "member", roleId };
}

/** A participant of `cohort` with her consent on file. */
async function participant(x: World, name: string, cohortId?: string) {
  const p = await x.person(name, cohortId ? { cohortId } : {});
  await x.consent(p);
  return p;
}

async function released(x: World, policy: DonePolicy = "submit", def: unknown = definition(), cohort = x.cohort): Promise<Workbook> {
  const activity = await x.activity(policy);
  const version = await x.version(activity, { definition: def });
  return { activity, version, cohort, policy, ...(await x.release(activity, version, policy, { cohort })) };
}

/** She does the activity: ticks it (confirm), or sends her answers. */
async function finishes(x: World, p: Person, w: Workbook, answers?: unknown): Promise<string | null> {
  if (w.policy === "confirm") {
    await x.start(p, w, { done_at: new Date().toISOString() });
    return null;
  }
  await x.start(p, w);
  const id = await x.draft(p, w, answers);
  await x.submit(p, id);
  return id;
}

/** A definition of one part with exactly these blocks. */
const only = (blocks: unknown[], title = "Invented activity") => ({ schema: 1, title: { en: title }, purpose: { en: "Invented purpose." }, parts: [{ id: "one", title: { en: "One" }, blocks }] });
const NOTE = (id: string) => ({ id, type: "note", label: { en: `Box ${id}` } });
const LONG = (id: string) => ({ id, type: "longText", label: { en: `Question ${id}` }, required: false });
const TICK = { id: "seen", type: "acknowledge", label: { en: "I have done this" }, required: true };
const UPLOAD = { id: "proof", type: "upload", label: { en: "Your file" } };

async function view(who: Actor | null, load: () => Promise<unknown>) {
  signIn(who);
  return outcome(async () => render(withAppRouter(await (load as () => Promise<React.ReactElement>)())));
}
const html = (r: Awaited<ReturnType<typeof view>>) => {
  assert.equal(r.kind, "returned", JSON.stringify(r));
  return String((r as { value: unknown }).value);
};
const text = (h: string) => decodeEntities(h.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();

const list = (who: Actor | null, sp: Query = {}) => view(who, async () => (await listPage()).default({ searchParams: Promise.resolve(sp) }));
const work = (who: Actor | null, enrolment: string, activity: string, sp: Query = {}) =>
  view(who, async () => (await workPage()).default({ params: Promise.resolve({ enrolment, activity }), searchParams: Promise.resolve(sp) }));
const adminView = (who: Actor, id: string) => view(who, async () => (await adminSubmissionPage()).default({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) }));
const post = async (who: Actor | null, fields: Record<string, string>) => {
  signIn(who);
  return outcome(async () => (await actions()).reviewAction(form(fields)));
};

const record = async (who: Actor, p: Person, w: Workbook, submissionId: string | null, comment?: string, on: unknown = db()) =>
  (await lib()).recordReview(on as never, who, { enrolmentId: p.enrolment, activityId: w.activity, submissionId, comment });
const workOf = async (who: Actor, p: Person, w: Workbook) => (await lib()).reviewWork(db(), who, p.enrolment, w.activity);
const cohortsOf = async (who: Actor) => (await (await lib()).reviewingCohorts(db(), who.id)).map((c) => c.id);
const words = async (who: Actor, cohort: string) => {
  const progress = await (await lib()).cohortProgress(db(), who.id, cohort);
  return progress && Object.fromEntries(progress.people.map((p) => [p.enrolmentId, p.words]));
};

const reviews = async (c: Client, p: Person) =>
  (await c.query(`SELECT activity_id, kind, submission_id, comment, reviewer_user_id FROM workbook_reviews WHERE enrolment_id = $1 ORDER BY created_at`, [p.enrolment])).rows;
const notices = async (c: Client, p: Person) => (await c.query(`SELECT id, kind, subject, body, entity_type, entity_id FROM notifications WHERE user_id = $1 ORDER BY created_at`, [p.user])).rows;
const reads = async (c: Client, submission: string) =>
  (await c.query(`SELECT user_id, entity_type, metadata FROM audit_log WHERE action = 'assignment.answers_read' AND entity_id = $1 ORDER BY created_at`, [submission])).rows;

// ── who ─────────────────────────────────────────────────────────────────────

test("only a live reviewing role with a named cohort opens a cohort's work, wherever it is asked", { skip }, () =>
  inWorld("wbr-right", async (x, c) => {
    const elsewhere = await x.newCohort("other");
    const her = await participant(x, "her");
    const w = await released(x);
    const sent = (await finishes(x, her, w))!;

    const mine = await trainer(x, "mine", x.cohort);
    const theirs = await trainer(x, "theirs", elsewhere);
    const loose = await trainer(x, "loose", null);
    const ended = await trainer(x, "ended", x.cohort, { valid_from: day(-10), valid_to: day(-1) });
    const unticked = await trainer(x, "unticked", x.cohort, { reviews_submissions: false });
    const aide = await trainer(x, "aide", x.cohort, { staff_role: "assistant_trainer", reviews_submissions: false });

    const { isReviewer, mayReviewSubmission, reviewersOf } = await rights();
    assert.deepEqual(await cohortsOf(mine), [x.cohort]);
    assert.equal(await mayReviewSubmission(db(), mine.id, sent), true, "her file downloads ask this too");
    assert.deepEqual(await reviewersOf(db(), sent), [mine.id], "and so do notifications");
    assert.equal((await workOf(mine, her, w))?.action, "review");

    assert.deepEqual(await cohortsOf(theirs), [elsewhere]);
    for (const who of [theirs, loose, ended, unticked, aide]) {
      assert.equal(await mayReviewSubmission(db(), who.id, sent), false);
      assert.equal(await words(who, x.cohort), null);
      assert.equal(await workOf(who, her, w), null);
      assert.deepEqual(await record(who, her, w, sent, "no"), { ok: false, error: "not_found" });
      assert.equal((await work(who, her.enrolment, w.activity)).kind, "notFound", "the direct address");
    }
    for (const who of [loose, ended, unticked, aide]) {
      assert.deepEqual(await cohortsOf(who), []);
      assert.equal(await isReviewer(db(), who.id), false, "a role without a cohort is no reviewing role for ASCEND");
      assert.equal((await list(who)).kind, "notFound");
    }
    assert.equal((await list(theirs, { cohort: x.cohort })).kind, "notFound", "another cohort by its id");
    assert.equal((await list(null)).kind, "redirect");
    assert.equal((await work(null, her.enrolment, w.activity)).kind, "redirect");
    assert.deepEqual(await reviews(c, her), []);

    // The role ends, then the tick goes, while her page is open: the next click is refused.
    assert.match(text(html(await work(mine, her.enrolment, w.activity))), /Mark as reviewed/);
    await c.query(`UPDATE programme_staff SET valid_from = $2, valid_to = $3 WHERE id = $1`, [mine.roleId, day(-10), day(-1)]);
    assert.deepEqual(await record(mine, her, w, sent), { ok: false, error: "not_found" });
    assert.equal((await work(mine, her.enrolment, w.activity)).kind, "notFound");
    await c.query(`UPDATE programme_staff SET valid_to = NULL, reviews_submissions = false WHERE id = $1`, [mine.roleId]);
    assert.deepEqual(await record(mine, her, w, sent), { ok: false, error: "not_found" });
    assert.equal(await mayReviewSubmission(db(), mine.id, sent), false);
    assert.deepEqual(await reviews(c, her), []);
  }));

test("one word per person and task; a draft, a note or a start says nothing; a person who left, and her own work, are not listed", { skip }, () =>
  inWorld("wbr-words", async (x, c) => {
    const [a, b, drafted, excused] = [await released(x), await released(x, "confirm"), await released(x), await released(x)];
    const her = await participant(x, "her");
    const left = await participant(x, "left");
    // A trainer who takes part herself: a participant and a reviewer of the same cohort.
    const both = await participant(x, "both");
    const dual: Actor = member(both);
    await x.f.row("programme_staff", { user_id: both.user, programme_id: ASCEND, cohort_id: x.cohort, staff_role: "trainer", reviews_submissions: true });
    const mine = await trainer(x, "mine", x.cohort);

    const sent = (await finishes(x, her, a))!;
    await finishes(x, her, b);
    await x.start(her, drafted);
    await x.draft(her, drafted);
    await x.note(her, drafted);
    await x.savedCopy(her, drafted);
    await x.start(her, excused, { exempt_at: new Date().toISOString(), exempt_reason: "invented", exempt_by_user_id: x.admin });
    const theirs = (await finishes(x, left, a))!;
    const own = (await finishes(x, both, a))!;

    const of = async () => (await words(mine, x.cohort))![her.enrolment];
    assert.deepEqual(await of(), { [a.activity]: "submitted", [b.activity]: "done", [drafted.activity]: "notSubmitted", [excused.activity]: "exempt" });

    assert.deepEqual(await record(mine, her, a, sent, "Invented words for her"), { ok: true });
    assert.deepEqual(await record(mine, her, b, null), { ok: true });
    assert.deepEqual(await of(), { [a.activity]: "reviewed", [b.activity]: "acknowledged", [drafted.activity]: "notSubmitted", [excused.activity]: "exempt" });

    // Nothing to say about work that was not finished.
    assert.equal((await workOf(mine, her, drafted))?.action, null);
    assert.deepEqual(await record(mine, her, drafted, null), { ok: false, error: "not_ready" });
    assert.deepEqual(await record(mine, her, excused, null), { ok: false, error: "not_ready" });

    // Her own work: not in her list, no page, no review, whichever login asks.
    assert.equal((await words(dual, x.cohort))![both.enrolment], undefined);
    assert.equal(await workOf(dual, both, a), null);
    assert.deepEqual(await record(dual, both, a, own, "me"), { ok: false, error: "not_found" });
    assert.equal((await work(dual, both.enrolment, a.activity)).kind, "notFound");
    assert.equal((await words(dual, x.cohort))![her.enrolment]![a.activity], "reviewed");

    // She leaves the programme: the trainer sees nothing more of her, from the next click.
    const { mayReviewSubmission } = await rights();
    assert.equal(await mayReviewSubmission(db(), mine.id, theirs), true);
    assert.equal((await work(mine, left.enrolment, a.activity)).kind, "returned");
    for (const status of ["withdrawn", "not_completed"]) {
      await x.setStatus(left, status);
      assert.equal((await words(mine, x.cohort))![left.enrolment], undefined, status);
      assert.equal(await mayReviewSubmission(db(), mine.id, theirs), false, status);
      assert.equal((await work(mine, left.enrolment, a.activity)).kind, "notFound", status);
      assert.deepEqual(await record(mine, left, a, theirs), { ok: false, error: "not_found" }, status);
      assert.deepEqual(await record({ id: x.admin, role: "programme_admin" }, left, a, theirs), { ok: false, error: "not_found" }, status);
    }
    await x.setStatus(left, "completed");
    assert.deepEqual(await record(mine, left, a, theirs), { ok: true }, "a participant who completed stays visible");
    assert.equal((await reviews(c, both)).length, 0);
  }));

test("a withdrawn or erased consent closes the answers and the action at once", { skip }, () =>
  inWorld("wbr-consent", async (x, c) => {
    const w = await released(x);
    const her = await x.person("her");
    const consent = await x.consent(her);
    const sent = (await finishes(x, her, w, { pick: ["no"], why: "Invented marker-consent" }))!;
    const mine = await trainer(x, "mine", x.cohort);
    assert.match(text(html(await work(mine, her.enrolment, w.activity))), /marker-consent/);

    await c.query(`UPDATE consent_documents SET status = 'withdrawn', withdrawn_at = now() WHERE id = $1`, [consent]);
    const page = text(html(await work(mine, her.enrolment, w.activity)));
    assert.doesNotMatch(page, /marker-consent|Mark as reviewed|Acknowledge/);
    assert.match(page, /consent no longer stands/);
    const got = await workOf(mine, her, w);
    assert.deepEqual([got?.action, got?.submission?.withheld, got?.submission?.answers], [null, true, null]);
    assert.deepEqual(await record(mine, her, w, sent), { ok: false, error: "no_consent" });
    assert.deepEqual(await record({ id: x.admin, role: "programme_admin" }, her, w, sent), { ok: false, error: "no_consent" });
    assert.deepEqual(await reviews(c, her), []);

    // Reviewed before: the comment can quote an answer, so it closes too. The day of the review stays.
    const two = await x.person("two");
    const theirs = await x.consent(two);
    const done = (await finishes(x, two, w, { pick: ["no"], why: "Invented" }))!;
    assert.deepEqual(await record(mine, two, w, done, "Invented marker-comment"), { ok: true });
    assert.match(text(html(await work(mine, two.enrolment, w.activity))), /marker-comment/);
    await c.query(`UPDATE consent_documents SET status = 'withdrawn', withdrawn_at = now() WHERE id = $1`, [theirs]);
    assert.doesNotMatch(text(html(await work(mine, two.enrolment, w.activity))), /marker-comment/);
    const after = await workOf(mine, two, w);
    assert.deepEqual([Boolean(after?.review?.at), after?.review?.comment], [true, null]);

    // The words on an earlier attempt can quote it just as well. The database makes a second attempt only of a task that
    // needs an approval, so this one is put there past its rules.
    const three = await x.person("three");
    const consent3 = await x.consent(three);
    const first = (await finishes(x, three, w, { pick: ["no"], why: "Invented" }))!;
    await c.query("SET session_replication_role = replica");
    await c.query("UPDATE assignment_submissions SET status = 'changes_requested', decided_at = now(), decided_by_user_id = submitted_by_user_id, feedback = 'Invented marker-earlier' WHERE id = $1", [first]);
    const second = (
      await c.query(
        `INSERT INTO assignment_submissions (assignment_id, programme_id, enrolment_id, attempt, status, submitted_at, submitted_by_user_id, activity_version_id, answers, revision)
         SELECT assignment_id, programme_id, enrolment_id, 2, 'submitted', submitted_at, submitted_by_user_id, activity_version_id, answers, revision FROM assignment_submissions WHERE id = $1 RETURNING id`,
        [first],
      )
    ).rows[0].id as string;
    await c.query("RESET session_replication_role");
    const { submissionForReview } = await import("../../apps/web/src/lib/programmes/submission.ts");
    const earlier = async () => (await submissionForReview(db() as never, second))?.earlier.map((e) => [e.attempt, e.feedback]);
    assert.deepEqual(await earlier(), [[1, "Invented marker-earlier"]]);
    await c.query(`UPDATE consent_documents SET status = 'withdrawn', withdrawn_at = now() WHERE id = $1`, [consent3]);
    assert.deepEqual(await earlier(), [[1, null]]);
  }));

// ── the two actions ─────────────────────────────────────────────────────────

test("which action a task gets comes from the released version's blocks and its done policy", { skip }, () =>
  inWorld("wbr-action", async (x, c) => {
    const her = await participant(x, "her");
    const mine = await trainer(x, "mine", x.cohort);
    // A release with no question and no upload box can only be "confirm": the ticked tasks.
    const ticked = await released(x, "confirm", only([TICK]));
    const hidden = await released(x, "confirm", only([NOTE("inner"), TICK]));
    const mixed = await released(x);
    const files = await released(x, "submit", only([UPLOAD, LONG("short"), NOTE("inner")]));
    for (const w of [ticked, hidden, mixed]) await finishes(x, her, w);
    await finishes(x, her, files, { short: "Invented short words" });

    const of = async (w: Workbook) => {
      const got = (await workOf(mine, her, w))!;
      return [got.action, got.privateParts];
    };
    assert.deepEqual(await of(ticked), ["acknowledge", false]);
    assert.deepEqual(await of(hidden), ["acknowledge", true]);
    assert.deepEqual(await of(mixed), ["review", true]);
    assert.deepEqual(await of(files), ["review", true]);

    const page = text(html(await work(mine, her.enrolment, hidden.activity)));
    assert.match(page, /written parts of this task are private/);
    assert.match(page, /Acknowledge/);
    assert.doesNotMatch(page, /Mark as reviewed|Comment for the participant/);
    const idOf = async (w: Workbook) => (await c.query(`SELECT id FROM assignment_submissions WHERE assignment_id = $1`, [w.assignment])).rows[0].id as string;
    assert.deepEqual(await record(mine, her, hidden, null, "a comment"), { ok: false, error: "no_comment" });
    assert.deepEqual(await record(mine, her, hidden, null), { ok: true });

    // Later every box of the mixed task is private: only Acknowledge is left, and no older answer is shown.
    const v2 = await x.version(mixed.activity, { definition: only([NOTE("why"), NOTE("pick")]) });
    await c.query(`UPDATE workbook_releases SET version_id = $2 WHERE id = $1`, [mixed.release, v2]);
    const later = (await workOf(mine, her, mixed))!;
    assert.deepEqual([later.action, later.privateParts, later.submission?.answers], ["acknowledge", true, {}]);
    assert.doesNotMatch(text(html(await work(mine, her.enrolment, mixed.activity))), /Invented answer|Say why|Pick one/);
    assert.deepEqual(await record(mine, her, mixed, await idOf(mixed), "a comment"), { ok: false, error: "no_comment" });
    assert.deepEqual(await record(mine, her, mixed, await idOf(mixed)), { ok: true });
    assert.equal((await words(mine, x.cohort))![her.enrolment]![mixed.activity], "acknowledged");
    assert.equal((await words(mine, x.cohort))![her.enrolment]![hidden.activity], "acknowledged");
  }));

test("a task that needs an approval keeps the approvals queue: no review and no acknowledgement here", { skip }, () =>
  inWorld("wbr-approve", async (x, c) => {
    const her = await participant(x, "her");
    const mine = await trainer(x, "mine", x.cohort);
    const w = await released(x, "approve");
    const sent = (await finishes(x, her, w))!;
    assert.equal((await workOf(mine, her, w))?.action, null);
    assert.equal((await words(mine, x.cohort))![her.enrolment]![w.activity], "submitted");
    assert.deepEqual(await record(mine, her, w, sent), { ok: false, error: "not_ready" });
    assert.deepEqual(await reviews(c, her), []);
  }));

test("the words of such a request go with the answers when consent ends, for everybody who decides", { skip }, () =>
  inWorld("wbr-words", async (x, c) => {
    const her = await x.person("her");
    const consent = await x.consent(her);
    const mine = await trainer(x, "mine", x.cohort);
    const admin = { id: x.admin, role: "programme_admin" };
    const sent = (await finishes(x, her, await released(x, "approve")))!;
    const other = await x.f.user("member", "other");
    const decided = { status: "approved", submitted_by_user_id: her.user, decided_by_user_id: mine.id, decided_at: new Date().toISOString() };
    await c.query("DELETE FROM approvals WHERE item_id = $1", [sent]);
    const request = await x.f.row("approvals", { item_type: "assignment_submission", item_id: sent, ...decided, note: "Invented marker-note", comment: "Invented marker-words" });
    // A request about anything else keeps its words.
    await x.f.row("approvals", { item_type: "session", item_id: other, ...decided, comment: "Invented marker-session" });

    const queue = (who: Actor) => view(who, async () => (await import(`${APP}/approvals/page.tsx`)).default({ searchParams: Promise.resolve({ status: "approved" }) }));
    const one = (who: Actor) => view(who, async () => (await import(`${APP}/approvals/[id]/page.tsx`)).default({ params: Promise.resolve({ id: request }) }));
    const table = async () => {
      signIn(admin);
      const { GET } = await import("../../apps/web/src/app/api/admin/data/[entity]/export/route.ts");
      return (await GET(new Request("http://app.test/api/admin/data/approvals/export"), { params: Promise.resolve({ entity: "approvals" }) })).text();
    };
    // The phone's page (api/app/v1/reviews/[id]) sends what openApproval gives.
    const { openApproval } = await import(`${APP}/approvals/data.ts`);
    const opened = async (who: Actor) => {
      const o = (await openApproval(db(), who, request))!;
      return [o.approval.note, o.approval.comment, ...o.history.flatMap((h: { note: string | null; comment: string | null }) => [h.note, h.comment])];
    };
    for (const who of [mine, admin]) {
      assert.match(text(html(await one(who))), /marker-note.*marker-words/);
      assert.deepEqual(await opened(who), ["Invented marker-note", "Invented marker-words", "Invented marker-note", "Invented marker-words"]);
    }
    await c.query(`UPDATE consent_documents SET status = 'withdrawn', withdrawn_at = now() WHERE id = $1`, [consent]);
    for (const who of [mine, admin]) {
      assert.doesNotMatch(text(html(await one(who))), /marker-(note|words)/);
      assert.deepEqual(await opened(who), [null, null, null, null]);
      const list = html(await queue(who));
      assert.match(list, new RegExp(request), "the request itself is still listed");
      assert.doesNotMatch(text(list), /marker-(note|words)/);
    }
    assert.match(text(html(await queue(admin))), /marker-session/);
    const csv = await table();
    assert.match(csv, /marker-session/);
    assert.doesNotMatch(csv, /marker-(note|words)/);
  }));

// ── what the server sends ───────────────────────────────────────────────────

test("no private text, draft, saved copy or older private version reaches a trainer or an administrator", { skip }, () =>
  inWorld("wbr-secret", async (x, c) => {
    const her = await participant(x, "her");
    const mine = await trainer(x, "mine", x.cohort);
    const admin: Actor = { id: x.admin, role: "programme_admin" };
    const secrets = ["zq-note", "zq-turned-private", "zq-was-private", "zq-saved", "zq-draft", "zq-older-version", "zq-hidden-branch"];
    const clean = (where: string, said: unknown) => {
      const all = typeof said === "string" ? said : JSON.stringify(said);
      for (const secret of secrets) assert.ok(!all.includes(secret), `${secret} reached ${where}`);
    };

    const activity = await x.activity("submit");
    const block = (parts: unknown[]) => only(parts, "Invented mixed activity");
    const pick = { id: "pick", type: "choice", label: { en: "Pick one" }, multiple: false, required: false, options: [{ id: "yes", label: { en: "Yes" } }, { id: "no", label: { en: "No" } }] };
    const branch = { ...LONG("branch"), showIf: { block: "pick", is: ["yes"] } };
    const v0 = await x.version(activity, { definition: block([NOTE("old-box")]) });
    const v1 = await x.version(activity, { definition: block([pick, branch, LONG("why"), LONG("turns"), NOTE("opens"), NOTE("own-note")]) });
    const w: Workbook = { activity, version: v1, cohort: x.cohort, policy: "submit", ...(await x.release(activity, v1, "submit")) };

    await x.start(her, w);
    await x.note(her, w, "zq-note");
    await x.note(her, w, "zq-was-private", { block_id: "opens" });
    await x.note(her, w, "zq-older-version", { block_id: "old-box", version_id: v0 });
    await x.savedCopy(her, w, { why: "zq-saved" });
    const sent = await x.draft(her, w, { pick: ["no"], why: "public-marker", turns: "zq-turned-private", branch: "zq-hidden-branch" });
    await x.submit(her, sent);
    const other = await released(x);
    await x.start(her, other);
    await x.draft(her, other, { pick: ["yes"], why: "zq-draft" });
    // Today one of her answered boxes is private, and a private one is a question.
    const v2 = await x.version(activity, { definition: block([pick, branch, LONG("why"), NOTE("turns"), LONG("opens"), NOTE("own-note")]) });
    await c.query(`UPDATE workbook_releases SET version_id = $2 WHERE id = $1`, [w.release, v2]);

    const { submissionForReview } = await import("../../apps/web/src/lib/programmes/submission.ts");
    const data = await submissionForReview(db(), sent);
    clean("submissionForReview", data);
    assert.deepEqual([data?.answers, data?.privateParts], [{ pick: ["no"], why: "public-marker" }, true]);
    clean("the trainer's data", await workOf(mine, her, w));
    clean("the administrator's data", await workOf(admin, her, w));
    clean("the progress table", await (await lib()).cohortProgress(db(), mine.id, x.cohort));
    for (const [who, sp] of [[mine, {}], [mine, { new: "1" }], [mine, { task: activity }]] as const) clean("the list page", html(await list(who, sp as Query)));
    clean("her other task's page", html(await work(mine, her.enrolment, other.activity)));
    const page = html(await work(mine, her.enrolment, w.activity));
    clean("the work page", page);
    assert.match(text(page), /public-marker/);
    assert.match(text(page), /This task also has private parts\. Only the participant can read them\./);
    const admins = html(await adminView(admin, sent));
    clean("the administrator's page", admins);
    assert.match(text(admins), /public-marker/);
    assert.match(text(admins), /This task also has private parts/);
    assert.equal((await post(mine, { enrolment: her.enrolment, activity, submission: sent, comment: "Invented words" })).kind, "redirect");
    clean("the work page afterwards", html(await work(mine, her.enrolment, activity, { saved: "1" })));

    const { GET } = await import("../../apps/web/src/app/api/admin/programmes/workbook/export/route.ts");
    signIn(admin);
    clean("the progress download", await (await GET(new Request(`http://test/api/admin/programmes/workbook/export?cohort=${x.cohort}`))).text());
    const people = [her.user, mine.id, admin.id];
    clean("notifications", (await c.query(`SELECT subject, body FROM notifications WHERE user_id = ANY($1)`, [people])).rows);
    clean("audit rows", (await c.query(`SELECT action, metadata FROM audit_log WHERE user_id = ANY($1) OR entity_id = ANY($2)`, [people, [sent, her.enrolment, activity]])).rows);
  }));

// ── saving ──────────────────────────────────────────────────────────────────

test("two trainers in the same second: one is recorded, one notice, one audit row", { skip }, () =>
  inWorld("wbr-race", async (x, c) => {
    const her = await participant(x, "her");
    const first = await trainer(x, "first", x.cohort);
    const second = await trainer(x, "second", x.cohort);
    const sentTask = await released(x);
    const tickTask = await released(x, "confirm", only([TICK]));
    const sent = (await finishes(x, her, sentTask))!;
    await finishes(x, her, tickTask);

    const holder = await connect();
    try {
      for (const [w, submission, lock] of [
        [sentTask, sent, [`SELECT 1 FROM assignment_submissions WHERE id = $1 FOR UPDATE`, sent]],
        [tickTask, null, [`SELECT 1 FROM programme_enrolments WHERE id = $1 FOR UPDATE`, her.enrolment]],
      ] as const) {
        await holder.query("BEGIN");
        await holder.query(lock[0], [lock[1]]);
        // The app's pool gives each call its own connection; both wait for the same row.
        const both = Promise.all([record(first, her, w, submission), record(second, her, w, submission)]);
        for (const until = Date.now() + 10_000; ; ) {
          const { rows } = await c.query(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0`);
          if (rows[0].n >= 2) break;
          assert.ok(Date.now() < until, "both wait");
          await new Promise((r) => setTimeout(r, 20));
        }
        await holder.query("COMMIT");
        assert.deepEqual((await both).map((r) => (r.ok ? "ok" : r.error)).sort(), ["already_reviewed", "ok"]);
      }
    } finally {
      await holder.end();
    }
    assert.equal((await reviews(c, her)).length, 2);
    assert.equal((await notices(c, her)).length, 2);
    const audit = await c.query(`SELECT action FROM audit_log WHERE user_id = ANY($1) AND action LIKE 'workbook.%' ORDER BY action`, [[first.id, second.id]]);
    assert.deepEqual(audit.rows.map((r) => r.action), ["workbook.acknowledged", "workbook.reviewed"]);
  }));

test("the same save again changes nothing; another one is refused; a comment that is too long is refused", { skip }, () =>
  inWorld("wbr-retry", async (x, c) => {
    const her = await participant(x, "her");
    const mine = await trainer(x, "mine", x.cohort);
    const next = await trainer(x, "next", x.cohort);
    const w = await released(x);
    const sent = (await finishes(x, her, w))!;
    assert.deepEqual(await record(mine, her, w, sent, "x".repeat(2001)), { ok: false, error: "too_long" });
    assert.deepEqual(await record(mine, her, w, "00000000-0000-0000-0000-000000000000"), { ok: false, error: "not_found" }, "an attempt that is not hers");
    assert.deepEqual(await record(mine, her, w, null), { ok: false, error: "not_ready" });
    assert.deepEqual(await record(mine, her, w, sent, "  Invented words \r\n"), { ok: true });
    assert.deepEqual(await record(mine, her, w, sent, "Invented words"), { ok: true });
    assert.deepEqual(await record(mine, her, w, sent, "Other words"), { ok: false, error: "already_reviewed" });
    assert.deepEqual(await record(next, her, w, sent, "Invented words"), { ok: false, error: "already_reviewed" });
    assert.deepEqual(await reviews(c, her), [{ activity_id: w.activity, kind: "reviewed", submission_id: sent, comment: "Invented words", reviewer_user_id: mine.id }]);
    assert.equal((await notices(c, her)).length, 1);
    assert.equal((await workOf(next, her, w))?.action, null, "nothing left to do");
    assert.doesNotMatch(text(html(await work(next, her.enrolment, w.activity))), /Mark as reviewed/);
  }));

test("a review changes no status, no count and no progress, and makes no approval request", { skip }, () =>
  inWorld("wbr-still", async (x, c) => {
    const her = await participant(x, "her");
    const mine = await trainer(x, "mine", x.cohort);
    const w = await released(x);
    const tick = await released(x, "confirm", only([TICK]));
    const sent = (await finishes(x, her, w))!;
    await finishes(x, her, tick);
    const { workbookHome } = await import("../../apps/web/src/lib/workbook/state.ts");
    const snapshot = async () => ({
      attempt: (await c.query(`SELECT status, decided_at, decided_by_user_id, feedback, revision, updated_at FROM assignment_submissions WHERE id = $1`, [sent])).rows,
      progress: (await c.query(`SELECT * FROM workbook_progress WHERE enrolment_id = $1 ORDER BY activity_id`, [her.enrolment])).rows,
      approvals: (await c.query(`SELECT count(*)::int AS n FROM approvals WHERE item_id = $1`, [sent])).rows,
      home: await workbookHome(db(), her.user),
    });
    const before = await snapshot();
    assert.deepEqual(await record(mine, her, w, sent, "Invented words"), { ok: true });
    assert.deepEqual(await record(mine, her, tick, null), { ok: true });
    assert.deepEqual(await snapshot(), before);
  }));

test("the page asks a second time, saves by the form, and says so", { skip }, () =>
  inWorld("wbr-form", async (x, c) => {
    const her = await participant(x, "her");
    const mine = await trainer(x, "mine", x.cohort);
    const stranger = await trainer(x, "stranger", await x.newCohort("other"));
    const w = await released(x);
    const sent = (await finishes(x, her, w))!;
    const page = html(await work(mine, her.enrolment, w.activity));
    assert.match(page, /<details[\s>]/);
    assert.match(text(page), /Comment for the participant/);
    assert.match(text(page), /Mark as reviewed This cannot be changed later\. Save\? Save/);

    const fields = { enrolment: her.enrolment, activity: w.activity, submission: sent, comment: "Invented words" };
    assert.equal((await post(null, fields)).kind, "redirect");
    const refused = await post(stranger, fields);
    assert.match(JSON.stringify(refused), /error=not_found/);
    assert.deepEqual(await reviews(c, her), []);
    const saved = await post(mine, fields);
    assert.deepEqual(saved, { kind: "redirect", location: `/programmes/review/${her.enrolment}/${w.activity}?saved=1` });
    const after = text(html(await work(mine, her.enrolment, w.activity, { saved: "1" })));
    assert.match(after, /Saved/);
    assert.match(after, /Reviewed on \d{1,2} \w+ \d{4}/);
    assert.match(after, /Invented words/);
    assert.doesNotMatch(after, /Mark as reviewed/);
    const late = await trainer(x, "late", x.cohort);
    assert.match(JSON.stringify(await post(late, { ...fields, comment: "Second words" })), /error=already_reviewed/);
    assert.match(text(html(await work(late, her.enrolment, w.activity, { error: "already_reviewed" }))), /already been reviewed/);
  }));

test("an administrator reviews from the submission page, in either cohort", { skip }, () =>
  inWorld("wbr-admin", async (x, c) => {
    const elsewhere = await x.newCohort("other");
    const her = await participant(x, "her", elsewhere);
    const w = await released(x, "submit", definition(), elsewhere);
    const sent = (await finishes(x, her, w))!;
    for (const role of ["programme_admin", "super_admin"]) {
      const admin: Actor = { id: await x.f.user(role, role), role };
      assert.match(text(html(await adminView(admin, sent))), /Mark as reviewed|Reviewed on/);
      if (role === "super_admin") break;
      const done = await post(admin, { enrolment: her.enrolment, activity: w.activity, submission: sent, comment: "Invented words", from: "admin" });
      assert.deepEqual(done, { kind: "redirect", location: `/admin/programmes/submissions/${sent}?saved=1` });
    }
    const [one] = await reviews(c, her);
    assert.equal(one.kind, "reviewed");
    // A token that says administrator is not enough: the account is asked.
    assert.equal(await workOf({ id: her.user, role: "programme_admin" }, her, w), null);
    const gone: Actor = { id: await x.f.user("programme_admin", "gone"), role: "programme_admin" };
    await c.query(`UPDATE users SET active = false WHERE id = $1`, [gone.id]);
    assert.equal(await workOf(gone, her, w), null);
  }));

// ── what the participant is told ────────────────────────────────────────────

test("the participant sees date and words, or that the trainer has seen it, and no Approved anywhere", { skip }, () =>
  inWorld("wbr-told", async (x, c) => {
    const her = await participant(x, "her");
    const other = await participant(x, "other");
    const mine = await trainer(x, "mine", x.cohort);
    const w = await released(x);
    const tick = await released(x, "confirm", only([TICK], "Invented ticked activity"));
    const sent = (await finishes(x, her, w))!;
    await finishes(x, her, tick);
    await record(mine, her, w, sent, "zq-comment for her");
    await record(mine, her, tick, null);

    const codes = async (b: Workbook) =>
      (await c.query(`SELECT m.code AS module, a.code AS activity FROM workbook_activities a JOIN workbook_modules m ON m.id = a.module_id WHERE a.id = $1`, [b.activity])).rows[0] as { module: string; activity: string };
    const activityOf = async (who: Person, b: Workbook) =>
      text(html(await view(member(who), async () => (await activityPage()).default({ params: Promise.resolve(await codes(b)), searchParams: Promise.resolve({}) }))));
    const reviewed = await activityOf(her, w);
    assert.match(reviewed, /Reviewed on \d{1,2} \w+ \d{4}/);
    assert.match(reviewed, /Words from your reviewer zq-comment for her/);
    const seen = await activityOf(her, tick);
    assert.match(seen, /Your trainer has seen that you finished this\./);
    assert.doesNotMatch(seen, /Reviewed on|Words from your reviewer/);

    const tasks = text(html(await view(member(her), async () => (await taskListPage()).default({ searchParams: Promise.resolve({}) }))));
    assert.match(tasks, /Reviewed/);
    const record_ = text(html(await view(member(her), async () => (await recordPage()).default())));
    assert.match(record_, /Reviewed on/);
    assert.match(record_, /Your trainer has seen that you finished this\./);
    for (const said of [reviewed, seen, tasks, record_]) assert.doesNotMatch(said, /Approved/);
    // Nobody else's page says anything of it.
    assert.doesNotMatch(await activityOf(other, w), /Reviewed on|zq-comment/);

    const got = await notices(c, her);
    assert.deepEqual(got.map((n) => [n.kind, n.entity_type]), [["workbook", "workbook_review"], ["workbook", "workbook_review"]]);
    // Each notice opens the task that was reviewed.
    const { GET: open } = await import("../../apps/web/src/app/api/notifications/[id]/open/route.ts");
    signIn(member(her));
    for (const [i, b] of [w, tick].entries()) {
      const { module, activity } = await codes(b);
      const res = await open(new Request("http://app.test/"), { params: Promise.resolve({ id: got[i].id }) });
      assert.equal(new URL(res.headers.get("location")!).pathname, `/programmes/learn/${module}/${activity}`);
    }
    assert.doesNotMatch(JSON.stringify(got), /zq-comment|Approved/);
    assert.match(got[0].subject, /reviewed/);
  }));

test("each opening of an answer is recorded once, with who and whose and no text", { skip }, () =>
  inWorld("wbr-reads", async (x, c) => {
    const her = await participant(x, "her");
    const mine = await trainer(x, "mine", x.cohort);
    const w = await released(x);
    const tick = await released(x, "confirm", only([TICK]));
    const sent = (await finishes(x, her, w))!;
    await finishes(x, her, tick);
    html(await list(mine));
    assert.deepEqual(await reads(c, sent), [], "the list opens no answer");
    html(await work(mine, her.enrolment, w.activity));
    html(await work(mine, her.enrolment, w.activity));
    html(await adminView({ id: x.admin, role: "programme_admin" }, sent));
    const rows = await reads(c, sent);
    assert.deepEqual(rows.map((r) => [r.user_id, r.entity_type, r.metadata.enrolmentId]), [[mine.id, "assignment_submission", her.enrolment], [x.admin, "assignment_submission", her.enrolment]]);
    assert.doesNotMatch(JSON.stringify(rows), /Invented/);
    html(await work(mine, her.enrolment, tick.activity));
    assert.equal((await c.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'assignment.answers_read' AND user_id = $1`, [mine.id])).rows[0].n, 1, "a ticked task has no answers to read");
  }));

test("the list filters by task and by work not looked at yet, and the menu entry follows the role", { skip }, () =>
  inWorld("wbr-list", async (x, c) => {
    const her = await participant(x, "her");
    const second = await participant(x, "second");
    const mine = await trainer(x, "mine", x.cohort);
    const a = await released(x, "submit", { ...definition(), title: { en: "Invented first task" } });
    const b = await released(x, "submit", { ...definition(), title: { en: "Invented second task" } });
    const film = await x.activity("confirm");
    await x.release(film, await x.version(film, { definition: { ...definition(), title: { en: "Invented film page" } } }), "confirm", { required: false });
    const sent = (await finishes(x, her, a))!;
    const all = html(await list(mine));
    assert.doesNotMatch(text(all), /Invented film page/, "an optional page that is only ticked is no task");
    assert.match(text(all), /Invented first task/);
    assert.match(text(all), /Invented second task/);
    assert.match(text(all), new RegExp(`${her.name}`));
    assert.match(text(all), new RegExp(`${second.name}`));
    assert.doesNotMatch(all, /example\.test/);
    assert.ok(all.includes(`/programmes/review/${her.enrolment}/${a.activity}`), "a link to her sent work");
    const filtered = text(html(await list(mine, { task: b.activity })));
    assert.doesNotMatch(filtered.split("Show")[1] ?? filtered, /Invented first task .*Submitted/);
    const waiting = html(await list(mine, { new: "1" }));
    assert.ok(waiting.includes(`/programmes/review/${her.enrolment}/${a.activity}`), "her sent work waits");
    assert.ok(!waiting.includes(`/programmes/review/${second.enrolment}/`), "nothing of hers waits");
    await record(mine, her, a, sent);
    assert.ok(!html(await list(mine, { new: "1" })).includes(`/programmes/review/${her.enrolment}/`), "looked at");

    const { navFor, tabsFor } = await import("../../apps/web/src/config/nav.ts");
    const hrefs = (ctx: Parameters<typeof navFor>[1]) => navFor("member", ctx).flatMap((s) => s.items).map((i) => i.href);
    assert.ok(hrefs({ reviews: true }).includes("/programmes/review"), "Review in the menu");
    assert.ok(!hrefs({ training: true }).includes("/programmes/review"), "no Review without the role");
    assert.ok(tabsFor("member", { reviews: true }).some((t) => t.href === "/programmes/review"), "a Review tab");
    assert.ok(tabsFor("member", { reviews: true, training: true, learning: true, programmes: true }).length <= 6, "a 360 px bar holds six");
    // Its own word, not "Pending review", in the menu, the tab and the breadcrumb, in all three languages.
    const item = navFor("member", { reviews: true }).flatMap((s) => s.items).find((i) => i.href === "/programmes/review")!;
    const tab = tabsFor("member", { reviews: true }).find((t) => t.href === "/programmes/review")!;
    assert.deepEqual([item.labelKey, tab.labelKey], ["review", "review"]);
    const { loadMessages } = await import("../../apps/web/src/i18n/config.ts");
    const review = (["en", "hi", "bo"] as const).map((l) => loadMessages(l) as unknown as { nav: { review?: string }; crumb: { review?: string } });
    for (const m of review) assert.ok(m.nav.review && m.crumb.review);
    assert.equal(review[0]!.nav.review, "Review");
    assert.equal(new Set(review.map((m) => m.nav.review)).size, 3, "no English copy");
  }));

// ── the role form ───────────────────────────────────────────────────────────

test("the role form and the upload refuse Reviews submissions for ASCEND without a cohort", { skip }, () =>
  inWorld("wbr-staff", async (x, c) => {
    const grid = await import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/actions.ts");
    const { importCsv } = await import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/csv.ts");
    const person = await x.f.user("member", "newtrainer");
    x.f.defer(`DELETE FROM programme_staff WHERE user_id = $1`, [person]);
    signIn({ id: x.admin, role: "programme_admin" });
    type State = { ok?: boolean; error?: string; fieldErrors?: Record<string, string> };
    const base = { entitySlug: "programme-staff", userId: person, programmeId: ASCEND, staffRole: "trainer", engagement: "staff" };
    const create = async (more: Record<string, string>) => (await grid.createRowAction(undefined, form({ ...base, ...more }))) as State;
    const roles = async () => (await c.query(`SELECT id, cohort_id, reviews_submissions FROM programme_staff WHERE user_id = $1`, [person])).rows;

    const no = await create({ reviewsSubmissions: "true" });
    assert.match(no.fieldErrors?.cohortId ?? "", /Choose a cohort/, JSON.stringify(no));
    assert.deepEqual(await roles(), []);
    assert.equal((await create({ cohortId: x.cohort, reviewsSubmissions: "true" })).ok, true);
    const [role] = await roles();
    const widened = (await grid.updateRowAction(undefined, form({ ...base, rowId: role.id, cohortId: "", reviewsSubmissions: "true" }))) as State;
    assert.match(widened.fieldErrors?.cohortId ?? "", /Choose a cohort/, JSON.stringify(widened));
    assert.equal((await roles())[0].cohort_id, x.cohort);
    // Without the tick the cohort may stay empty.
    assert.equal(((await grid.updateRowAction(undefined, form({ ...base, rowId: role.id, cohortId: "", reviewsSubmissions: "false" }))) as State).ok, true);
    const ticked = await importCsv("programme-staff", ["id,reviewsSubmissions", `${role.id},true`].join("\n"));
    assert.match(ticked.errors[0]?.message ?? "", /Choose a cohort/, JSON.stringify(ticked));
    assert.equal((await roles())[0].reviews_submissions, false);
  }));
