// Every older way into an attempt, for a task that belongs to a workbook
// activity (spec 174; plan E3, acceptance S7 and S8): the attempt functions and
// their page actions, the approvals queue, the file upload, the data grid and
// its CSV import, and direct SQL. Then what the older readers and pages show,
// and the grid's answer when an enrolment with workbook records is deleted.
// S1-S6 and S9-S14 are in workbook-submit.test.ts. All text is invented.

import { stubSupabaseServer, request, resetRequest, render, withAppRouter, decodeEntities, attr, elements } from "./_ui.js";
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import type { Client } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { signIn, outcome, closeAppDb, form } from "./_server-actions.js";
import { redirectOf } from "./_admin-fixture.js";
import { needsDatabase, withClient } from "./_harness.js";
import { startFakeStorage } from "./_storage.js";
import { answersOf, ASCEND, daysFromNow, definition, workbookWorld, type Person, type Workbook } from "./_workbook-world.js";
import { loadMessages } from "../../apps/web/src/i18n/config.ts";

stubSupabaseServer();
const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});
beforeEach(() => {
  resetRequest();
  signIn(null);
});

const webRequire = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { createClient } = webRequire("@supabase/supabase-js") as typeof import("@supabase/supabase-js");
const storageAt = (url: string) => createClient(url, "service-role-test-key", { auth: { persistSession: false, autoRefreshToken: false } });

const PAGES = "../../apps/web/src/app/(authenticated)/programmes/assignments";
const GRID = "../../apps/web/src/app/(authenticated)/admin/data/[entity]";
const attemptLib = () => import("../../apps/web/src/lib/assignments.ts");
const readers = () => import("../../apps/web/src/lib/programmes/assignments.ts");
const reviewer = () => import("../../apps/web/src/lib/programmes/submission.ts");
const approvalsLib = () => import("../../apps/web/src/lib/approvals/index.ts");
const documents = () => import("../../apps/web/src/lib/documents.ts");
const gridActions = () => import(`${GRID}/actions.ts`);
const csvImport = () => import(`${GRID}/csv.ts`);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32), Buffer.from("IEND\xaeB`\x82", "latin1")]);

type World = Awaited<ReturnType<typeof workbookWorld>>;
type Db = Parameters<Awaited<ReturnType<typeof attemptLib>>["startAttempt"]>[0];
type Locale = "en" | "hi" | "bo";

const inWorld = (label: string, body: (x: World, db: Db, c: Client) => Promise<void>) =>
  withClient(async (c) => {
    const x = await workbookWorld(c, label);
    try {
      await body(x, drizzle(c) as unknown as Db, c);
    } finally {
      signIn(null);
      await x.finish();
    }
  });

const actor = (p: Person) => ({ id: p.user, role: "member" as const });
const asHer = (p: Person) => signIn({ id: p.user, role: "member" });

const attempt = async (c: Client, id: string) =>
  (await c.query(`SELECT status, revision, answers, body, link_url, submit_key FROM assignment_submissions WHERE id = $1`, [id])).rows[0];
const untouched = { status: "draft", revision: 0, answers: answersOf(), body: null, link_url: null, submit_key: null };

const msg = (locale: Locale, key: string): string => {
  const v = `adminData.${key}`.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], loadMessages(locale));
  assert.equal(typeof v, "string", `${locale}: ${key} is not a message`);
  return v as string;
};

/** Where a grid delete of `rowIds` sent the operator: one row, or the bulk toolbar's. */
async function deleted(entity: string, rowIds: string[], bulk = false): Promise<string | null> {
  const { deleteRowAction, bulkDeleteAction } = await gridActions();
  const location = await redirectOf(
    bulk ? bulkDeleteAction(form({ entitySlug: entity, rowIds })) : deleteRowAction(form({ entitySlug: entity, rowId: rowIds[0]! })),
  );
  return location === null ? null : new URL(location, "http://x").search.slice(1);
}

/** The grid page's red banner for this query, as text, or null without one. */
async function banner(entity: string, query: string, locale: Locale = "en"): Promise<string | null> {
  const { default: AdminGridPage } = await import(`${GRID}/page.tsx`);
  request.cookies = { "gml-device": "desktop" };
  request.locale = locale;
  const html = await render(
    withAppRouter(await AdminGridPage({ params: Promise.resolve({ entity }), searchParams: Promise.resolve(Object.fromEntries(new URLSearchParams(query))) })),
  );
  request.locale = "en";
  const m = /data-testid="grid-error"[^>]*>([^<]*)</.exec(html);
  return m ? decodeEntities(m[1]!) : null;
}

/** An ordinary task of her cohort, and everything written against it goes afterwards. */
async function ordinaryTask(x: World, review: boolean, name = ""): Promise<string> {
  const id = await x.f.row("assignments", { programme_id: ASCEND, cohort_id: x.cohort, title: `Invented ordinary task ${x.t} ${review}${name}`, requires_review: review });
  const mine = `(SELECT id FROM assignment_submissions WHERE assignment_id = $1)`;
  x.f.defer(`DELETE FROM assignment_submissions WHERE assignment_id = $1`, [id]);
  x.f.defer(`DELETE FROM assignment_submission_files WHERE submission_id IN ${mine}`, [id]);
  x.f.defer(`DELETE FROM files WHERE id IN (SELECT file_id FROM assignment_submission_files WHERE submission_id IN ${mine})`, [id]);
  x.f.defer(`DELETE FROM approvals WHERE item_type = 'assignment_submission' AND item_id IN ${mine}`, [id]);
  x.f.defer(`DELETE FROM notifications WHERE entity_id IN (SELECT a.id::text FROM approvals a WHERE a.item_type = 'assignment_submission' AND a.item_id IN ${mine})`, [id]);
  return id;
}

async function upload(submissionId: string) {
  const fd = new FormData();
  fd.set("purpose", "assignment");
  fd.set("submissionId", submissionId);
  fd.set("file", new Blob([PNG], { type: "image/png" }), "photo.png");
  const { POST } = await import("../../apps/web/src/app/api/documents/route.ts");
  return POST(new Request("http://app.test/api/documents", { method: "POST", body: fd, headers: { host: "app.test" } }));
}

test("S7: an ordinary ASCEND task takes text, a link and a file, and refuses an empty attempt, as before", { skip }, async () => {
  await inWorld("wbo-s7", async (x, db, c) => {
    const her = await x.person("her");
    const lib = await attemptLib();
    const { submitForApproval } = await approvalsLib();
    const reviewed = await ordinaryTask(x, true);
    const reflection = await ordinaryTask(x, false);

    const first = await lib.startAttempt(db, actor(her), reviewed);
    assert.ok(first.ok, JSON.stringify(first));
    const id = first.submissionId;
    assert.deepEqual(await submitForApproval(db as never, { itemType: "assignment_submission", itemId: id, actor: actor(her) }), { ok: false, error: "not_allowed" });
    assert.deepEqual(await lib.saveDraft(db, actor(her), id, { body: "Invented text", linkUrl: null }), { ok: true });
    assert.equal((await submitForApproval(db as never, { itemType: "assignment_submission", itemId: id, actor: actor(her) })).ok, true);
    assert.equal((await attempt(c, id)).status, "submitted");

    const second = await lib.startAttempt(db, actor(her), reflection);
    assert.ok(second.ok, JSON.stringify(second));
    const id2 = second.submissionId;
    assert.deepEqual(await lib.submitWithoutReview(db, actor(her), id2), { ok: false, error: "empty" });
    assert.deepEqual(await lib.saveDraft(db, actor(her), id2, { body: null, linkUrl: "https://example.test/invented" }), { ok: true });
    const storage = await startFakeStorage();
    request.supabaseAdmin = storageAt(storage.url);
    try {
      asHer(her);
      assert.equal((await upload(id2)).status, 201);
    } finally {
      request.supabaseAdmin = undefined;
      await storage.close();
    }
    assert.deepEqual(await lib.submitWithoutReview(db, actor(her), id2), { ok: true });
    assert.deepEqual([(await attempt(c, id2)).status, (await attempt(c, id2)).link_url], ["submitted", "https://example.test/invented"]);

    // A file is enough on its own, with review and without.
    const files = await startFakeStorage();
    request.supabaseAdmin = storageAt(files.url);
    try {
      asHer(her);
      for (const review of [true, false]) {
        const only = await lib.startAttempt(db, actor(her), await ordinaryTask(x, review, "file only"));
        assert.ok(only.ok, JSON.stringify(only));
        assert.equal((await upload(only.submissionId)).status, 201);
        const sent = review
          ? await submitForApproval(db as never, { itemType: "assignment_submission", itemId: only.submissionId, actor: actor(her) })
          : await lib.submitWithoutReview(db, actor(her), only.submissionId);
        assert.equal(sent.ok, true, JSON.stringify(sent));
        assert.equal((await attempt(c, only.submissionId)).status, "submitted");
      }
    } finally {
      request.supabaseAdmin = undefined;
      await files.close();
    }
  });
});

test("S8: the old start, save and send, their page actions and the approvals queue refuse a workbook task", { skip }, async () => {
  await inWorld("wbo-s8", async (x, db, c) => {
    const her = await x.person("her");
    const lib = await attemptLib();
    const { submitForApproval } = await approvalsLib();
    const plain = await x.workbook("submit");
    const reviewed = await x.workbook("approve");

    assert.deepEqual(await lib.startAttempt(db, actor(her), plain.assignment!), { ok: false, error: "not_open" }, "nothing started yet");
    const id = await x.draft(her, plain);
    const id2 = await x.draft(her, reviewed);
    assert.deepEqual(await lib.startAttempt(db, actor(her), plain.assignment!), { ok: false, error: "not_open" });
    assert.deepEqual(await lib.saveDraft(db, actor(her), id, { body: "Invented text", linkUrl: null }), { ok: false, error: "not_draft" });
    assert.deepEqual(await lib.saveDraft(db, actor(her), id, { body: null, linkUrl: null }), { ok: false, error: "not_draft" });
    assert.deepEqual(await lib.submitWithoutReview(db, actor(her), id), { ok: false, error: "not_draft" });
    assert.deepEqual(await submitForApproval(db as never, { itemType: "assignment_submission", itemId: id2, actor: actor(her) }), { ok: false, error: "not_allowed" });

    const { startAttemptAction, saveAttemptAction } = await import(`${PAGES}/actions.ts`);
    asHer(her);
    const location = async (run: () => Promise<unknown>) => {
      const r = await outcome(run);
      assert.equal(r.kind, "redirect", JSON.stringify(r));
      return (r as { location: string }).location;
    };
    assert.equal(await location(() => startAttemptAction(form({ assignmentId: plain.assignment! }))), "/programmes/assignments?error=not_open");
    for (const intent of ["save", "submit"]) {
      for (const one of [id, id2]) {
        assert.equal(await location(() => saveAttemptAction(form({ submissionId: one, body: "Invented text", intent }))), `/programmes/assignments/${one}?error=not_draft`);
      }
    }
    assert.deepEqual(await attempt(c, id), untouched);
    assert.deepEqual(await attempt(c, id2), untouched);
    assert.equal((await c.query(`SELECT count(*)::int AS n FROM approvals WHERE item_id = ANY($1)`, [[id, id2]])).rows[0].n, 0);
  });
});

test("S8: no file goes onto a workbook attempt, and nothing is sent to storage first", { skip }, async () => {
  await inWorld("wbo-s8-file", async (x, _db, c) => {
    const her = await x.person("her");
    const w = await x.workbook("submit");
    const id = await x.draft(her, w);
    // Storage that cannot be reached: a request that got that far would answer "storage".
    request.supabaseAdmin = storageAt("http://127.0.0.1:9");
    try {
      const { storeAssignmentFile } = await documents();
      assert.deepEqual(await storeAssignmentFile({ actor: actor(her), submissionId: id, bytes: PNG, filename: "photo.png" }), { ok: false, error: "not_draft" });
      asHer(her);
      const res = await upload(id);
      assert.deepEqual([res.status, await res.json()], [409, { error: "not_draft" }]);
    } finally {
      request.supabaseAdmin = undefined;
    }
    assert.equal((await c.query(`SELECT count(*)::int AS n FROM assignment_submission_files WHERE submission_id = $1`, [id])).rows[0].n, 0);
  });
});

test("S8: the database itself refuses a direct SQL change that goes round the one path", { skip }, async () => {
  await inWorld("wbo-s8-sql", async (x, _db, c) => {
    const her = await x.person("her");
    const w = await x.workbook("submit");
    const id = await x.draft(her, w);
    const refused = (constraint: string) => (err: unknown) => {
      assert.deepEqual([(err as { code?: string }).code, (err as { constraint?: string }).constraint], ["23514", constraint]);
      return true;
    };
    await assert.rejects(c.query(`UPDATE assignment_submissions SET status = 'submitted', submitted_at = now() WHERE id = $1`, [id]), refused("workbook_submission_rules"));
    await assert.rejects(c.query(`UPDATE assignment_submissions SET body = 'Invented text', revision = revision + 1 WHERE id = $1`, [id]), refused("workbook_submission_rules"));
    const file = await x.f.row("files", { bucket: "documents", object_key: `test/${x.t}/a.png`, mime_type: "image/png", kind: "attachment", status: "stored" });
    await assert.rejects(c.query(`INSERT INTO assignment_submission_files (submission_id, file_id) VALUES ($1, $2)`, [id, file]), refused("workbook_attempt_without_files"));
    await assert.rejects(c.query(`UPDATE assignments SET active = false WHERE id = $1`, [w.assignment]), refused("workbook_assignment_agrees"));

    // What the grid and the import would say for that last one.
    const { describeWriteError } = await import("../../apps/web/src/admin/db-errors.ts");
    const { ADMIN_ENTITIES } = await import("../../apps/web/src/admin/registry.ts");
    for (const locale of ["en", "hi", "bo"] as const) {
      const t = (key: string) => msg(locale, key);
      assert.equal(describeWriteError(t as never, ADMIN_ENTITIES.assignments!, { code: "23514", constraint: "workbook_assignment_agrees" }).text, msg(locale, "dbError.workbookTask"));
    }
  });
});

test("S8: the task grid and its CSV import do not change or delete a workbook task, and say where to do it", { skip }, async () => {
  await inWorld("wbo-s8-grid", async (x, _db, c) => {
    const admin = await x.f.user("super_admin", "grid");
    signIn({ id: admin, role: "super_admin" });
    const w = await x.workbook("submit");
    const plain = await ordinaryTask(x, false);
    const task = async () => (await c.query(`SELECT title, instructions, required_for_completion AS required, active FROM assignments WHERE id = $1`, [w.assignment])).rows[0];
    const was = await task();
    assert.equal(msg("en", "dbError.workbookTask"), "This task belongs to a workbook activity. Change it in the workbook.");

    const { updateRowAction } = await gridActions();
    const edit = (rowId: string, title: string, review: string) =>
      updateRowAction(undefined, form({ entitySlug: "assignments", rowId, programmeId: ASCEND, cohortId: x.cohort, kind: "assignment", title, requiresReview: review, requiredForCompletion: "false", active: "true" }));
    for (const locale of ["en", "hi", "bo"] as const) {
      request.locale = locale;
      const r = (await edit(w.assignment!, "Invented new title", "false")) as { ok: boolean; error?: string };
      assert.deepEqual([r.ok, r.error], [false, msg(locale, "dbError.workbookTask")], locale);
    }
    request.locale = "en";
    const { importCsv } = await csvImport();
    const imported = await importCsv("assignments", `id,title\n${w.assignment},Invented imported title`);
    assert.equal(imported.updated, 0, JSON.stringify(imported));
    assert.deepEqual(imported.errors.map((e: { message: string }) => e.message), [msg("en", "dbError.workbookTask")]);

    for (const bulk of [false, true]) {
      const query = await deleted("assignments", [w.assignment!], bulk);
      assert.equal(new URLSearchParams(query!).get("error"), "locked", String(query));
      assert.doesNotMatch(query!, /workbook/, "no table of the workbook in the address");
      assert.equal(await banner("assignments", query!), msg("en", "dbError.workbookTask"));
    }
    assert.deepEqual(await task(), was);

    // An ordinary task is as before.
    assert.equal(((await edit(plain, "Invented ordinary title", "false")) as { ok: boolean }).ok, true);
    assert.equal(await deleted("assignments", [plain]), null);
  });
});

test("an enrolment with workbook records is not deleted, and the answer is the same whether it holds a note, a saved copy or progress", { skip }, async () => {
  await inWorld("wbo-enrol", async (x, _db, c) => {
    const admin = await x.f.user("super_admin", "grid");
    signIn({ id: admin, role: "super_admin" });
    const w = await x.workbook("submit");
    const [noted, copied, started] = [await x.person("noted"), await x.person("copied"), await x.person("started")];
    await x.note(noted, w);
    await x.savedCopy(copied, w);
    await x.start(started, w);
    const sentence = "This enrolment has workbook records, so it is kept. To end it, set its status to withdrawn.";
    assert.equal(msg("en", "dbError.workbookEnrolmentKept"), sentence);

    const kept = "error=refused&constraint=workbook_enrolment_kept";
    for (const p of [noted, copied, started]) {
      for (const bulk of [false, true]) assert.equal(await deleted("programme-enrolments", [p.enrolment], bulk), kept);
    }
    for (const locale of ["en", "hi", "bo"] as const) {
      assert.equal(await banner("programme-enrolments", kept, locale), msg(locale, "dbError.workbookEnrolmentKept"), locale);
    }
    assert.equal((await c.query(`SELECT count(*)::int AS n FROM programme_enrolments WHERE id = ANY($1)`, [[noted, copied, started].map((p) => p.enrolment)])).rows[0].n, 3);
    // A name the maps do not have says nothing of its own.
    for (const name of ["no_such_rule", "toString", "__proto__"]) {
      assert.equal(await banner("programme-enrolments", `error=refused&constraint=${name}`), msg("en", "grid.errors.unknown"), name);
    }

    // Another refusal never names a workbook table either: a cohort only a release refers to.
    const bare = await x.newCohort("released-only");
    await x.workbook("confirm", { cohort: bare });
    const still = await deleted("cohorts", [bare]);
    assert.equal(new URLSearchParams(still!).get("error"), "still_referenced", String(still));
    assert.doesNotMatch(still!, /workbook/);

    // Given to someone else: the sentence every enrolment with records has.
    const someone = await x.person("someone", { enrol: false });
    const { importCsv } = await csvImport();
    for (const p of [noted, copied, started]) {
      const r = await importCsv("programme-enrolments", `id,ascendParticipantId\n${p.enrolment},${someone.participant}`);
      assert.equal(r.updated, 0, JSON.stringify(r));
      assert.deepEqual(r.errors.map((e: { message: string }) => e.message), [msg("en", "dbError.enrolmentHasRecords")]);
    }
  });
});

test("the older readers hide a workbook task before its opening, then link to the activity and carry answers with their questions", { skip }, async () => {
  await inWorld("wbo-read", async (x, db, c) => {
    const her = await x.person("her");
    const { myTasks, myAttempt } = await readers();
    const { submissionForReview } = await reviewer();
    const plain = await ordinaryTask(x, true);
    const future = await x.workbook("submit", { opensAt: daysFromNow(2) });
    const open = await x.workbook("approve");
    const { rows } = await c.query(`SELECT m.code AS module, a.code AS activity FROM workbook_activities a JOIN workbook_modules m ON m.id = a.module_id WHERE a.id = $1`, [open.activity]);
    const href = `/programmes/learn/${rows[0].module}/${rows[0].activity}?enrolment=${her.enrolment}`;

    const tasks = new Map((await myTasks(db, her.user)).flatMap((e) => e.tasks).map((k) => [k.assignmentId, k]));
    assert.equal(tasks.has(future.assignment!), false, "not before its opening");
    assert.equal(tasks.get(open.assignment!)?.href, href);
    assert.equal(tasks.get(plain)?.href, null);

    const id = await x.draft(her, open, answersOf("Invented draft text"));
    const mine = await myAttempt(db, her.user, id);
    assert.deepEqual([mine?.href, mine?.answers], [href, answersOf("Invented draft text")]);
    // The questions beside the answers, and none of the content, which has its own access.
    const blocks = (v: NonNullable<NonNullable<typeof mine>["version"]>) => v.parts.flatMap((p) => p.blocks.map((b) => b.id));
    assert.deepEqual(blocks(mine!.version!), ["pick", "why"]);
    const ordinary = await (await attemptLib()).startAttempt(db, actor(her), plain);
    assert.ok(ordinary.ok);
    const theirs = await myAttempt(db, her.user, ordinary.submissionId);
    assert.deepEqual([theirs?.href, theirs?.answers, theirs?.version], [null, null, null]);

    // Her unsent answers are nobody else's to read; an ordinary draft is read as before.
    assert.equal(await submissionForReview(db, id), null);
    assert.equal((await submissionForReview(db, ordinary.submissionId))?.status, "draft");
    await x.submit(her, id);
    // Without a consent that stands, a reviewer is told so and sees no answer; the ordinary task is as before.
    const hidden = await submissionForReview(db, id);
    assert.deepEqual([hidden?.status, hidden?.withheld, hidden?.answers, hidden?.version, hidden?.evidence], ["submitted", true, null, null, []]);
    assert.equal((await submissionForReview(db, ordinary.submissionId))?.withheld, false);
    await x.consent(her);
    const sent = await submissionForReview(db, id);
    assert.deepEqual([sent?.status, sent?.answers, sent?.version?.title.en], ["submitted", answersOf("Invented draft text"), definition().title.en]);
    assert.deepEqual(blocks(sent!.version!), ["pick", "why"]);
    const old = await submissionForReview(db, ordinary.submissionId);
    assert.deepEqual([old?.answers, old?.version], [null, null]);
  });
});

test("the task list and the attempt page send her to the activity, with no old form or upload", { skip }, async () => {
  await inWorld("wbo-pages", async (x, _db, c) => {
    const her = await x.person("her");
    const open = await x.workbook("submit");
    const later = await x.workbook("submit", { opensAt: daysFromNow(2) });
    const plain = await ordinaryTask(x, false);
    const id = await x.draft(her, open);
    const fresh = await x.workbook("submit");
    const back = await x.workbook("approve");
    const returned = await x.draft(her, back);
    await x.submit(her, returned);
    await c.query(`UPDATE assignment_submissions SET status = 'changes_requested', decided_at = now() WHERE id = $1`, [returned]);
    const { rows } = await c.query(`SELECT m.code AS module, a.code AS activity FROM workbook_activities a JOIN workbook_modules m ON m.id = a.module_id WHERE a.id = $1`, [open.activity]);
    const href = `/programmes/learn/${rows[0].module}/${rows[0].activity}?enrolment=${her.enrolment}`;
    asHer(her);

    const show = async (load: () => Promise<unknown>) => {
      const r = await outcome(async () => render(withAppRouter((await load()) as never)));
      assert.equal(r.kind, "returned", JSON.stringify(r));
      return String((r as { value: unknown }).value);
    };
    const list = await show(async () => (await import(`${PAGES}/page.tsx`)).default({ searchParams: Promise.resolve({}) }));
    const li = (assignment: string) => elements(list, "li").find((l) => attr(l.open, "data-assignment-id") === assignment);
    assert.ok(li(open.assignment!)!.inner.includes(`href="${href}"`), li(open.assignment!)!.inner);
    assert.ok(!li(open.assignment!)!.inner.includes("<form"), "no Start form");
    assert.ok(!li(open.assignment!)!.inner.includes(`/programmes/assignments/${id}`), "not to the old attempt page");
    assert.equal(li(later.assignment!), undefined);
    assert.ok(li(plain)!.inner.includes("<form"), "an ordinary task starts as before");

    const page = await show(async () => (await import(`${PAGES}/[submissionId]/page.tsx`)).default({ params: Promise.resolve({ submissionId: id }), searchParams: Promise.resolve({}) }));
    assert.ok(page.includes(`href="${href}"`), page);
    for (const old of ["<textarea", 'type="file"', 'name="linkUrl"', 'name="intent"', 'name="assignmentId"']) assert.ok(!page.includes(old), old);

    // Not yet started, and sent back: a link to the activity, and no form that would start an attempt the old way.
    for (const w of [fresh, back]) {
      assert.ok(li(w.assignment!)!.inner.includes('href="/programmes/learn/'), li(w.assignment!)!.inner);
      assert.ok(!li(w.assignment!)!.inner.includes("<form"), "no Start form");
    }
    const sentBack = await show(async () => (await import(`${PAGES}/[submissionId]/page.tsx`)).default({ params: Promise.resolve({ submissionId: returned }), searchParams: Promise.resolve({}) }));
    assert.ok(sentBack.includes('href="/programmes/learn/'), sentBack);
    for (const old of ["<textarea", 'type="file"', 'name="linkUrl"', 'name="intent"', 'name="assignmentId"']) assert.ok(!sentBack.includes(old), old);
  });
});

test("an exempted person is not asked to start a workbook task, on the task list or on Home", { skip }, async () => {
  await inWorld("wbo-exempt", async (x, db, c) => {
    const her = await x.person("her");
    const asked = await x.workbook("submit");
    const excused = await x.workbook("submit");
    const returned = await x.workbook("approve");
    const exemption = { exempt_at: daysFromNow(0), exempt_reason: "Invented reason", exempt_by_user_id: x.admin };
    await x.start(her, excused, { started_at: null, version_id: null, ...exemption });
    const id = await x.draft(her, returned);
    await x.submit(her, id);
    await c.query(`UPDATE assignment_submissions SET status = 'changes_requested', decided_at = now() WHERE id = $1`, [id]);
    await x.start(her, returned, exemption);

    const tasks = (await (await readers()).myTasks(db, her.user)).flatMap((e) => e.tasks);
    const can = (w: Workbook) => tasks.find((k) => k.assignmentId === w.assignment)?.canStart;
    assert.deepEqual([asked, excused, returned].map(can), [true, false, false]);

    const { programmeTodos } = await import("../../apps/web/src/app/(authenticated)/dashboard/programme-todos.ts");
    const todos = await programmeTodos(((key: string) => key) as never, her.user, String);
    assert.deepEqual(todos.filter((t) => t.id.startsWith("task:")).map((t) => t.id), [`task:${her.enrolment}:${asked.assignment}`]);

    asHer(her);
    const { default: TasksPage } = await import(`${PAGES}/page.tsx`);
    const list = await render(withAppRouter(await TasksPage({ searchParams: Promise.resolve({}) })));
    const link = (w: Workbook) => elements(elements(list, "li").find((l) => attr(l.open, "data-assignment-id") === w.assignment)!.inner, "a").map((a) => a.text);
    const words = (loadMessages("en") as unknown as { programmes: { tasks: Record<string, string> } }).programmes.tasks;
    assert.deepEqual([asked, excused, returned].map(link), [[words.start], [words.open], [words.open]]);
  });
});
