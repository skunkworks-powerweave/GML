// Ordinary tasks from the phone (WP 7.3; F16 R6, D-62): the draft saved only over
// what she had in front of her, sent once with exactly the words and files she
// saw, over the real routes and the real database. All text is invented.

import { appProvider, closeAppDb, phone as api, resetRequest, type AppProvider } from "./_app-api.ts";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import { createServer, request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { drizzle } from "drizzle-orm/node-postgres";
import { connect, needsDatabase } from "./_harness.js";
import { rttWorld, type RttUser, type RttWorld } from "./_rtt-world.js";
import { answersOf, workbookWorld } from "./_workbook-world.js";
import { startFakeStorage, type FakeStorage } from "./_storage.js";
import { DRAFT_MAX } from "../../packages/shared/src/api-contracts/app/sync.ts";

const skip = needsDatabase();
const ASCEND = "00000000-0000-0000-0000-000000000102";
let p: AppProvider;
let w: RttWorld;
let storage: FakeStorage;
let proxy: Server;
let providerUrl: string;
const made = { tasks: [] as string[], users: [] as string[], cohorts: [] as string[], deciders: [] as string[] };

/** Supabase answers Auth and Storage at one address; so does this (as in app-files.test.ts). */
function startProxy(auth: string, files: string): Promise<Server> {
  const server = createServer((req, res) => {
    const up = httpRequest(new URL(req.url ?? "/", req.url?.startsWith("/storage/") ? files : auth), { method: req.method, headers: req.headers }, (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers);
      r.pipe(res);
    });
    up.on("error", () => res.destroy());
    req.pipe(up);
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok(server)));
}

before(async () => {
  if (skip) return;
  p = await appProvider();
  w = await rttWorld("tasksync");
  storage = await startFakeStorage();
  providerUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  proxy = await startProxy(providerUrl, storage.url);
  process.env.NEXT_PUBLIC_SUPABASE_URL = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
});
after(async () => {
  if (skip) return;
  process.env.NEXT_PUBLIC_SUPABASE_URL = providerUrl;
  const attempts = `SELECT id FROM assignment_submissions WHERE assignment_id = ANY($1::uuid[])`;
  await w.c.query("SET session_replication_role = replica");
  try {
    for (const q of [
      `DELETE FROM notifications WHERE entity_id IN (SELECT id::text FROM approvals WHERE item_id IN (${attempts}))`,
      `DELETE FROM approvals WHERE item_id IN (${attempts})`,
      `DELETE FROM files WHERE id IN (SELECT file_id FROM assignment_submission_files WHERE submission_id IN (${attempts}))`,
      `DELETE FROM assignment_submission_files WHERE submission_id IN (${attempts})`,
      `DELETE FROM assignment_submissions WHERE assignment_id = ANY($1::uuid[])`,
      `DELETE FROM assignments WHERE id = ANY($1::uuid[])`,
    ])
      await w.c.query(q, [made.tasks]);
    await w.c.query("DELETE FROM files WHERE owner_user_id = ANY($1::uuid[])", [made.users]);
    await w.c.query("DELETE FROM programme_enrolments WHERE cohort_id = ANY($1::uuid[])", [made.cohorts]);
    await w.c.query("DELETE FROM cohorts WHERE id = ANY($1::uuid[])", [made.cohorts]);
    await w.c.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [made.deciders]);
  } finally {
    await w.c.query("SET session_replication_role = origin");
  }
  proxy.closeAllConnections();
  proxy.close();
  await storage.close();
  await w.cleanup();
  await p.close();
  await closeAppDb();
});

const one = async (q: string, v: unknown[] = []) => (await w.c.query(q, v)).rows[0] as Record<string, any>;

type Her = { id: string; teacherId: string; enrolment: string; programme: string; cohort: string };
/** A teacher, whom the database enrols in RTT. */
async function teacher(label: string): Promise<Her> {
  const t = await w.addTeacher(label);
  made.users.push(t.user.id);
  const e = await one("SELECT id, programme_id, cohort_id FROM programme_enrolments WHERE teacher_id = $1", [t.teacherId]);
  return { id: t.user.id, teacherId: t.teacherId, enrolment: e.id, programme: e.programme_id, cohort: e.cohort_id };
}
/** The same person in ASCEND too. */
async function alsoAscend(her: Her): Promise<Her> {
  const cohort = (await one("INSERT INTO cohorts (programme_id, code, label) VALUES ($1, $2, $3) RETURNING id", [ASCEND, `t${randomUUID().slice(0, 12)}`, "Invented cohort"])).id;
  made.cohorts.push(cohort);
  const enrolment = (await one("INSERT INTO programme_enrolments (programme_id, cohort_id, teacher_id, status) VALUES ($1, $2, $3, 'active') RETURNING id", [ASCEND, cohort, her.teacherId])).id;
  return { ...her, programme: ASCEND, cohort, enrolment };
}
async function task(her: Her, review = false, title = "Invented task") {
  const id = (await one("INSERT INTO assignments (programme_id, cohort_id, title, kind, requires_review, instructions) VALUES ($1, $2, $3, 'assignment', $4, 'Invented instructions') RETURNING id", [her.programme, her.cohort, title, review])).id;
  made.tasks.push(id);
  return id as string;
}
const attempts = async (her: Her, assignment: string) =>
  (await w.c.query("SELECT attempt, status, body, link_url AS link FROM assignment_submissions WHERE enrolment_id = $1 AND assignment_id = $2 ORDER BY attempt", [her.enrolment, assignment])).rows;

type Sent = { id: string } & Record<string, unknown>;
type Got = { said: string; mark?: number };

/** Signed in on a phone that has asked once. */
async function onPhone(who: { id: string } | RttUser, token?: string) {
  const access = token ?? (await p.signedIn(who.id)).accessToken;
  const deviceId = randomUUID();
  let cursor: string | null = null;
  const send = async (...changes: Sent[]): Promise<Got[]> => {
    await w.c.query("DELETE FROM rate_limits WHERE key = $1", [`app-sync:${who.id}`]);
    const r = await api.sync(access, { deviceId, sentAt: new Date().toISOString(), cursor, changes });
    assert.equal(r.status, 200, r.error);
    cursor = r.body.cursor;
    return r.body.results.map((y) => ({ said: `${y.result}${y.error ? ` ${y.error}` : ""}`, mark: y.revision }));
  };
  const tasks = async () => {
    await w.c.query("DELETE FROM rate_limits WHERE key = $1", [`app-bootstrap:${who.id}`]);
    const r = await api.bootstrap(access);
    assert.equal(r.status, 200, r.error);
    return r.body.myTasks;
  };
  const taskOf = async (assignment: string) => (await tasks()).find((t) => t.id === assignment)!;
  await send();
  return { token: access, send, tasks, taskOf };
}
const said = async (r: Promise<Got[]>) => (await r).map((x) => x.said);

const save = (her: Her, assignmentId: string, body: string, seen: number, more: Record<string, unknown> = {}): Sent => ({ id: randomUUID(), kind: "task", enrolmentId: her.enrolment, assignmentId, body, linkUrl: null, seen, ...more });
const sendIt = (her: Her, assignmentId: string, body: string, more: Record<string, unknown> = {}): Sent => ({ id: randomUUID(), kind: "taskSubmit", enrolmentId: her.enrolment, assignmentId, body, linkUrl: null, files: [], ...more });

test("saved over what she saw, once; another device's text is never written over, and both are kept", { skip }, async () => {
  const her = await teacher("Two");
  const id = await task(her);
  const [a, b] = [await onPhone(her), await onPhone(her)];
  const before = await a.taskOf(id);
  assert.deepEqual([before.latest, before.canStart, before.ascend, before.instructions], [null, true, false, "Invented instructions"]);

  const first = save(her, id, "Words of phone A\r\nsecond line  ", before.seen);
  const [r] = await a.send(first);
  assert.equal(r!.said, "accepted");
  assert.deepEqual(await attempts(her, id), [{ attempt: 1, status: "draft", body: "Words of phone A\nsecond line", link: null }]);
  assert.deepEqual(await a.send(first), [r], "a lost answer: the same again");
  const held = await a.taskOf(id);
  assert.deepEqual([held.latest!.body, held.seen], ["Words of phone A\nsecond line", r!.mark]);

  // B still holds what it saw before: nothing.
  assert.deepEqual(await said(b.send(save(her, id, "Words of phone B", before.seen))), ["refused changed_elsewhere"]);
  assert.equal((await attempts(her, id))[0]!.body, "Words of phone A\nsecond line");
  // The same words as are there: fine, whatever it saw.
  assert.deepEqual(await said(b.send(save(her, id, "Words of phone A\nsecond line", before.seen))), ["accepted"]);
  // Having seen them, B may write.
  assert.deepEqual(await said(b.send(save(her, id, "Words of phone B", (await b.taskOf(id)).seen))), ["accepted"]);
  assert.equal((await attempts(her, id))[0]!.body, "Words of phone B");
});

test("another device's save that is still on its way: hers waits for it, and then writes nothing over it", { skip }, async () => {
  const her = await teacher("Race");
  const id = await task(her);
  const f = await onPhone(her);
  await f.send(save(her, id, "Base", (await f.taskOf(id)).seen));
  const seen = (await f.taskOf(id)).seen;
  const other = await connect();
  try {
    await other.query("BEGIN");
    await other.query("UPDATE assignment_submissions SET body = 'Typed on the website' WHERE assignment_id = $1", [id]);
    let answered = false;
    const phone = f.send(save(her, id, "Typed on the phone", seen)).then((r) => ((answered = true), r));
    await delay(500);
    assert.equal(answered, false, "it waits");
    await other.query("COMMIT");
    assert.deepEqual(await said(phone), ["refused changed_elsewhere"]);
    assert.equal((await attempts(her, id))[0]!.body, "Typed on the website");
  } finally {
    await other.end();
  }
});

test("a second change made before the first was answered rests on it; a refused one takes its submission with it", { skip }, async () => {
  const her = await teacher("Chain");
  const id = await task(her);
  const f = await onPhone(her);
  const empty = (await f.taskOf(id)).seen;
  const one_ = save(her, id, "One", empty);
  const two = save(her, id, "Two", empty, { dependsOn: one_.id });
  assert.deepEqual(await said(f.send(two)), ["wait"], "the one before has not arrived");
  assert.deepEqual(await said(f.send(one_, two)), ["accepted", "accepted"]);
  assert.equal((await attempts(her, id))[0]!.body, "Two");

  const late = save(her, id, "From before", empty);
  const submit = sendIt(her, id, "From before", { dependsOn: late.id });
  assert.deepEqual(await said(f.send(late, submit)), ["refused changed_elsewhere", "refused depends_failed"]);
  assert.deepEqual(await attempts(her, id), [{ attempt: 1, status: "draft", body: "Two", link: null }]);
});

test("sent once, with exactly the words she saw", { skip }, async () => {
  const her = await teacher("Send");
  const id = await task(her);
  const f = await onPhone(her);
  const empty = (await f.taskOf(id)).seen;
  assert.deepEqual(await said(f.send(sendIt(her, id, ""))), ["refused empty"]);
  assert.deepEqual(await attempts(her, id), [], "nothing is started by what is refused");
  const seen = (await f.send(save(her, id, "The words", empty, { linkUrl: "https://example.org" })))[0]!.mark!;

  assert.deepEqual(await said(f.send(sendIt(her, id, "Other words", { linkUrl: "https://example.org", seen }))), ["refused changed_elsewhere"]);
  assert.deepEqual(await said(f.send(sendIt(her, id, "The words", { seen }))), ["refused changed_elsewhere"], "without the link she saw");
  assert.deepEqual(await said(f.send(sendIt(her, id, "The words", { linkUrl: "https://example.org" }))), ["refused invalid_answers"], "not saying what she saw");
  const go = sendIt(her, id, "The words", { linkUrl: "https://example.org", seen });
  assert.deepEqual(await said(f.send(go)), ["accepted"]);
  assert.deepEqual(await said(f.send(go)), ["accepted"]);
  assert.deepEqual(await attempts(her, id), [{ attempt: 1, status: "submitted", body: "The words", link: "https://example.org/" }]);
  assert.equal((await one("SELECT count(*)::int AS n FROM audit_log WHERE action = 'assignment.submitted' AND user_id = $1", [her.id])).n, 1);
  assert.deepEqual(await said(f.send(save(her, id, "After", empty))), ["refused already_submitted"]);
  assert.deepEqual(await said(f.send(sendIt(her, id, "The words", { linkUrl: "https://example.org" }))), ["refused already_submitted"]);
});

/** A reviewer asks for changes to what was sent for `id`. */
async function sendBack(id: string) {
  const admin = { ...(await one("INSERT INTO users (id, email, name, role) VALUES (gen_random_uuid(), $1, 'Invented decider', 'programme_admin') RETURNING id", [`decider-${randomUUID()}@example.test`])), role: "programme_admin" } as { id: string; role: string };
  made.deciders.push(admin.id);
  const asked = await one("SELECT a.id FROM approvals a JOIN assignment_submissions s ON s.id = a.item_id WHERE s.assignment_id = $1 AND a.status = 'pending'", [id]);
  const c = await connect();
  try {
    const { decideApproval } = await import("../../apps/web/src/lib/approvals/index.ts");
    assert.equal((await decideApproval(drizzle(c) as never, { approvalId: asked.id, decision: "changes_requested", comment: "Add a date", actor: admin })).ok, true);
  } finally {
    await c.end();
  }
}

test("words written before the work was sent back never go into the next attempt unseen", { skip }, async () => {
  const her = await teacher("Unseen");
  const id = await task(her, true);
  const [old, web] = [await onPhone(her), await onPhone(her)];
  const empty = (await old.taskOf(id)).seen;
  // Another device writes, sends, and is told to change it.
  const start = save(her, id, "Same words", empty);
  const typed = (await web.send(start, sendIt(her, id, "Same words", { dependsOn: start.id })))[0]!.mark!;
  await sendBack(id);
  // This phone still thinks nothing was ever written, or that the first attempt is open.
  const mine = save(her, id, "Written long ago", empty);
  assert.deepEqual(await said(old.send(mine, sendIt(her, id, "Written long ago", { dependsOn: mine.id }))), ["refused changed_elsewhere", "refused depends_failed"]);
  assert.deepEqual((await attempts(her, id)).map((a) => a.attempt), [1], "and no second attempt was begun");
  await web.send(save(her, id, "Same words", (await web.taskOf(id)).seen));
  assert.deepEqual(await said(old.send(sendIt(her, id, "Same words", { seen: typed }))), ["refused changed_elsewhere"], "the very words, but of the attempt before");
  assert.deepEqual((await attempts(her, id)).map((a) => a.status), ["changes_requested", "draft"]);
  assert.deepEqual(await said(old.send(sendIt(her, id, "Same words", { seen: (await old.taskOf(id)).seen }))), ["accepted"]);
});

test("reviewed work, too, is sent only as she saw it", { skip }, async () => {
  const her = await teacher("As seen");
  const id = await task(her, true);
  const f = await onPhone(her);
  const seen = (await f.send(save(her, id, "What she saw", (await f.taskOf(id)).seen)))[0]!.mark!;
  assert.deepEqual(await said(f.send(sendIt(her, id, "Something else", { seen }))), ["refused changed_elsewhere"]);
  assert.deepEqual(await attempts(her, id), [{ attempt: 1, status: "draft", body: "What she saw", link: null }]);
  assert.equal((await w.c.query("SELECT 1 FROM approvals a JOIN assignment_submissions s ON s.id = a.item_id WHERE s.assignment_id = $1", [id])).rowCount, 0);
});

test("a workbook activity's task takes no words, sending or file by this road", { skip }, async () => {
  const x = await workbookWorld(w.c, "tasksync");
  try {
    const book = await x.workbook("submit");
    const who = await x.person("book");
    await x.start(who, book);
    await x.draft(who, book, answersOf("Invented"));
    const her: Her = { id: who.user, teacherId: "", enrolment: who.enrolment, programme: ASCEND, cohort: x.cohort };
    const f = await onPhone(her);
    assert.deepEqual(await f.tasks(), []);
    assert.deepEqual(await said(f.send(save(her, book.assignment!, "x", 0), sendIt(her, book.assignment!, "x", { seen: 0 }))), ["refused not_found", "refused not_found"]);
    assert.equal(await upload(f.token, { id: randomUUID(), enrolmentId: her.enrolment, assignmentId: book.assignment! }, pdf("x")), "404 not_found");
    assert.deepEqual((await attempts(her, book.assignment!)).map((a) => [a.status, a.body]), [["draft", null]]);
  } finally {
    await x.finish();
  }
});

test("a task switched off: her open draft can still be finished, nothing new begins", { skip }, async () => {
  const [her, late] = [await teacher("Off"), await teacher("Too late")];
  const id = await task(her);
  const f = await onPhone(her);
  await f.send(save(her, id, "Begun", (await f.taskOf(id)).seen));
  await w.c.query("UPDATE assignments SET active = false WHERE id = $1", [id]);
  const now = await f.taskOf(id);
  assert.deepEqual([now.open, now.canStart], [true, false]);
  assert.deepEqual(await said(f.send(save(her, id, "Finished", now.seen))), ["accepted"]);
  const g = await onPhone(late);
  assert.deepEqual(await said(g.send(save({ ...late, programme: her.programme }, id, "New", now.seen))), ["refused not_open"]);
});

test("reviewed work: one request however often it is sent; sent back, the next attempt is written from the phone", { skip }, async () => {
  const her = await teacher("Review");
  const id = await task(her, true);
  const f = await onPhone(her);
  const start = save(her, id, "For review", (await f.taskOf(id)).seen);
  const go = sendIt(her, id, "For review", { dependsOn: start.id });
  assert.deepEqual(await said(f.send(start, go)), ["accepted", "accepted"]);
  assert.deepEqual(await said(f.send(start, go)), ["accepted", "accepted"]);
  const asked = await w.c.query("SELECT a.id FROM approvals a JOIN assignment_submissions s ON s.id = a.item_id WHERE s.assignment_id = $1", [id]);
  assert.equal(asked.rowCount, 1);

  await sendBack(id);
  const back = await f.taskOf(id);
  assert.deepEqual([back.latest!.status, back.latest!.feedback, back.canStart, back.feedback], ["changes_requested", "Add a date", true, "Add a date"]);
  assert.deepEqual(await said(f.send(save(her, id, "For review, dated", back.seen))), ["accepted"]);
  const now = await f.taskOf(id);
  assert.deepEqual([now.latest!.attempt, now.latest!.status, now.latest!.body, now.feedback], [2, "draft", "For review, dated", "Add a date"]);
});

test("only her own tasks, and only while she has them", { skip }, async () => {
  const [her, other] = [await teacher("Mine"), await teacher("Theirs")];
  const [mine, theirs] = [await task(her), await task(other)];
  const f = await onPhone(her);
  const seen = (await f.taskOf(mine)).seen;
  // Another's enrolment, and a task of a programme that enrolment is not in: not found.
  const ascend = await alsoAscend(await teacher("Elsewhere"));
  const foreign = await task(ascend);
  assert.deepEqual(await said(f.send(save(other, theirs, "x", seen), save(her, foreign, "x", seen), sendIt(her, foreign, "x"))), ["refused not_found", "refused not_found", "refused not_found"]);
  assert.deepEqual([await attempts(other, theirs), await attempts(her, foreign)], [[], []]);
  assert.equal((await f.tasks()).some((t) => t.id === foreign), false);

  assert.deepEqual(await said(f.send(save(her, mine, "y".repeat(DRAFT_MAX + 1), seen), save(her, mine, "ok", seen, { linkUrl: "javascript:alert(1)" }))), ["refused too_long", "refused invalid_link"]);
  assert.deepEqual(await attempts(her, mine), []);
  assert.deepEqual(await said(f.send(save(her, mine, "y".repeat(DRAFT_MAX), seen))), ["accepted"]);

  await w.c.query("UPDATE users SET active = false WHERE id = $1", [her.id]);
  const r = await api.sync(f.token, { deviceId: randomUUID(), sentAt: new Date().toISOString(), cursor: null, changes: [save(her, mine, "after", seen)] });
  assert.notEqual(r.status, 200);
  assert.equal((await attempts(her, mine))[0]!.body!.length, DRAFT_MAX);
  await w.c.query("UPDATE users SET active = true WHERE id = $1", [her.id]);
});

test("a person in both programmes: tasks and a tick of each in one message", { skip }, async () => {
  const her = await teacher("Both");
  const inAscend = await alsoAscend(her);
  const [rtt, ascend] = [await task(her, false, "RTT invented"), await task(inAscend, false, "ASCEND invented")];
  const subject = await w.subject({});
  const lesson = await w.lesson(await w.module(subject, 1), 1);
  const f = await onPhone(her);
  const all = await f.tasks();
  assert.deepEqual(all.filter((t) => [rtt, ascend].includes(t.id)).map((t) => [t.id === rtt ? "rtt" : "ascend", t.ascend, t.enrolmentId]).sort(), [["ascend", true, inAscend.enrolment], ["rtt", false, her.enrolment]]);
  const seen = all.find((t) => t.id === rtt)!.seen;
  assert.deepEqual(
    await said(f.send(save(her, rtt, "RTT words", seen), save(inAscend, ascend, "ASCEND words", seen), { id: randomUUID(), kind: "rttTick", item: "lesson", itemId: lesson, done: true })),
    ["accepted", "accepted", "accepted"],
  );
});

// ── files ───────────────────────────────────────────────────────────────────

const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n", "latin1");
const pdf = (n: string) => Buffer.concat([PDF, Buffer.from(`% invented ${n}\n%%EOF\n`, "latin1")]);

async function upload(token: string, fields: Record<string, string>, bytes: Buffer) {
  await w.c.query("DELETE FROM rate_limits WHERE key LIKE 'app-files:%'");
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  fd.set("file", new Blob([bytes]), "invented.pdf");
  resetRequest();
  const { POST } = await import("../../apps/web/src/app/api/app/v1/files/route.ts");
  const res = await POST(new Request("http://app.test/api/app/v1/files", { method: "POST", body: fd, headers: { authorization: `Bearer ${token}` } }));
  const body = (await res.json()) as { error?: string; fileId?: string; attempt?: number };
  return res.ok ? `${res.status} ${body.fileId} ${body.attempt}` : `${res.status} ${body.error}`;
}
async function unfile(token: string, fileId: string, where: Record<string, string>) {
  await w.c.query("DELETE FROM rate_limits WHERE key LIKE 'app-files:%'");
  resetRequest();
  const { DELETE } = await import("../../apps/web/src/app/api/app/v1/files/[id]/route.ts");
  const res = await DELETE(new Request(`http://app.test/api/app/v1/files/${fileId}?${new URLSearchParams(where)}`, { method: "DELETE", headers: { authorization: `Bearer ${token}` } }), { params: Promise.resolve({ id: fileId }) });
  return res.status;
}

test("a file that arrives while the website sends the work waits, and is then refused as too late", { skip }, async () => {
  const her = await teacher("Race file");
  const id = await task(her);
  const f = await onPhone(her);
  await f.send(save(her, id, "Words", (await f.taskOf(id)).seen));
  const site = await connect();
  try {
    await site.query("BEGIN");
    await site.query("UPDATE assignment_submissions SET status = 'submitted', submitted_at = now() WHERE assignment_id = $1", [id]);
    const sending = upload(f.token, { id: randomUUID(), enrolmentId: her.enrolment, assignmentId: id }, pdf("late"));
    await delay(700);
    await site.query("COMMIT");
    assert.equal(await sending, "409 already_submitted");
  } finally {
    await site.end();
  }
});

test("files under the phone's id: stored once, named in what is sent, removed only from her draft", { skip }, async () => {
  const [her, other] = [await teacher("Files"), await teacher("Nosy")];
  const id = await task(her);
  const f = await onPhone(her);
  const where = { enrolmentId: her.enrolment, assignmentId: id };
  const [a, b] = [randomUUID(), randomUUID()];
  assert.equal(await upload(f.token, { id: a, ...where }, pdf("a")), `200 ${a} 1`);
  assert.equal(await upload(f.token, { id: a, ...where }, pdf("a")), `200 ${a} 1`);
  assert.equal(await upload(f.token, { id: a, ...where }, pdf("other bytes")), "409 id_used");
  assert.equal(await upload(f.token, { id: b, ...where }, pdf("a")), `200 ${a} 1`, "the same bytes are one file");
  assert.equal(await upload(f.token, { id: b, ...where }, pdf("b")), `200 ${b} 1`);
  assert.equal(await upload(f.token, { id: randomUUID(), ...where }, Buffer.from("plain")), "422 unsupported");
  const nosy = await onPhone(other);
  assert.equal(await upload(nosy.token, { id: randomUUID(), ...where }, pdf("x")), "404 not_found");
  assert.equal(await unfile(nosy.token, a, where), 404);
  assert.deepEqual((await f.taskOf(id)).latest!.files.map((x) => x.id), [a, b]);

  const seen = (await f.taskOf(id)).seen;
  const typed = (await f.send(save(her, id, "With files", seen)))[0]!.mark;
  assert.deepEqual(await said(f.send(sendIt(her, id, "With files", { files: [a], seen: typed }))), ["refused changed_elsewhere"]);
  assert.equal(await unfile(f.token, b, where), 200);
  assert.equal(await unfile(f.token, b, where), 200, "a repeat");
  assert.deepEqual(await said(f.send(sendIt(her, id, "With files", { files: [a], seen: typed }))), ["accepted"]);
  assert.equal(await unfile(f.token, a, where), 409);
  assert.equal(await upload(f.token, { id: randomUUID(), ...where }, pdf("late")), "409 already_submitted");
  assert.equal(await upload(f.token, { id: a, ...where }, pdf("a")), `200 ${a} 1`, "a repeat of what was taken");
});

// ── the website's own functions ─────────────────────────────────────────────

test("the website: saved only over what the page showed; without that it saves as before; sent as shown", { skip }, async () => {
  const her = await teacher("Web");
  const id = await task(her);
  const lib = await import("../../apps/web/src/lib/assignments.ts");
  const { submitAttempt } = await import("../../apps/web/src/lib/programmes/submit-attempt.ts");
  const actor = { id: her.id, role: "teacher" };
  const [c1, c2] = [await connect(), await connect()];
  try {
    const [one_, two] = [drizzle(c1) as never, drizzle(c2) as never];
    const started = await lib.startAttempt(one_, actor, id);
    assert.equal(started.ok, true);
    const sub = (started as { submissionId: string }).submissionId;
    const empty = lib.draftMark(1, null, null);
    // Two tabs at once, both having seen the empty draft: one is written, the other is told what is there.
    const both = await Promise.all([lib.saveDraft(one_, actor, sub, { body: "Tab one", linkUrl: "", seen: empty }), lib.saveDraft(two, actor, sub, { body: "Tab two", linkUrl: "", seen: empty })]);
    assert.deepEqual(both.map((r) => (r.ok ? "ok" : r.error)).sort(), ["changed_elsewhere", "ok"]);
    const stored = (await attempts(her, id))[0]!.body;
    const lost = both.find((r) => !r.ok) as { stored: { body: string } };
    assert.equal(lost.stored.body, stored);
    assert.deepEqual(await lib.saveDraft(one_, actor, sub, { body: "x".repeat(DRAFT_MAX + 1), linkUrl: "" }), { ok: false, error: "too_long" });
    assert.equal((await attempts(her, id))[0]!.body, stored);
    // A page from before this change sends no mark: as before.
    assert.deepEqual(await lib.saveDraft(two, actor, sub, { body: "Old page", linkUrl: "" }), { ok: true });

    assert.deepEqual(await submitAttempt(two, actor, sub, { body: "Tab one", linkUrl: null, files: [] }), { ok: false, error: "changed_elsewhere" });
    assert.equal((await attempts(her, id))[0]!.status, "draft");
    assert.deepEqual(await submitAttempt(two, actor, sub, { body: "Old page", linkUrl: "", files: [] }), { ok: true });
  } finally {
    await c1.end();
    await c2.end();
  }
});
