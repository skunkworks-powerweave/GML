// RTT ticks and ordinary tasks on the phone (WP 7.3; F14 scenario 9): the app's
// own rules (apps/mobile/src/core) against the real routes and database, with a
// network the test switches off, or that loses an answer. All text is invented.

import { appProvider, closeAppDb, phone, resetRequest, type AppProvider } from "./_app-api.ts";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import { needsDatabase } from "./_harness.js";
import { rttWorld, type RttWorld } from "./_rtt-world.js";
import { clockNow, fakePhone } from "./_mobile.ts";
import { Accounts } from "../../apps/mobile/src/core/account.ts";
import type { Net } from "../../apps/mobile/src/core/api.ts";
import { goOn } from "../../apps/mobile/src/core/rtt.ts";
import { attach, type Held } from "../../apps/mobile/src/core/uploads.ts";
import { notReceived, taskStatus } from "../../apps/mobile/src/core/words.ts";
import { startFakeStorage, type FakeStorage } from "./_storage.js";
import { createServer, request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";

const skip = needsDatabase();
let p: AppProvider;
let w: RttWorld;
const tasks: string[] = [];
let storage: FakeStorage;
let proxy: Server;
let providerUrl: string;
before(async () => {
  if (skip) return;
  p = await appProvider();
  w = await rttWorld("workph");
  storage = await startFakeStorage();
  providerUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  // Supabase answers Auth and Storage at one address; so does this.
  proxy = createServer((req, res) => {
    const up = httpRequest(new URL(req.url ?? "/", req.url?.startsWith("/storage/") ? storage.url : providerUrl), { method: req.method, headers: req.headers }, (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers);
      r.pipe(res);
    });
    up.on("error", () => res.destroy());
    req.pipe(up);
  });
  await new Promise<void>((ok) => proxy.listen(0, "127.0.0.1", ok));
  process.env.NEXT_PUBLIC_SUPABASE_URL = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
});
after(async () => {
  if (skip) return;
  process.env.NEXT_PUBLIC_SUPABASE_URL = providerUrl;
  const attempts = `SELECT id FROM assignment_submissions WHERE assignment_id = ANY($1::uuid[])`;
  await w.c.query("SET session_replication_role = replica");
  for (const q of [
    `DELETE FROM files WHERE id IN (SELECT file_id FROM assignment_submission_files WHERE submission_id IN (${attempts}))`,
    `DELETE FROM assignment_submission_files WHERE submission_id IN (${attempts})`,
    `DELETE FROM assignment_submissions WHERE assignment_id = ANY($1::uuid[])`,
    `DELETE FROM assignments WHERE id = ANY($1::uuid[])`,
  ])
    await w.c.query(q, [tasks]);
  await w.c.query("SET session_replication_role = origin");
  proxy.closeAllConnections();
  proxy.close();
  await storage.close();
  await w.cleanup();
  await p.close();
  await closeAppDb();
});

/** One phone of the test's, and its network: `offline` sends nothing, `lose` does the work and drops the answer. */
function handset() {
  const device = fakePhone();
  const line = { offline: false, lose: false, asked: [] as string[], hold: null as Promise<void> | null };
  let user = "";
  const files = new Map<string, Uint8Array>();
  const held: Held = {
    write: (name, bytes) => void files.set(name, bytes),
    read: async (name) => files.get(name) ?? Promise.reject(new Error("no such file")),
    remove: (name) => void files.delete(name),
    names: () => [...files.keys()],
  };
  const net: Net = async (url, init) => {
    if (line.offline) throw new Error("no network");
    const path = new URL(url).pathname.replace("/api/app/v1/", "");
    const token = init.headers.authorization?.slice("Bearer ".length) ?? null;
    const [first, kind, id] = path.split("/");
    await p.pg.query("DELETE FROM rate_limits WHERE key LIKE $1", [`app-%:${user}`]);
    line.asked.push(`${init.method} ${path}`);
    const json = () => JSON.parse(init.body as string);
    /** The files routes take the bytes as they are sent. */
    const upload = async () => {
      resetRequest();
      const request = new Request(url, { method: init.method, headers: init.headers, body: init.body });
      const res =
        path === "files"
          ? await (await import("../../apps/web/src/app/api/app/v1/files/route.ts")).POST(request)
          : await (await import("../../apps/web/src/app/api/app/v1/files/[id]/route.ts")).DELETE(request, { params: Promise.resolve({ id: kind! }) });
      return { status: res.status, raw: await res.text() };
    };
    const r =
      first === "files"
        ? await upload()
        : path === "bootstrap"
          ? await phone.bootstrap(token)
          : path === "session"
        ? init.method === "DELETE"
          ? await phone.signOut(token)
          : await phone.post(json())
        : path === "devices"
          ? await phone.deviceGone(token, json())
          : path === "sync"
            ? await phone.sync(token, json())
            : first !== "rtt"
              ? null
              : !kind
                ? await phone.rtt(token)
                : kind === "subjects"
                  ? await phone.rttSubject(token, id!)
                  : await phone.rttLesson(token, id!);
    if (!r) throw new Error(`the test has no road to ${init.method} ${path}`);
    if (line.lose) throw new Error("the answer was lost");
    // The answer is made, and reaches the phone only later.
    if (path === "bootstrap" && line.hold) await line.hold;
    return { status: r.status, text: async () => r.raw };
  };
  const accounts = new Accounts({ base: "http://app.test", net, secrets: device.store, local: device.local, moment: clockNow, newId: randomUUID, held: () => held });
  const signIn = async (userId: string) => {
    user = userId;
    const login = await p.account(userId);
    assert.deepEqual(await accounts.signIn(login.email, login.password), { ok: true });
    const account = accounts.current()!;
    // As the app does at once: the first exchange gives the cursor changes are taken with.
    assert.equal(await account.engine.sync(), "done");
    return account;
  };
  return { device, line, accounts, signIn, files };
}

const onServer = async (userId: string) =>
  (await w.c.query("SELECT coalesce(rtt_lesson_id, rtt_reading_id) AS id FROM rtt_progress WHERE user_id = $1", [userId])).rows.map((r) => r.id as string).sort();

async function content() {
  const subject = await w.subject();
  const module = await w.module(subject, 1);
  return { subject, a: await w.lesson(module, 1, "Invented a"), b: await w.lesson(module, 2, "Invented b"), c: await w.lesson(module, 3, "Invented c"), reading: await w.reading(subject, 1) };
}
const nextAt = (s: { subject: string; a: string }) => ({ kind: "lesson" as const, subjectId: s.subject, subjectName: "Invented", title: "Invented a", ref: s.a });

test("F14 9: ticked without a network, shown at once, sent once although the answer was lost, and Continue goes on", { skip }, async () => {
  const s = await content();
  const teacher = (await w.addTeacher("Nine")).user;
  const h = handset();
  const me = await h.signIn(teacher.id);
  assert.equal(await me.rtt.openSubject(s.subject), "done");

  h.line.offline = true;
  me.store.tickRtt("lesson", s.a, true, "Invented a");
  me.store.tickRtt("reading", s.reading, true, "Invented reading");
  assert.deepEqual([...me.store.rttTicks()], [[s.a, true], [s.reading, true]]);
  assert.equal(me.store.unsent(), 2, "sign-out will ask");
  assert.equal(await me.engine.sync(), "offline");
  assert.equal(goOn(nextAt(s), me.rtt.subject(s.subject), me.store.rttTicks())!.ref, s.b, "the next lesson not ticked, from what is held");

  h.line.offline = false;
  h.line.lose = true;
  assert.equal(await me.engine.sync(), "offline");
  assert.deepEqual(await onServer(teacher.id), [s.a, s.reading].sort());
  assert.equal(me.store.unsent(), 2, "the phone does not know yet");

  h.line.lose = false;
  assert.equal(await me.engine.sync(), "done");
  assert.deepEqual([me.store.unsent(), me.store.rttTicks().size], [0, 0]);
  const held = me.rtt.subject(s.subject)!;
  assert.deepEqual([held.modules[0]!.lessons.map((l) => l.done), held.readings[0]!.done], [[true, false, false], true], "without asking for the subject again");
  assert.equal(goOn(nextAt(s), held, me.store.rttTicks())!.ref, s.b);
});

test("her latest choice is what stays, also while the one before is on its way", { skip }, async () => {
  const s = await content();
  const teacher = (await w.addTeacher("Latest")).user;
  const h = handset();
  const me = await h.signIn(teacher.id);
  h.line.offline = true;
  me.store.tickRtt("lesson", s.a, true, "Invented a");
  me.store.tickRtt("lesson", s.a, false, "Invented a");
  me.store.tickRtt("lesson", s.a, true, "Invented a");
  assert.equal(me.store.waiting().length, 1, "one that was never sent is changed, not repeated");
  h.line.offline = false;
  h.line.lose = true;
  await me.engine.sync();
  me.store.tickRtt("lesson", s.a, false, "Invented a");
  assert.deepEqual([me.store.waiting().length, me.store.rttTicks().get(s.a)], [2, false]);
  assert.equal(me.store.waiting()[1]!.change.dependsOn, me.store.waiting()[0]!.change.id, "so that it never overtakes");
  h.line.lose = false;
  assert.equal(await me.engine.sync(), "done");
  assert.deepEqual([await onServer(teacher.id), me.store.unsent()], [[], 0]);
});

test("the subject was taken away: the tick is kept, named and said; it goes only when she removes it", { skip }, async () => {
  const s = await content();
  const teacher = (await w.addTeacher("Taken")).user;
  const h = handset();
  const me = await h.signIn(teacher.id);
  await me.rtt.openSubject(s.subject);
  h.line.offline = true;
  me.store.tickRtt("lesson", s.a, true, "Invented a");
  await w.c.query("UPDATE rtt_subjects SET active = false WHERE id = $1", [s.subject]);
  h.line.offline = false;
  assert.equal(await me.engine.sync(), "done");
  const [row] = notReceived(me.store, null, true);
  assert.deepEqual([row!.change.kind, row!.refused, row!.title, me.store.rttTicks().size, me.store.unsent()], ["rttTick", "not_found", { en: "Invented a" }, 0, 1]);
  assert.equal(me.rtt.subject(s.subject)!.modules[0]!.lessons[0]!.done, false);
  // Ticking it again replaces the refused one.
  me.store.tickRtt("lesson", s.a, true, "Invented a");
  assert.equal(me.store.unsent(), 1);
  await me.engine.sync();
  assert.equal(me.store.dismiss(me.store.kept()[0]!.change.id), true);
  assert.equal(me.store.unsent(), 0);
});

test("another person on the phone never sends her ticks; they wait for her", { skip }, async () => {
  const s = await content();
  const [first, second] = [(await w.addTeacher("First")).user, (await w.addTeacher("Second")).user];
  const h = handset();
  const hers = await h.signIn(first.id);
  h.line.offline = true;
  hers.store.tickRtt("lesson", s.a, true, "Invented a");
  await h.accounts.signOut(false);
  h.line.offline = false;
  const other = await h.signIn(second.id);
  assert.deepEqual([other.store.unsent(), other.store.rttTicks().size, await onServer(second.id), await onServer(first.id)], [0, 0, [], []]);
  await h.accounts.signOut(false);
  const back = await h.signIn(first.id);
  assert.deepEqual([await onServer(first.id), back.store.unsent()], [[s.a], 0]);
});

test("Continue is the server's, unless she has ticked that lesson since", () => {
  const lesson = (id: string, done = false) => ({ id, title: `T ${id}`, hash: "h", done });
  const held = { id: "s", name: "Invented subject", modules: [{ lessons: [lesson("a", true), lesson("b")] }, { lessons: [lesson("c")] }] } as never;
  const next = { kind: "lesson" as const, subjectId: "s", subjectName: "Invented subject", title: "T b", ref: "b" };
  const ticks = (...ids: string[]) => new Map(ids.map((id) => [id, true]));
  assert.equal(goOn(next, held, new Map()), next);
  assert.deepEqual(goOn(next, held, ticks("b")), { ...next, ref: "c", title: "T c" });
  // Unticked again on this phone: back to it.
  assert.deepEqual(goOn(next, held, new Map([["a", false], ["b", true], ["c", true]])), { ...next, ref: "a", title: "T a" });
  assert.deepEqual(goOn(next, held, ticks("b", "c")), { ...next, ref: null, title: "Invented subject" }, "nothing left here: the subject");
  assert.equal(goOn(next, null, ticks("b")), next);
  assert.equal(goOn("done", held, ticks("b")), "done");
  assert.equal(goOn(null, held, ticks("b")), null);
});

// ── ordinary tasks ──────────────────────────────────────────────────────────

/** A teacher with one RTT task, and her phone with its list of tasks. */
async function withTask(label: string) {
  const t = await w.addTeacher(label);
  const e = (await w.c.query("SELECT programme_id, cohort_id, id FROM programme_enrolments WHERE teacher_id = $1", [t.teacherId])).rows[0];
  const id = (await w.c.query("INSERT INTO assignments (programme_id, cohort_id, title, kind, requires_review) VALUES ($1, $2, 'Invented task', 'reflection', false) RETURNING id", [e.programme_id, e.cohort_id])).rows[0].id as string;
  tasks.push(id);
  const h = handset();
  const me = await h.signIn(t.user.id);
  assert.equal(await me.ascend.refresh(), "done");
  const spot = { enrolment: e.id as string, task: id };
  const onServer = async () => (await w.c.query("SELECT status, body, link_url AS link FROM assignment_submissions WHERE assignment_id = $1 ORDER BY attempt", [id])).rows;
  return { user: t.user, h, me, spot, onServer };
}

test("a task written and sent without a network arrives once, and the phone says so at once", { skip }, async () => {
  const { h, me, spot, onServer } = await withTask("Offline");
  h.line.offline = true;
  assert.deepEqual([me.store.taskShown(spot)!.editable, me.store.taskShown(spot)!.body], [true, ""]);
  me.store.taskDraft(spot, "First", "");
  me.store.taskDraft(spot, "First and second", "");
  assert.equal(me.store.waiting().length, 1, "what was never sent is changed");
  me.store.taskSend(spot);
  const shown = me.store.taskShown(spot)!;
  assert.deepEqual([shown.body, shown.sending, me.store.unsent()], ["First and second", "queued", 2]);
  assert.equal(taskStatus(me.store, spot, { online: false, sending: false, blocked: false }), "ready");

  h.line.offline = false;
  h.line.lose = true;
  await me.engine.sync();
  h.line.lose = false;
  assert.equal(await me.engine.sync(), "done");
  assert.deepEqual(await onServer(), [{ status: "submitted", body: "First and second", link: null }]);
  const after = me.store.taskShown(spot)!;
  assert.deepEqual([after.body, after.editable, after.sending, me.store.unsent(), after.task.latest!.status], ["First and second", false, null, 0, "submitted"]);
});

test("another device wrote the same task: her text is kept, both are shown, and what she then writes goes", { skip }, async () => {
  const { h, me, spot, onServer } = await withTask("Both");
  me.store.taskDraft(spot, "Base", "");
  await me.engine.sync();
  await w.c.query("UPDATE assignment_submissions SET body = 'Typed on the website' WHERE assignment_id = $1", [spot.task]);

  h.line.offline = true;
  me.store.taskDraft(spot, "Base, and mine", "");
  me.store.taskSend(spot);
  h.line.offline = false;
  assert.equal(await me.engine.sync(), "done");
  assert.deepEqual((await onServer())[0], { status: "draft", body: "Typed on the website", link: null });
  assert.equal(await me.ascend.refresh(), "done");
  const clash = me.store.taskShown(spot)!;
  assert.deepEqual([clash.body, clash.refused.map((r) => r.refused), clash.task.latest!.body], ["Base, and mine", ["changed_elsewhere", "depends_failed"], "Typed on the website"]);
  assert.equal(me.store.unsent(), 2, "kept until she has settled it");

  assert.equal(clash.choose, true, "she says first which words stand");
  me.store.taskSend(spot);
  assert.equal(me.store.waiting().length, 0);

  // "Keep my words": the very text, on top of what she has now seen.
  me.store.taskDraft(spot, clash.body, clash.linkUrl);
  assert.equal(me.store.waiting().length, 1);
  assert.equal(me.store.taskShown(spot)!.choose, false);
  me.store.taskDraft(spot, "Typed on the website, and mine", "");
  assert.equal(await me.engine.sync(), "done");
  assert.equal((await onServer())[0]!.body, "Typed on the website, and mine");
  assert.deepEqual([me.store.unsent(), me.store.taskShown(spot)!.refused.length], [0, 0]);
});

test("a photo added without a network goes before the sending, which lists it", { skip }, async () => {
  const { h, me, spot, onServer } = await withTask("File");
  h.line.offline = true;
  me.store.taskDraft(spot, "With a file", "");
  const added = attach(me.store, me.held!, randomUUID, spot, { name: "invented.pdf", bytes: Buffer.from("%PDF-1.4\ninvented\n%%EOF\n", "latin1") });
  assert.equal(added.ok, true);
  me.store.taskSend(spot);
  assert.deepEqual([me.store.attached(spot).map((f) => f.pending), me.store.unsent()], [[true], 3]);
  h.line.offline = false;
  assert.equal(await me.engine.sync(), "done");
  assert.equal((await onServer())[0]!.status, "submitted");
  assert.deepEqual([me.store.unsent(), me.store.attached(spot).map((f) => [f.id === (added as { fileId: string }).fileId, f.pending]), h.files.size], [0, [[true, false]], 0]);
});

test("a list asked for before a change was taken, answered after it, does not put the old text back", { skip }, async () => {
  const { h, me, spot } = await withTask("Late");
  me.store.taskDraft(spot, "Older", "");
  await me.engine.sync();
  let arrive!: () => void;
  h.line.hold = new Promise<void>((r) => (arrive = r));
  const asked = me.ascend.refresh();
  await delay(1500);
  me.store.taskDraft(spot, "Newer", "");
  assert.equal(await me.engine.sync(), "done");
  arrive();
  assert.equal(await asked, "done");
  h.line.hold = null;
  assert.equal(me.store.taskShown(spot)!.body, "Newer");
  me.store.taskDraft(spot, "Newest", "");
  assert.equal(await me.engine.sync(), "done");
  assert.equal(me.store.taskShown(spot)!.refused.length, 0);
});
