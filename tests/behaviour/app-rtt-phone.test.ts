// RTT on the phone (spec 174, F16 R1 to R3; F14 rows 8 and 11): the app's own
// rules (apps/mobile/src/core/rtt.ts). First against a made-up server, then
// against the real routes (needs a test database). All text is invented.

import { appProvider, closeAppDb, phone, type AppProvider } from "./_app-api.ts";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { needsDatabase } from "./_harness.js";
import { rttWorld, type RttWorld } from "./_rtt-world.js";
import { clockNow, fakePhone, sqlite } from "./_mobile.ts";
import { Accounts } from "../../apps/mobile/src/core/account.ts";
import type { Net, Reply } from "../../apps/mobile/src/core/api.ts";
import { continueTo, programmeShown, Rtt, webHost } from "../../apps/mobile/src/core/rtt.ts";
import { migrate } from "../../apps/mobile/src/core/sql.ts";
import { Store } from "../../apps/mobile/src/core/store.ts";

// ── a made-up server ────────────────────────────────────────────────────────

/** Every element of Markdown, a raw tag and a script link: the website shows it all as typed. */
const BODY = [
  "# Heading\n## Smaller",
  "**bold** *italic* `code` ~~struck~~",
  "- one\n- two\n\n1. first\n2. second",
  "> quoted\n\n```\nfenced\n```\n\n---",
  "| a | b |\n|---|---|\n| 1 | 2 |",
  "![picture](https://example.test/p.png) [link](https://example.test)",
  '<script>alert(1)</script> <a href="x">tag</a> [no](javascript:alert(1))',
].join("\n\n");

const sha = (n: number) => String(n).repeat(64);
type L = { id: string; title: string; hash: string; done: boolean };
const lesson = (id: string, hash = sha(1), done = false): L => ({ id, title: `Lesson ${id}`, hash, done });
const subject = (id: string, ...modules: L[][]) => ({
  id, name: `Subject ${id}`, code: null, active: true, phase: null, term: null, taughtIn: null, resumeModuleId: null,
  modules: modules.map((lessons, i) => ({ id: `${id}-m${i}`, sequence: i + 1, title: `Module ${i + 1}`, description: null, lessons })),
  readings: [], assessments: [], scorm: [], sessions: [],
});

function server() {
  const subjects = new Map([
    ["s1", subject("s1", [lesson("a"), lesson("b")], [lesson("c")])],
    ["s2", subject("s2", [lesson("d")])],
  ]);
  const calls: string[] = [];
  const state = { down: null as Reply | null, shown: ["s1", "s2"] };
  const api = {
    call: async (_method: string, path: string): Promise<Reply> => {
      calls.push(path);
      if (state.down) return state.down;
      const [, kind, id] = path.split("/");
      if (!kind) return { status: 200, body: { subjects: state.shown.map((s) => ({ id: s, name: `Subject ${s}`, progress: null })), next: null } };
      if (kind === "subjects") {
        const s = state.shown.includes(id!) && subjects.get(id!);
        return s ? { status: 200, body: structuredClone(s) } : { status: 404, body: { error: "not_found" } };
      }
      for (const s of subjects.values()) {
        const l = s.modules.flatMap((m) => m.lessons).find((x) => x.id === id);
        if (l && state.shown.includes(s.id)) return { status: 200, body: { id, subjectId: s.id, title: l.title, body: `${BODY} ${l.hash[0]}`, hash: l.hash, video: null } };
      }
      return { status: 404, body: { error: "not_found" } };
    },
  };
  return { subjects, calls, state, api };
}

function fresh() {
  const db = sqlite();
  migrate(db);
  const x = server();
  return { db, x, rtt: new Rtt(db, x.api) };
}
const lessonCalls = (calls: string[]) => calls.filter((c) => c.startsWith("rtt/lessons/")).length;

test("what she opened stays for reading without a network, the text byte for byte", async () => {
  const { x, rtt } = fresh();
  assert.equal(await rtt.refresh(), "done");
  assert.equal(await rtt.openLesson("s1", "b"), "done");
  x.state.down = { status: 0, body: null };
  assert.equal(await rtt.refresh(), "offline");
  assert.equal(await rtt.openLesson("s1", "b"), "offline");
  assert.equal(await rtt.openSubject("s2"), "offline");
  assert.deepEqual(rtt.home()!.subjects.map((s) => s.id), ["s1", "s2"]);
  const b = rtt.lesson("s1", "b")!;
  assert.deepEqual([b.subjectName, b.moduleSequence, b.moduleTitle, b.title, b.position, b.total, b.previousId, b.nextId, b.done], ["Subject s1", 1, "Module 1", "Lesson b", 2, 3, "a", "c", false]);
  assert.equal(b.kept!.body, `${BODY} 1`);
  // Listed, never opened: its place is known, its text is not on the phone. Never opened subject: nothing.
  assert.equal(rtt.lesson("s1", "c")!.kept, null);
  assert.equal(rtt.subject("s2"), null);
  assert.equal(rtt.lesson("s2", "d"), null);
  assert.deepEqual([rtt.onPhone("a"), rtt.onPhone("b")], [false, true]);
});

test("a lesson is fetched again only when its hash changed; place and tick follow the subject", async () => {
  const { x, rtt } = fresh();
  await rtt.openLesson("s1", "b");
  await rtt.openLesson("s1", "b");
  assert.equal(lessonCalls(x.calls), 1);
  // A new lesson in front and a tick: nothing of the lesson itself changed.
  x.subjects.set("s1", subject("s1", [lesson("new"), lesson("a"), lesson("b", sha(1), true)], [lesson("c")]));
  await rtt.openLesson("s1", "b");
  assert.equal(lessonCalls(x.calls), 1);
  assert.deepEqual([rtt.lesson("s1", "b")!.position, rtt.lesson("s1", "b")!.total, rtt.lesson("s1", "b")!.done], [3, 4, true]);
  x.subjects.set("s1", subject("s1", [lesson("a"), lesson("b", sha(2))]));
  await rtt.openLesson("s1", "b");
  assert.equal(lessonCalls(x.calls), 2);
  assert.equal(rtt.lesson("s1", "b")!.kept!.body, `${BODY} 2`);
  // Taken out of the subject: it leaves the phone.
  x.subjects.set("s1", subject("s1", [lesson("a")]));
  assert.equal(await rtt.openLesson("s1", "b"), "gone");
  assert.deepEqual([rtt.lesson("s1", "b"), rtt.onPhone("b")], [null, false]);
});

test("a subject no longer shown leaves with its lessons at the next contact; only an answer of the server removes", async () => {
  const { x, rtt } = fresh();
  await rtt.refresh();
  await rtt.openLesson("s1", "a");
  await rtt.openLesson("s2", "d");
  // No answer, a failing server, the app's routes switched off, a sign-in that ended, junk: all is kept.
  for (const down of [
    { status: 0, body: null },
    { status: 503, body: { error: "unavailable" } },
    { status: 404, body: { error: "not_found" } },
    { status: 401, body: null, auth: "signin" as const },
    { status: 403, body: { error: "inactive" }, auth: "locked" as const },
    { status: 200, body: { hello: 1 } },
  ]) {
    x.state.down = down;
    assert.notEqual(await rtt.refresh(), "done", JSON.stringify(down));
    await rtt.openSubject("s1");
    await rtt.openLesson("s2", "d");
    assert.deepEqual([rtt.home()!.subjects.length, rtt.onPhone("a"), rtt.onPhone("d")], [2, true, true], JSON.stringify(down));
  }
  x.state.down = null;
  x.state.shown = ["s2"];
  assert.equal(await rtt.refresh(), "done");
  assert.deepEqual([rtt.subject("s1"), rtt.onPhone("a"), rtt.onPhone("d")], [null, false, true]);
  // Found out by opening it: the same.
  x.state.shown = [];
  assert.equal(await rtt.openSubject("s2"), "gone");
  assert.deepEqual([rtt.subject("s2"), rtt.onPhone("d"), rtt.home()!.subjects], [null, false, []]);
  // This login has no RTT any more: nothing of it stays.
  x.state.shown = ["s1"];
  await rtt.refresh();
  await rtt.openLesson("s1", "a");
  x.state.down = { status: 403, body: { error: "forbidden" } };
  await rtt.refresh();
  assert.deepEqual([rtt.home(), rtt.subject("s1"), rtt.onPhone("a")], [null, null, false]);
});

test("a full sync leaves it alone; after sign-out a late answer writes nothing", async () => {
  const { db, x, rtt } = fresh();
  await rtt.refresh();
  await rtt.openLesson("s1", "a");
  new Store(db, randomUUID).take(
    { serverTime: "2026-12-23T00:00:00.000Z", offlineUntil: "2027-01-06T00:00:00.000Z", results: [], cursor: "c", full: true, enrolments: [], noteIds: [], copyIds: [], media: [], activities: [], notes: [], copies: [] },
    clockNow(),
  );
  assert.equal(rtt.onPhone("a"), true);
  let answer!: () => void;
  const slow = new Rtt(db, { call: (m, p) => new Promise((go) => (answer = () => go(x.api.call(m, p)))) });
  const late = slow.openSubject("s2");
  slow.stop();
  answer();
  assert.equal(await late, "later");
  assert.equal(rtt.subject("s2"), null);
});

test("the switch only for a person in both; Continue; only a web link opens", () => {
  const ascend = [{ workbook: {} }];
  const other = [{ workbook: null }];
  const home = { subjects: [{}], next: null };
  assert.deepEqual(programmeShown(ascend, null, "rtt"), { programme: "ascend", both: false });
  assert.deepEqual(programmeShown(ascend, { subjects: [] }, "rtt"), { programme: "ascend", both: false });
  assert.deepEqual(programmeShown(other, home, "ascend"), { programme: "rtt", both: false });
  assert.deepEqual(programmeShown(ascend, home, undefined), { programme: "ascend", both: true });
  assert.deepEqual(programmeShown(ascend, home, "rtt"), { programme: "rtt", both: true });

  const next = { subjectId: "s1", subjectName: "S", title: "T" };
  assert.deepEqual(continueTo({ ...next, kind: "lesson", ref: "a" }), { pathname: "/lesson/[subject]/[lesson]", params: { subject: "s1", lesson: "a" } });
  for (const kind of ["reading", "quiz", "scorm"] as const) assert.deepEqual(continueTo({ ...next, kind, ref: null }), { pathname: "/subject/[subject]", params: { subject: "s1" } });
  assert.equal(continueTo("done"), null);
  assert.equal(continueTo(null), null);

  assert.equal(webHost("https://meet.example.test/abc?x=1"), "meet.example.test");
  assert.equal(webHost("http://example.test"), "example.test");
  for (const no of ["javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", "intent://x", "https://user@example.test/", " https://example.test", null]) assert.equal(webHost(no), null, String(no));
});

test("the screens: lesson text is drawn as text, nothing opens from it, and the offline period locks all three", () => {
  const app = resolve(__dirname, "../../apps/mobile/src");
  const read = (f: string) => readFileSync(join(app, f), "utf8");
  const text = read("app/lesson/[subject]/[lesson].tsx");
  assert.match(text, /<P>\{kept\.body\}<\/P>/);
  assert.doesNotMatch(text, /Linking|openURL|WebView|markdown|dangerously/i);
  for (const f of ["app/lesson/[subject]/[lesson].tsx", "app/subject/[subject].tsx"]) assert.match(read(f), /app\.lock \? null/, f);
  // The list is drawn only after the lock has been asked.
  assert.match(read("app/(tabs)/index.tsx"), /app\.lock \? \([\s\S]*?<RttHome/);
  const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)]));
  for (const f of walk(app)) assert.doesNotMatch(readFileSync(f, "utf8"), /react-native-webview|<WebView/, f);
  // Ticks come with a later package: nothing here writes.
  for (const f of ["core/rtt.ts", "app/subject/[subject].tsx", "app/lesson/[subject]/[lesson].tsx", "ui/RttHome.tsx"]) assert.doesNotMatch(read(f), /"POST"|"DELETE", "rtt/, f);
});

// ── the real routes ─────────────────────────────────────────────────────────

const skip = needsDatabase();
let p: AppProvider;
let w: RttWorld;
before(async () => {
  if (skip) return;
  p = await appProvider();
  w = await rttWorld("rttph");
});
after(async () => {
  if (skip) return;
  await w.cleanup();
  await p.close();
  await closeAppDb();
});

/** The app's own accounts and API client, the test's road under them. */
async function signedIn(userId: string) {
  const device = fakePhone();
  const asked: string[] = [];
  const net: Net = async (url, init) => {
    const path = new URL(url).pathname.replace("/api/app/v1/", "");
    const token = init.headers.authorization?.slice("Bearer ".length) ?? null;
    const [first, kind, id] = path.split("/");
    await p.pg.query("DELETE FROM rate_limits WHERE key LIKE $1", [`app-%:${userId}`]);
    asked.push(path);
    const r =
      path === "session" && init.method === "POST"
        ? await phone.post(JSON.parse(init.body as string))
        : first !== "rtt"
          ? null
          : !kind
            ? await phone.rtt(token)
            : kind === "subjects"
              ? await phone.rttSubject(token, id!)
              : await phone.rttLesson(token, id!);
    if (!r) throw new Error(`the test has no road to ${init.method} ${path}`);
    return { status: r.status, text: async () => r.raw };
  };
  const accounts = new Accounts({ base: "http://app.test", net, secrets: device.store, local: device.local, moment: clockNow, newId: randomUUID });
  const login = await p.account(userId);
  assert.deepEqual(await accounts.signIn(login.email, login.password), { ok: true });
  return { rtt: accounts.current()!.rtt, asked };
}

test("against the real routes: kept, fetched again only when changed, gone after a move", { skip }, async () => {
  const subjectId = await w.subject({ zoneId: w.zoneId, name: `Near ${w.T}` });
  const moduleId = await w.module(subjectId, 1, "Planning");
  const one = await w.lesson(moduleId, 1, "Invented one");
  const two = await w.lesson(moduleId, 2, "Invented two");
  await w.c.query(`UPDATE rtt_lessons SET body_md = $2 WHERE id = $1`, [one, BODY]);
  const mover = await w.addTeacher("Mover", w.zoneId);
  const other = await w.addTeacher("Other", w.zoneYId);
  const { rtt, asked } = await signedIn(mover.user.id);

  assert.equal(await rtt.refresh(), "done");
  assert.ok(rtt.home()!.subjects.some((s) => s.id === subjectId));
  assert.equal(await rtt.openLesson(subjectId, one), "done");
  assert.equal(await rtt.openLesson(subjectId, two), "done");
  assert.equal(rtt.lesson(subjectId, one)!.kept!.body, BODY, "as stored: the phone draws what the website draws");
  assert.equal(rtt.lesson(subjectId, one)!.nextId, two);

  await w.c.query(`UPDATE rtt_lessons SET body_md = 'Invented new text' WHERE id = $1`, [one]);
  asked.length = 0;
  await rtt.openLesson(subjectId, one);
  await rtt.openLesson(subjectId, two);
  assert.deepEqual(asked.filter((a) => a.startsWith("rtt/lessons/")), [`rtt/lessons/${one}`]);
  assert.equal(rtt.lesson(subjectId, one)!.kept!.body, "Invented new text");

  await w.c.query(`UPDATE teachers SET school_id = (SELECT school_id FROM teachers WHERE id = $2) WHERE id = $1`, [mover.teacherId, other.teacherId]);
  assert.equal(await rtt.refresh(), "done");
  assert.deepEqual([rtt.subject(subjectId), rtt.onPhone(one), rtt.onPhone(two)], [null, false, false]);
  assert.equal(await rtt.openSubject(subjectId), "gone");

  // A login without RTT keeps nothing of it.
  const member = await w.user("Outsider", "member");
  const outsider = await signedIn(member.id);
  await outsider.rtt.refresh();
  assert.equal(outsider.rtt.home(), null);
});
