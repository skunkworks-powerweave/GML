// A participant's tasks: /programmes/assignments and /programmes/assignments/[id]
// (spec 172, R6: AS-11) -- the real pages and server actions against Postgres,
// the evidence upload through the real /api/documents route and an in-process
// Storage, and the upload form driven through its own handlers.
//
// Whose attempt: the signed-in login's own enrolment, never an id from the URL
// or a form. Dolma and Rival share a cohort here; Rival's attempt may not
// reach Dolma's pages or actions. A reviewed task is sent through the approvals
// queue (a pending approval appears), a task that needs no review is final at
// submitted; once sent, an attempt is read-only; after an admin asks for
// changes she starts attempt 2.

import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { stubSupabaseServer, request, resetRequest, render, withAppRouter, decodeEntities, openingTags, attr, elements, mount, hostElements, textOf } from "./_ui.js";
import { signIn as signInAs, outcome, closeAppDb, form, type TestUser } from "./_server-actions.js";
import { needsDatabase, withClient, tag } from "./_harness.js";
import { fixture, type Fixture } from "./_admin-fixture.js";
import { startFakeStorage } from "./_storage.js";
import { loadMessages } from "../../apps/web/src/i18n/config.ts";

stubSupabaseServer();
const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});
beforeEach(() => {
  resetRequest();
  signInAs(null);
});

const webRequire = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { createClient } = webRequire("@supabase/supabase-js") as typeof import("@supabase/supabase-js");
const appDb = () => (webRequire("@gml/db") as typeof import("@gml/db")).db;
const ASCEND = "00000000-0000-0000-0000-000000000102";
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32), Buffer.from("IEND\xaeB`\x82", "latin1")]);
const PAGES = "../../apps/web/src/app/(authenticated)/programmes/assignments";
const actions = () => import(`${PAGES}/actions.ts`);
const listModule = () => import(`${PAGES}/page.tsx`);
const attemptModule = () => import(`${PAGES}/[submissionId]/page.tsx`);
const uploadModule = () => import(`${PAGES}/[submissionId]/evidence-upload.tsx`);
const uploadRoute = () => import("../../apps/web/src/app/api/documents/route.ts");

const text = (html: string) => decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
type Query = Record<string, string>;
const list = (sp: Query = {}) => async () => (await listModule()).default({ searchParams: Promise.resolve(sp) });
const attemptOf = (id: string, sp: Query = {}) => async () => (await attemptModule()).default({ params: Promise.resolve({ submissionId: id }), searchParams: Promise.resolve(sp) });

async function page(who: TestUser | null, load: () => Promise<unknown>) {
  signInAs(who);
  return outcome(async () => render(withAppRouter(await (load as () => Promise<React.ReactElement>)())));
}
/** The page as the browser receives it (entities still escaped). */
const raw = (r: Awaited<ReturnType<typeof page>>) => {
  assert.equal(r.kind, "returned", JSON.stringify(r));
  return String((r as { value: unknown }).value);
};
const html = (r: Awaited<ReturnType<typeof page>>) => decodeEntities(raw(r));
async function pageIn(locale: "en" | "hi" | "bo", who: TestUser, load: () => Promise<unknown>) {
  request.locale = locale;
  return html(await page(who, load));
}
async function act(who: TestUser | null, run: () => Promise<unknown>) {
  signInAs(who);
  return outcome(run);
}

const INSTRUCTIONS = "Read <b>the</b> brief.\n\n<script>alert(1)</script>\nSecond line";

async function world(f: Fixture, t: string) {
  const login = async (role: string, label: string): Promise<TestUser> => ({ id: await f.user(role, label), role });
  const [dolma, rival, stranger, admin] = [await login("member", "dolma"), await login("member", "rival"), await login("member", "stranger"), await login("programme_admin", "admin")];
  const person = (user: TestUser | null, name: string) => f.row("ascend_participants", { user_id: user?.id ?? null, full_name: `${name} ${t}`, institution_kind: "na" });
  const [p1, p2] = [await person(dolma, "Dolma"), await person(rival, "Rival")];
  const cohort = (programme: string, code: string) => f.row("cohorts", { programme_id: programme, code: `${code}${t}`.slice(0, 24), label: `Cohort ${code} ${t}` });
  const [x, y, z] = [await cohort(ASCEND, "x"), await cohort(ASCEND, "y"), await cohort(ASCEND, "z")];
  const enrol = (cohort_id: string, who: string, status = "active") =>
    f.row("programme_enrolments", { programme_id: ASCEND, cohort_id, ascend_participant_id: who, status, ...(status === "withdrawn" ? { ended_on: "2026-01-01" } : {}) });
  const e = { dolma: await enrol(x, p1), left: await enrol(z, p1, "withdrawn"), rival: await enrol(x, p2) };
  const other = await f.row("programmes", { code: `T${t.slice(-22)}`, name: `Other ${t}`, workflow: "tracking" });
  const otherCohort = await cohort(other, "o");

  const task = (programme_id: string, cohort_id: string | null, title: string, values: Record<string, unknown> = {}) =>
    f.row("assignments", { programme_id, cohort_id, title: `${title} ${t}`, ...values });
  const tasks = {
    reviewed: await task(ASCEND, x, "Plan", { kind: "assignment", instructions: INSTRUCTIONS, due_on: "2026-11-01", requires_review: true }),
    reflection: await task(ASCEND, null, "Reflect", { kind: "reflection", requires_review: false }),
    otherCohort: await task(ASCEND, y, "Cohort-Y task"),
    inactive: await task(ASCEND, x, "Closed task", { active: false }),
    left: await task(ASCEND, z, "Left task", { kind: "capstone" }),
    leftEmpty: await task(ASCEND, z, "Z-empty task"),
    elsewhere: await task(other, otherCohort, "Elsewhere task"),
  };
  // Rival's attempt at the same task; and Dolma's old attempt in the cohort she left (only a bypass can
  // write one for a closed enrolment -- the rules of _post/021 allow new attempts for open ones only).
  const rivalAttempt = await f.row("assignment_submissions", { assignment_id: tasks.reviewed, programme_id: ASCEND, enrolment_id: e.rival, attempt: 1, body: "Rival secret answer" });
  await f.c.query(`SET session_replication_role = replica`);
  let leftAttempt: string;
  try {
    leftAttempt = await f.row("assignment_submissions", {
      assignment_id: tasks.left,
      programme_id: ASCEND,
      enrolment_id: e.left,
      attempt: 1,
      status: "changes_requested",
      body: "Old answer",
      link_url: "javascript:alert(1)",
      submitted_at: new Date(),
      decided_at: new Date(),
      feedback: "Needs the year",
    });
  } finally {
    await f.c.query(`SET session_replication_role = origin`);
  }
  // What the app writes: attempts, their files and the approvals queue's rows. Registered last, so they go first.
  const mine = [e.dolma, e.left, e.rival];
  f.defer(`DELETE FROM assignment_submissions WHERE enrolment_id = ANY($1)`, [mine]);
  f.defer(`DELETE FROM assignment_submission_files WHERE submission_id IN (SELECT id FROM assignment_submissions WHERE enrolment_id = ANY($1))`, [mine]);
  f.defer(`DELETE FROM files WHERE id IN (SELECT file_id FROM assignment_submission_files WHERE submission_id IN (SELECT id FROM assignment_submissions WHERE enrolment_id = ANY($1)))`, [mine]);
  f.defer(`DELETE FROM approvals WHERE item_type = 'assignment_submission' AND item_id IN (SELECT id FROM assignment_submissions WHERE enrolment_id = ANY($1))`, [mine]);
  f.defer(`DELETE FROM notifications WHERE entity_id IN (SELECT id::text FROM approvals WHERE item_type = 'assignment_submission' AND item_id IN (SELECT id FROM assignment_submissions WHERE enrolment_id = ANY($1)) UNION SELECT id::text FROM assignment_submissions WHERE enrolment_id = ANY($1))`, [mine]);
  return { f, t, dolma, rival, stranger, admin, e, tasks, rivalAttempt, leftAttempt: leftAttempt! };
}
type World = Awaited<ReturnType<typeof world>>;

async function withWorld(body: (w: World) => Promise<void>) {
  await withClient(async (c) => {
    const t = tag("asg-ui");
    const f = fixture(c, t);
    try {
      await body(await world(f, t));
    } finally {
      signInAs(null);
      // Submitted attempts cannot be deleted by design; the cleanup bypasses the triggers.
      await c.query(`SET session_replication_role = replica`);
      try {
        await f.cleanup();
      } finally {
        await c.query(`SET session_replication_role = origin`);
      }
    }
  });
}

/** Her attempt rows at a task, newest first. */
const attempts = async (w: World, task: string, enrolment = w.e.dolma) =>
  (await w.f.c.query(`SELECT id, attempt, status, body, link_url FROM assignment_submissions WHERE assignment_id = $1 AND enrolment_id = $2 ORDER BY attempt DESC`, [task, enrolment])).rows as Array<{
    id: string;
    attempt: number;
    status: string;
    body: string | null;
    link_url: string | null;
  }>;
const start = async (w: World, task: string, who: TestUser = w.dolma) => {
  const { startAttemptAction } = await actions();
  const r = await act(who, () => startAttemptAction(form({ assignmentId: task })));
  assert.equal(r.kind, "redirect", JSON.stringify(r));
  return (r as { location: string }).location;
};
const save = async (w: World, id: string, fields: Record<string, string>, who: TestUser = w.dolma) => {
  const { saveAttemptAction } = await actions();
  return act(who, () => saveAttemptAction(form({ submissionId: id, ...fields })));
};
const attemptUrl = (id: string) => `/programmes/assignments/${id}`;

/** An in-process Storage behind the upload route, for the files of an attempt. */
async function withStorage(body: () => Promise<void>) {
  const storage = await startFakeStorage();
  request.supabaseAdmin = createClient(storage.url, "service-role-test-key", { auth: { persistSession: false, autoRefreshToken: false } });
  try {
    await body();
  } finally {
    request.supabaseAdmin = undefined;
    await storage.close();
  }
}
async function uploadFile(who: TestUser, submissionId: string, name = "photo.png") {
  const fd = new FormData();
  fd.set("purpose", "assignment");
  fd.set("submissionId", submissionId);
  fd.set("file", new Blob([PNG], { type: "image/png" }), name);
  signInAs(who);
  const { POST } = await uploadRoute();
  return POST(new Request("http://app.test/api/documents", { method: "POST", body: fd, headers: { host: "app.test" } }));
}

test("/programmes/assignments lists the tasks open to her, from her own enrolments only", { skip }, async () => {
  await withWorld(async (w) => {
    const out = await pageIn("en", w.dolma, list());
    const sections = elements(out, "section");
    assert.deepEqual(sections.map((s) => attr(s.open, "data-enrolment-id")), [w.e.dolma, w.e.left], "her two enrolments, not Rival's");
    const li = (section: number, id: string) => elements(sections[section].inner, "li").find((l) => attr(l.open, "data-assignment-id") === id);
    const ids = (section: number) => elements(sections[section].inner, "li").map((l) => attr(l.open, "data-assignment-id"));

    assert.deepEqual(ids(0), [w.tasks.reviewed, w.tasks.reflection], "her cohort's and the programme's tasks, by due date, undated last -- not another cohort's, a closed task's or another programme's");
    assert.deepEqual(ids(1), [w.tasks.left], "a task of the cohort she left, because she has an attempt at it");
    const reviewed = text(li(0, w.tasks.reviewed)!.inner);
    assert.match(reviewed, new RegExp(`Plan ${w.t} Assignment`));
    assert.match(reviewed, /Due 1 Nov 2026/);
    assert.match(reviewed, /An administrator or your cohort's trainer reviews it/);
    assert.match(reviewed, /Not started/);
    const start1 = openingTags(li(0, w.tasks.reviewed)!.inner, "input").map((i) => [attr(i, "name"), attr(i, "value")]);
    assert.deepEqual(start1, [["assignmentId", w.tasks.reviewed]], "a button to start it");
    assert.match(text(li(0, w.tasks.reviewed)!.inner), /Start$/);
    const reflection = text(li(0, w.tasks.reflection)!.inner);
    assert.match(reflection, new RegExp(`Reflect ${w.t} Reflection`));
    assert.match(reflection, /Not reviewed/);
    assert.ok(!/Due/.test(reflection), "no due date, none shown");

    // The cohort she left: read-only -- her attempt and the reviewer's feedback, no way to start another.
    const left = text(li(1, w.tasks.left)!.inner);
    assert.match(left, new RegExp(`Left task ${w.t} Capstone`));
    assert.match(left, /Changes requested/);
    assert.match(left, /Attempt 1/);
    assert.match(left, /Feedback: Needs the year/);
    assert.ok(!li(1, w.tasks.left)!.inner.includes("<form"), "a closed enrolment starts nothing");
    assert.match(text(sections[1].inner), /This enrolment has ended/);
    assert.ok(!/This enrolment has ended/.test(text(sections[0].inner)));
    assert.equal(attr(openingTags(li(1, w.tasks.left)!.inner, "a")[0], "href"), attemptUrl(w.leftAttempt));

    for (const leak of [`Rival ${w.t}`, "Rival secret answer", w.rivalAttempt, w.e.rival, `Cohort-Y task ${w.t}`, `Closed task ${w.t}`, `Z-empty task ${w.t}`, `Elsewhere task ${w.t}`]) {
      assert.ok(!out.includes(leak), `the page must not carry ${leak}`);
    }

    // Nobody else's tasks reach her, and no participant row is not an error page.
    for (const who of [w.stranger, w.admin]) {
      const none = await pageIn("en", who, list());
      assert.match(text(none), /There are no tasks for you yet\./);
      assert.ok(!none.includes(`Plan ${w.t}`));
    }
    const { default: Tasks } = await listModule();
    assert.equal(Tasks.length, 1, "only searchParams: the page cannot be pointed at another participant");
    const gone = await page(null, list());
    assert.equal(gone.kind, "redirect");
    assert.match((gone as { location: string }).location, /^\/login/);
  });
});

test("a reviewed task: start, save, add a file, send; a pending approval appears and the attempt is read-only", { skip }, async () => {
  await withWorld(async (w) => {
    await withStorage(async () => {
      const where = await start(w, w.tasks.reviewed);
      const [first] = await attempts(w, w.tasks.reviewed);
      assert.equal(where, attemptUrl(first.id), "sent to the new attempt");
      assert.deepEqual([first.attempt, first.status], [1, "draft"]);

      // The draft: the task as plain text, the answer form, the file upload; her words are not Rival's.
      let r = await page(w.dolma, attemptOf(first.id));
      const out = raw(r);
      const dec = decodeEntities(out);
      assert.match(text(dec), /Assignment/);
      assert.match(text(dec), new RegExp(`Plan ${w.t}`));
      assert.match(text(dec), /Attempt 1 Draft/);
      assert.match(text(dec), /Due 1 Nov 2026/);
      assert.ok(out.includes("&lt;script&gt;alert(1)&lt;/script&gt;") && !out.includes("<script>alert(1)</script>") && !out.includes("<b>the</b>"), "the instructions are text, never markup");
      const instructions = elements(out, "p").find((p) => p.inner.includes("Second line"))!;
      assert.match(instructions.open, /white-space:pre-wrap/, "kept as typed");
      assert.equal(openingTags(out, "form").filter((tag) => tag.includes("data-attempt-form")).length, 1);
      assert.equal(openingTags(out, "form").filter((tag) => tag.includes("data-evidence-upload")).length, 1);
      const fields = openingTags(out, "textarea").concat(openingTags(out, "input")).map((i) => attr(i, "name")).filter(Boolean);
      assert.deepEqual(fields.sort(), ["body", "linkUrl", "submissionId"], "the answer form: her answer, an optional link, which attempt");
      assert.equal(attr(openingTags(out, "input").find((i) => attr(i, "name") === "linkUrl")!, "type"), "url");
      assert.deepEqual(
        openingTags(out, "button").filter((b) => attr(b, "name")).map((b) => [attr(b, "name"), attr(b, "value")]),
        [["intent", "save"], ["intent", "submit"]],
        "Save draft and Send",
      );
      assert.ok(!out.includes("Rival secret answer"));

      // An empty draft cannot be sent.
      assert.deepEqual(await save(w, first.id, { intent: "submit", body: "", linkUrl: "" }), { kind: "redirect", location: `${attemptUrl(first.id)}?error=not_allowed` });
      assert.equal((await attempts(w, w.tasks.reviewed))[0].status, "draft");

      // Save, then again with a link: the answer is hers and comes back in the form.
      let s = await save(w, first.id, { intent: "save", body: "My leadership plan", linkUrl: "" });
      assert.deepEqual(s, { kind: "redirect", location: `${attemptUrl(first.id)}?saved=1` });
      s = await save(w, first.id, { intent: "save", body: "My leadership plan", linkUrl: "https://example.org/plan" });
      assert.equal((s as { location: string }).location, `${attemptUrl(first.id)}?saved=1`);
      assert.deepEqual((await attempts(w, w.tasks.reviewed))[0], { id: first.id, attempt: 1, status: "draft", body: "My leadership plan", link_url: "https://example.org/plan" });
      const saved = html(await page(w.dolma, attemptOf(first.id, { saved: "1" })));
      assert.match(text(saved), /Your draft was saved\./);
      assert.match(elements(saved, "textarea")[0].inner, /My leadership plan/);
      assert.equal(attr(openingTags(saved, "input").find((i) => attr(i, "name") === "linkUrl")!, "value"), "https://example.org/plan");

      // A file through the real upload route; it is listed by a plain link to the route that authorizes it.
      const up = await uploadFile(w.dolma, first.id);
      assert.equal(up.status, 201, await up.clone().text());
      const { fileId } = (await up.json()) as { fileId: string };
      const withFile = html(await page(w.dolma, attemptOf(first.id)));
      assert.deepEqual(
        openingTags(withFile, "a").map((a) => attr(a, "href")).filter((h) => h?.startsWith("/api/")),
        [`/api/documents/${fileId}`],
      );
      assert.equal((await uploadFile(w.rival, first.id)).status, 404, "nobody else adds to it");

      // Send. The form's own text is saved on the way; the file she added counts as something to send.
      const sent = await save(w, first.id, { intent: "submit", body: "My leadership plan", linkUrl: "https://example.org/plan" });
      assert.deepEqual(sent, { kind: "redirect", location: `${attemptUrl(first.id)}?sent=1` });
      const row = (await w.f.c.query(`SELECT status, submitted_by_user_id FROM assignment_submissions WHERE id = $1`, [first.id])).rows[0];
      assert.deepEqual(row, { status: "submitted", submitted_by_user_id: w.dolma.id });
      const approval = (await w.f.c.query(`SELECT status, submitted_by_user_id FROM approvals WHERE item_type = 'assignment_submission' AND item_id = $1`, [first.id])).rows;
      assert.deepEqual(approval, [{ status: "pending", submitted_by_user_id: w.dolma.id }], "a pending approval for the reviewers");
      assert.equal((await w.f.c.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'approval.submitted' AND entity_id = $1`, [first.id])).rows[0].n, 1);

      // Read-only now: the status, her files, no form; every way of changing it is refused.
      r = await page(w.dolma, attemptOf(first.id, { sent: "1" }));
      const done = html(r);
      assert.match(text(done), /Your attempt was sent\./);
      assert.match(text(done), /Attempt 1 Submitted/);
      assert.equal(openingTags(done, "form").length, 0, "no form on a sent attempt");
      assert.equal(openingTags(done, "textarea").length, 0);
      assert.equal(openingTags(done, "button").length, 0);
      assert.ok(done.includes(`/api/documents/${fileId}`), "her file is still there");
      assert.deepEqual(await save(w, first.id, { intent: "save", body: "changed", linkUrl: "" }), { kind: "redirect", location: `${attemptUrl(first.id)}?error=not_draft` });
      assert.deepEqual(await save(w, first.id, { intent: "submit", body: "changed", linkUrl: "" }), { kind: "redirect", location: `${attemptUrl(first.id)}?error=not_draft` });
      assert.equal((await uploadFile(w.dolma, first.id)).status, 409, "no files after sending");
      assert.equal((await attempts(w, w.tasks.reviewed))[0].body, "My leadership plan", "unchanged");
      const again = await start(w, w.tasks.reviewed);
      assert.equal(again, "/programmes/assignments?error=in_progress", "an attempt is waiting for review");

      // The list says where it stands: submitted, no second attempt to start.
      const listed = elements(html(await page(w.dolma, list())), "li").find((l) => attr(l.open, "data-assignment-id") === w.tasks.reviewed)!;
      assert.match(text(listed.inner), /Submitted Attempt 1/);
      assert.ok(!listed.inner.includes("<form"));

      // An admin asks for changes: she reads why and starts attempt 2.
      const approvals = await import("../../apps/web/src/lib/approvals/index.ts");
      const approvalId = (await w.f.c.query(`SELECT id FROM approvals WHERE item_id = $1`, [first.id])).rows[0].id as string;
      const decided = await approvals.decideApproval(appDb(), { approvalId, decision: "changes_requested", comment: "Add a timeline", actor: { id: w.admin.id, role: "programme_admin" } });
      assert.ok(decided.ok, JSON.stringify(decided));
      // Her notification of it opens the attempt, not the inbox she is already in (FLOW-12).
      const notices = (await w.f.c.query(`SELECT id FROM notifications WHERE user_id = $1 AND entity_type = 'assignment_submission' AND entity_id = $2`, [w.dolma.id, first.id])).rows;
      assert.equal(notices.length, 1);
      signInAs(w.dolma);
      const { GET: openNotification } = await import("../../apps/web/src/app/api/notifications/[id]/open/route.ts");
      const opened = await openNotification(new Request(`http://app.test/api/notifications/${notices[0].id}/open`), { params: Promise.resolve({ id: notices[0].id as string }) });
      assert.equal(opened.status, 303);
      assert.equal(new URL(opened.headers.get("location")!).pathname, attemptUrl(first.id));
      const sentBack = html(await page(w.dolma, attemptOf(first.id)));
      assert.match(text(sentBack), /Attempt 1 Changes requested/);
      assert.match(text(sentBack), /Feedback Add a timeline/);
      const next = elements(sentBack, "form");
      assert.equal(next.length, 1);
      assert.match(text(next[0].inner), /Start attempt 2/);
      assert.deepEqual(openingTags(next[0].inner, "input").map((i) => attr(i, "value")), [w.tasks.reviewed]);
      const listedAgain = elements(html(await page(w.dolma, list())), "li").find((l) => attr(l.open, "data-assignment-id") === w.tasks.reviewed)!;
      assert.match(text(listedAgain.inner), /Changes requested Attempt 1/);
      assert.match(text(listedAgain.inner), /Feedback: Add a timeline/);
      assert.match(text(listedAgain.inner), /Start attempt 2$/);

      const to2 = await start(w, w.tasks.reviewed);
      const [attempt2, attempt1] = await attempts(w, w.tasks.reviewed);
      assert.deepEqual([attempt2.attempt, attempt2.status, attempt1.id], [2, "draft", first.id]);
      assert.equal(to2, attemptUrl(attempt2.id));
      const two = html(await page(w.dolma, attemptOf(attempt2.id)));
      assert.match(text(two), /Attempt 2 Draft/);
      assert.match(text(two), /Earlier attempts Attempt 1 · Changes requested · Add a timeline/);
      assert.equal(attr(openingTags(elements(two, "li").find((l) => attr(l.open, "data-submission-id") === first.id)!.inner, "a")[0], "href"), attemptUrl(first.id));
      assert.equal(elements(two, "textarea")[0].inner, "", "a fresh draft");
    });
  });
});

test("a task that needs no review is final at submitted: no approval, audited, read-only", { skip }, async () => {
  await withWorld(async (w) => {
    await start(w, w.tasks.reflection);
    const [a] = await attempts(w, w.tasks.reflection);
    const empty = await save(w, a.id, { intent: "submit", body: "   ", linkUrl: "" });
    assert.deepEqual(empty, { kind: "redirect", location: `${attemptUrl(a.id)}?error=empty` }, "nothing to send");
    assert.equal((await attempts(w, w.tasks.reflection))[0].status, "draft");

    const sent = await save(w, a.id, { intent: "submit", body: "What I learnt", linkUrl: "" });
    assert.deepEqual(sent, { kind: "redirect", location: `${attemptUrl(a.id)}?sent=1` });
    assert.deepEqual((await attempts(w, w.tasks.reflection))[0], { id: a.id, attempt: 1, status: "submitted", body: "What I learnt", link_url: null });
    assert.equal((await w.f.c.query(`SELECT count(*)::int AS n FROM approvals WHERE item_id = $1`, [a.id])).rows[0].n, 0, "no review, no approval");
    assert.equal((await w.f.c.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'assignment.submitted' AND entity_id = $1`, [a.id])).rows[0].n, 1);

    const out = html(await page(w.dolma, attemptOf(a.id, { sent: "1" })));
    assert.match(text(out), /Reflection/);
    assert.match(text(out), /Attempt 1 Submitted Not reviewed/);
    assert.match(text(out), /What I learnt/);
    assert.equal(openingTags(out, "form").length, 0);
    assert.equal(openingTags(out, "textarea").length, 0);
    const listed = elements(html(await page(w.dolma, list())), "li").find((l) => attr(l.open, "data-assignment-id") === w.tasks.reflection)!;
    assert.match(text(listed.inner), /Submitted Attempt 1/);
    assert.ok(!listed.inner.includes("<form"), "final: nothing to start");
  });
});

test("another member's attempt is a missing page, on the page and on every action; a task she is not set cannot be started", { skip }, async () => {
  await withWorld(async (w) => {
    for (const who of [w.dolma, w.stranger, w.admin]) {
      assert.deepEqual(await page(who, attemptOf(w.rivalAttempt)), { kind: "notFound" }, `${who.role} reading Rival's attempt`);
    }
    assert.equal(raw(await page(w.rival, attemptOf(w.rivalAttempt))).includes("Rival secret answer"), true, "her own, for her");
    assert.deepEqual(await page(w.dolma, attemptOf("not-a-uuid")), { kind: "notFound" });
    assert.deepEqual(await page(w.dolma, attemptOf("00000000-0000-4000-8000-000000000000")), { kind: "notFound" }, "no such attempt");

    for (const intent of ["save", "submit"]) {
      assert.deepEqual(await save(w, w.rivalAttempt, { intent, body: "hijack", linkUrl: "https://evil.example" }), { kind: "notFound" }, intent);
    }
    assert.deepEqual(await save(w, "not-a-uuid", { intent: "save", body: "x", linkUrl: "" }), { kind: "notFound" });
    assert.deepEqual(await attempts(w, w.tasks.reviewed, w.e.rival), [{ id: w.rivalAttempt, attempt: 1, status: "draft", body: "Rival secret answer", link_url: null }], "untouched");
    assert.equal((await w.f.c.query(`SELECT count(*)::int AS n FROM approvals WHERE item_id = $1`, [w.rivalAttempt])).rows[0].n, 0);
    assert.equal((await uploadFile(w.dolma, w.rivalAttempt)).status, 404, "nor add a file to it");

    // Starting: another programme's task, another cohort's task, a closed task, a closed enrolment's task -- and a forged id.
    const refused = async (task: string) => (await start(w, task)).replace("/programmes/assignments?error=", "");
    assert.equal(await refused(w.tasks.elsewhere), "not_found", "not enrolled in that programme");
    assert.equal(await refused(w.tasks.otherCohort), "not_open", "another cohort's");
    assert.equal(await refused(w.tasks.inactive), "not_open", "closed");
    assert.equal(await refused(w.tasks.left), "not_open", "the cohort she left");
    assert.equal(await refused("not-a-uuid"), "invalid");
    assert.equal((await w.f.c.query(`SELECT count(*)::int AS n FROM assignment_submissions WHERE enrolment_id = $1`, [w.e.dolma])).rows[0].n, 0, "nothing started");

    // Signed out: sent to log in, nothing written.
    const { startAttemptAction, saveAttemptAction } = await actions();
    for (const run of [() => startAttemptAction(form({ assignmentId: w.tasks.reviewed })), () => saveAttemptAction(form({ submissionId: w.rivalAttempt, intent: "save", body: "x" }))]) {
      const r = await act(null, run);
      assert.equal(r.kind, "redirect");
      assert.match((r as { location: string }).location, /^\/login/);
    }
  });
});

test("a link that is not a web address is refused without losing the answer; nothing from the URL is shown", { skip }, async () => {
  await withWorld(async (w) => {
    await start(w, w.tasks.reviewed);
    const [a] = await attempts(w, w.tasks.reviewed);
    await save(w, a.id, { intent: "save", body: "first", linkUrl: "https://example.org/ok" });

    for (const bad of ["javascript:alert(1)", "data:text/html,<script>1</script>", "ftp://example.org/x", "example.org/no-scheme", "JaVaScRiPt:alert(1)"]) {
      for (const intent of ["save", "submit"]) {
        const r = await save(w, a.id, { intent, body: `typed ${intent}`, linkUrl: bad });
        assert.deepEqual(r, { kind: "redirect", location: `${attemptUrl(a.id)}?error=invalid_link` }, `${intent} ${bad}`);
        // The answer she typed is kept; the link she had is kept; nothing was sent.
        assert.deepEqual((await attempts(w, w.tasks.reviewed))[0], { id: a.id, attempt: 1, status: "draft", body: `typed ${intent}`, link_url: "https://example.org/ok" });
      }
    }
    assert.equal((await w.f.c.query(`SELECT count(*)::int AS n FROM approvals WHERE item_id = $1`, [a.id])).rows[0].n, 0);

    const shown = html(await page(w.dolma, attemptOf(a.id, { error: "invalid_link" })));
    assert.match(text(shown), /The link must be a web address starting with http:\/\/ or https:\/\//);
    assert.equal(openingTags(shown, "p").filter((p) => p.includes('role="alert"')).length, 1);

    // A forged ?error= / ?saved= is looked up, never shown.
    const evil = raw(await page(w.dolma, attemptOf(a.id, { error: "<i>PWNED</i>", saved: "<b>PWNED</b>", sent: "PWNED" })));
    assert.ok(!evil.includes("PWNED") && !evil.includes('role="alert"') && !evil.includes('role="status"'));
    const evilList = raw(await page(w.dolma, list({ error: "<img src=x onerror=PWNED>" })));
    assert.ok(!evilList.includes("PWNED") && !evilList.includes('role="alert"'));
    // And the other action's intent is a fixed pair.
    assert.deepEqual(await save(w, a.id, { intent: "<script>", body: "x" }), { kind: "redirect", location: `${attemptUrl(a.id)}?error=invalid` });

    // Her old attempt in the cohort she left has a bad link on file (written outside the app): text, never an href.
    const old = raw(await page(w.dolma, attemptOf(w.leftAttempt)));
    assert.ok(!old.includes('href="javascript:'), "no javascript: link");
    assert.match(text(decodeEntities(old)), /Link: javascript:alert\(1\)/);
    assert.match(text(decodeEntities(old)), /Old answer/);
    assert.match(text(decodeEntities(old)), /Attempt 1 Changes requested/);
    assert.match(text(decodeEntities(old)), /Feedback Needs the year/);
    assert.match(text(decodeEntities(old)), /This enrolment has ended/);
    assert.equal(openingTags(old, "form").length, 0, "read-only: the enrolment is closed");
    // A good link is a link, safely opened.
    await save(w, a.id, { intent: "save", body: "ok", linkUrl: "http://example.org/a b" });
    assert.equal((await attempts(w, w.tasks.reviewed))[0].link_url, "http://example.org/a%20b", "normalised by the library");
  });
});

test("every refusal has words in English, Hindi and Bhoti; both pages and the upload form render in each", { skip }, async () => {
  await withWorld(async (w) => {
    await start(w, w.tasks.reviewed);
    const [a] = await attempts(w, w.tasks.reviewed);
    const codes = ["invalid", "not_found", "not_open", "in_progress", "not_draft", "empty", "invalid_link", "not_allowed", "already_pending"];
    const bundle = (locale: "en" | "hi" | "bo") =>
      loadMessages(locale).programmes as unknown as {
        tasks: Record<string, string> & { errors: Record<string, string>; kind: Record<string, string>; status: Record<string, string>; review: Record<string, string> };
        attempt: Record<string, string>;
        client: { assignment: Record<string, string> };
      };
    for (const locale of ["en", "hi", "bo"] as const) {
      const m = bundle(locale);
      assert.deepEqual(Object.keys(m.tasks.errors).sort(), [...codes].sort(), `${locale}: one message per code`);

      const tasks = text(await pageIn(locale, w.dolma, list()));
      for (const s of [m.tasks.title, m.tasks.intro, m.tasks.kind.assignment, m.tasks.kind.reflection, m.tasks.review.yes, m.tasks.review.no, m.tasks.notStarted, m.tasks.start]) {
        assert.ok(tasks.includes(s), `${locale}: the list reads "${s}"`);
      }
      const draft = text(await pageIn(locale, w.dolma, attemptOf(a.id)));
      for (const s of [m.tasks.kind.assignment, m.tasks.status.draft, m.attempt.instructions, m.attempt.filesTitle, m.attempt.answer, m.attempt.answerHelp, m.attempt.linkLabel, m.attempt.save, m.attempt.submit, m.attempt.submitHelp, m.client.assignment.choose, m.client.assignment.takePhoto, m.client.assignment.submit]) {
        assert.ok(draft.includes(s), `${locale}: the draft reads "${s}"`);
      }
      assert.ok(/10|༡༠/.test(draft), `${locale}: the file limit is named`);
      for (const code of codes) {
        const shown = text(await pageIn(locale, w.dolma, attemptOf(a.id, { error: code })));
        assert.ok(shown.includes(m.tasks.errors[code]), `${locale}: ${code}`);
      }
      for (const code of ["invalid", "not_found", "not_open", "in_progress"]) {
        assert.ok(text(await pageIn(locale, w.dolma, list({ error: code }))).includes(m.tasks.errors[code]), `${locale}: list ${code}`);
      }
      assert.ok(text(await pageIn(locale, w.dolma, attemptOf(a.id, { saved: "1" }))).includes(m.attempt.saved), `${locale}: saved`);
      assert.ok(text(await pageIn(locale, w.dolma, attemptOf(a.id, { sent: "1" }))).includes(m.attempt.sent), `${locale}: sent`);
      const old = text(await pageIn(locale, w.dolma, attemptOf(w.leftAttempt)));
      for (const s of [m.tasks.status.changes_requested, m.tasks.kind.capstone, m.attempt.feedback, m.tasks.closed]) assert.ok(old.includes(s), `${locale}: the closed attempt reads "${s}"`);
    }
  });
});

test("the upload form posts what /api/documents reads and says each refusal in the user's language", { skip }, async () => {
  const { AppRouterContext } = webRequire("next/dist/shared/lib/app-router-context.shared-runtime") as { AppRouterContext: { _currentValue: unknown } };
  const { EvidenceUpload } = await uploadModule();
  const SUBMISSION = "22222222-2222-4222-8222-222222222222";
  const realFetch = globalThis.fetch;
  const refreshed: string[] = [];
  const before = AppRouterContext._currentValue;
  AppRouterContext._currentValue = { refresh: () => refreshed.push("refresh") };
  try {
    for (const locale of ["en", "hi", "bo"] as const) {
      const words = (loadMessages(locale).programmes as unknown as { client: { assignment: Record<string, string> & { errors: Record<string, string> } } }).client.assignment;
      const f = mount(EvidenceUpload, { submissionId: SUBMISSION }, { intl: locale });
      const inputs = hostElements(f.tree).filter((e) => e.type === "input");
      assert.equal(inputs.length, 2);
      assert.equal(inputs[0].props.accept, "application/pdf,image/jpeg,image/png", "a file: a PDF, JPEG or PNG");
      assert.equal(inputs[0].props.capture, undefined);
      assert.equal(inputs[1].props.capture, "environment", "the other opens the camera");

      const submit = async (reply: () => Promise<Response>) => {
        const sent: Array<{ url: unknown; init: RequestInit }> = [];
        globalThis.fetch = (async (url: unknown, init: RequestInit) => (sent.push({ url, init }), reply())) as typeof fetch;
        const form_ = hostElements(f.tree).find((e) => e.type === "form")!;
        await (form_.props.onSubmit as (e: { preventDefault(): void }) => Promise<void>)({ preventDefault() {} });
        f.rerender();
        return sent;
      };
      const shown = (role: string) => textOf(hostElements(f.tree).find((e) => e.props.role === role));

      assert.deepEqual(await submit(async () => Response.json({})), [], "nothing chosen, nothing sent");
      assert.equal(shown("alert"), words.pick);
      const photo = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], "photo.jpg", { type: "image/jpeg" });
      (hostElements(f.tree).filter((e) => e.type === "input")[1].props.onChange as (e: unknown) => void)({ target: { files: [photo] } });
      f.rerender();
      assert.match(textOf(f.tree), /photo\.jpg/);

      const refusals: Array<[string, number]> = [
        ["too_large", 413], ["unsupported", 422], ["truncated", 422], ["no_file", 400], ["not_found", 404], ["not_draft", 409], ["too_many", 409], ["storage", 502], ["rate_limited", 429],
        ["bad_form", 400], ["unauthenticated", 401], ["cross_origin", 403],
      ];
      for (const [code, status] of refusals) {
        const sent = await submit(async () => Response.json({ error: code }, { status }));
        assert.equal(sent.length, 1);
        assert.equal(shown("alert"), words.errors[code] ?? words.errors.unknown, `${locale}: ${code}`);
      }
      await submit(async () => {
        throw new Error("offline");
      });
      assert.equal(shown("alert"), words.errors.unknown, `${locale}: no network`);

      const sent = await submit(async () => Response.json({ fileId: "f" }, { status: 201 }));
      assert.equal(sent[0].url, "/api/documents");
      assert.equal(sent[0].init.method, "POST");
      const body = sent[0].init.body as FormData;
      assert.deepEqual([body.get("purpose"), body.get("submissionId")], ["assignment", SUBMISSION]);
      assert.equal((body.get("file") as File).name, "photo.jpg");
      assert.equal(shown("status"), words.done);
    }
    assert.equal(refreshed.length, 3, "the page is refreshed after each success, so the new file is listed");
  } finally {
    globalThis.fetch = realFetch;
    AppRouterContext._currentValue = before;
  }
});
