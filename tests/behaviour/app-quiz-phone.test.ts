// Quizzes that count and My record on the phone (spec 174, F16 R7 and R8): the
// app's own rules (apps/mobile/src/core/quiz.ts and store.ts), first against a
// made-up server and a made-up clock, then against the real routes (needs a
// test database). All text is invented.

import { appProvider, closeAppDb, phone, request, resetRequest, type AppProvider } from "./_app-api.ts";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { connect, needsDatabase } from "./_harness.js";
import { rttWorld, type RttWorld } from "./_rtt-world.js";
import { ASCEND, melWorld } from "./_mel-world.js";
import { appDb } from "./_review-world.js";
import { fakePhone, sqlite } from "./_mobile.ts";
import { Accounts } from "../../apps/mobile/src/core/account.ts";
import type { Net, Reply } from "../../apps/mobile/src/core/api.ts";
import { online } from "../../apps/mobile/src/core/ascend.ts";
import type { Moment } from "../../apps/mobile/src/core/offline.ts";
import { QuizRun, type Question } from "../../apps/mobile/src/core/quiz.ts";
import { migrate } from "../../apps/mobile/src/core/sql.ts";
import { Store } from "../../apps/mobile/src/core/store.ts";
import { quizResultResponse, type QuizResultResponse } from "../../packages/shared/src/api-contracts/app/quizzes.ts";

// ── a made-up server and a made-up clock ────────────────────────────────────

/** Both clocks of a phone; `pass` moves them, by different amounts when it sleeps or is set. */
function clock() {
  const at = { wall: Date.parse("2026-12-24T10:00:00Z"), mono: 1000 };
  return {
    at,
    now: (): Moment => ({ ...at, run: "test" }),
    pass: (seconds: number, wall = seconds) => {
      at.mono += seconds * 1000;
      at.wall += wall * 1000;
    },
  };
}

const QUESTIONS: Question[] = [
  { id: "q1", prompt: "Invented 1", options: ["a", "b", "c"] },
  { id: "q2", prompt: "Invented 2", options: ["a", "b", "c"], multiple: true },
];
const started = (attemptId = "att-1", remainingSeconds: number | null = 600): Reply => ({ status: 200, body: { attemptId, title: "Invented quiz", remainingSeconds, questions: QUESTIONS } });
const scored: Reply = { status: 200, body: { submissionId: "sub-1", score: 50, passed: false, questionCount: 2, answeredCount: 2 } };
const no = (status: number, error: string): Reply => ({ status, body: { error } });
const LOST: Reply = { status: 0, body: null };

function fresh(slug = "invented") {
  const db = sqlite();
  migrate(db);
  const store = new Store(db, randomUUID);
  const time = clock();
  const calls: { path: string; json: unknown }[] = [];
  /** The answers, in turn; a function is run while the request is on its way. */
  const replies: (Reply | (() => Reply))[] = [];
  const api = {
    call: async (_method: string, path: string, json?: unknown): Promise<Reply> => {
      calls.push({ path, json });
      const next = replies.shift();
      if (!next) throw new Error(`no answer for ${path}`);
      return typeof next === "function" ? next() : next;
    },
  };
  const run = (subject?: string) => new QuizRun(api, store, slug, time.now, subject);
  return { db, store, time, calls, replies, run };
}

test("the clock counts from when Start was sent, on a clock that does not jump; a phone that slept catches up", async () => {
  const { time, replies, run, calls } = fresh();
  // A slow line: eight seconds pass before the answer is there.
  replies.push(() => (time.pass(8), started("att-1", 600)));
  const q = run();
  assert.equal(await q.start(), "ready");
  assert.equal(calls[0]!.path, "quizzes/invented/start?multiple=1", "it can show several right answers");
  assert.equal(q.left(), 592);
  time.pass(2);
  assert.equal(q.left(), 590);
  // The phone's clock is corrected by half a minute, forward and back: nothing of it counts.
  time.pass(1, 31);
  assert.equal(q.left(), 589);
  time.pass(1, -3600);
  assert.equal(q.left(), 588);
  // Asleep: the clock that does not jump stands, the wall clock has gone two minutes on.
  time.pass(1, 121);
  assert.equal(q.left(), 467);
  time.pass(1000);
  assert.equal(q.left(), 0);

  const untimed = fresh();
  untimed.replies.push(started("att-1", null));
  const u = untimed.run();
  await u.start();
  untimed.time.pass(100_000);
  assert.equal(u.left(), null);
});

test("her picks are kept under the attempt, never in the outbox, and stand when the app was closed", async () => {
  const { db, store, replies, run } = fresh();
  replies.push(started());
  const q = run();
  await q.start();
  q.choose(QUESTIONS[0]!, 2);
  q.choose(QUESTIONS[0]!, 1);
  for (const i of [2, 0, 1, 1]) q.choose(QUESTIONS[1]!, i);
  assert.deepEqual(q.kept!.picks, { q1: 1, q2: [0, 2] }, "one right answer replaces, several are switched on and off");
  assert.deepEqual([store.quiz("invented")!.attemptId, store.quiz("invented")!.picks], ["att-1", { q1: 1, q2: [0, 2] }]);
  assert.equal(db.all("SELECT * FROM outbox").length, 0);

  // Closed and opened again: the same attempt brings them back.
  replies.push(started());
  const again = run();
  assert.equal(again.running, null, "the questions are asked for again");
  await again.start();
  assert.deepEqual(again.kept!.picks, { q1: 1, q2: [0, 2] });
  again.choose(QUESTIONS[1]!, 0);
  again.choose(QUESTIONS[1]!, 2);
  assert.deepEqual(again.kept!.picks, { q1: 1 }, "no option of several left: no answer");

  // Another attempt (hers was sent on the website): it starts clean.
  replies.push(started("att-2"));
  const next = run();
  await next.start();
  assert.deepEqual([next.kept!.attemptId, next.kept!.picks], ["att-2", {}]);

  // The same attempt, its questions edited meanwhile: only the picks that still fit stay, so the count of blanks is right.
  next.choose(QUESTIONS[0]!, 2);
  next.choose(QUESTIONS[1]!, 1);
  for (const [questions, kept] of [
    [[{ ...QUESTIONS[0]!, options: ["a", "b"] }, QUESTIONS[1]!], { q2: [1] }],
    [[{ ...QUESTIONS[1]!, multiple: undefined }], {}],
  ] as const) {
    replies.push({ status: 200, body: { attemptId: "att-2", title: "Invented quiz", remainingSeconds: null, questions } });
    const edited = run();
    await edited.start();
    assert.deepEqual(edited.kept!.picks, kept);
  }
});

test("sent once: two taps are one request; a lost answer says GML may have it, and only the same request goes again", async () => {
  const { store, replies, run, calls } = fresh();
  replies.push(started(), LOST);
  const q = run();
  await q.start();
  q.choose(QUESTIONS[0]!, 1);
  q.choose(QUESTIONS[1]!, 0);
  const [one, two] = await Promise.all([q.send(), q.send()]);
  assert.equal(one, two);
  assert.deepEqual(one, { unsure: "offline" });
  assert.equal(calls.length, 2);
  const body = { attemptId: "att-1", answers: [{ questionId: "q1", selectedIndex: 1 }, { questionId: "q2", selectedIndexes: [0] }] };
  assert.deepEqual([calls[1]!.path, calls[1]!.json], ["quizzes/invented/submit", body]);

  // Nothing changes any more, and nothing is started over it: a new start could open a new attempt.
  q.choose(QUESTIONS[0]!, 2);
  assert.equal(q.kept!.picks.q1, 1);
  const reopened = run();
  assert.equal(reopened.kept!.sent, true, "also after the app was closed");
  assert.equal(await reopened.start(), "later");
  assert.equal(calls.length, 2);

  // A server that cannot answer may have it too.
  replies.push(no(503, "unavailable"), scored);
  assert.deepEqual(await reopened.send(), { unsure: "later" });
  assert.deepEqual(await reopened.send(), { result: scored.body });
  assert.deepEqual([calls[2]!.json, calls[3]!.json], [body, body]);
  assert.deepEqual([store.quiz("invented"), reopened.kept, reopened.running], [null, null, null], "answered: the picks go");
});

test("an attempt GML has ended takes her picks with it; a quiz that is not hers keeps them until she removes them", async () => {
  for (const error of ["attempt_closed", "time_expired", "attempts_exhausted"]) {
    const { store, replies, run } = fresh();
    replies.push(started(), no(409, error));
    const q = run();
    await q.start();
    q.choose(QUESTIONS[0]!, 1);
    assert.deepEqual(await q.send(), { refused: error });
    assert.deepEqual([store.quiz("invented"), q.kept], [null, null], error);

    // The same, learnt at Start.
    replies.push(started(), no(409, error));
    const again = run();
    await again.start();
    again.choose(QUESTIONS[0]!, 1);
    assert.equal(await run().start(), error);
    assert.equal(store.quiz("invented"), null, `start: ${error}`);
  }

  // The time is up, the grace is not: what she chose can still be sent.
  const late = fresh();
  late.replies.push(started(), no(409, "time_up"), scored);
  const l = late.run();
  await l.start();
  l.choose(QUESTIONS[0]!, 1);
  const back = late.run();
  assert.equal(await back.start(), "time_up");
  assert.deepEqual(await back.send(), { result: scored.body });

  for (const refusal of [no(404, "not_found"), no(403, "forbidden")]) {
    const { store, replies, run } = fresh();
    replies.push(started(), refusal);
    const q = run();
    await q.start();
    q.choose(QUESTIONS[0]!, 1);
    // A 404 is also what a server with the app switched off says: nothing of hers goes by itself.
    assert.deepEqual(await q.send(), { unsure: "gone" });
    assert.equal(store.quiz("invented")!.picks.q1, 1);
    q.discard();
    assert.equal(store.quiz("invented"), null);
  }

  // Refused without a word on the attempt: kept.
  for (const reply of [no(409, "on_website"), no(429, "rate_limited"), { status: 401, body: null, auth: "signin" as const }, { status: 200, body: { hello: 1 } }]) {
    const { store, replies, run } = fresh();
    replies.push(started(), reply);
    const q = run();
    await q.start();
    q.choose(QUESTIONS[0]!, 1);
    assert.ok("unsure" in (await q.send()), JSON.stringify(reply));
    assert.equal(store.quiz("invented")!.picks.q1, 1, JSON.stringify(reply));
  }

  const nothing = fresh();
  for (const [reply, why] of [[no(409, "on_website"), "on_website"], [no(404, "not_found"), "gone"], [LOST, "offline"], [no(503, "unavailable"), "later"], [{ status: 200, body: {} }, "later"]] as const) {
    nothing.replies.push(reply);
    assert.equal(await nothing.run().start(), why);
  }
  assert.equal(nothing.store.quiz("invented"), null, "no attempt, nothing kept");
});

test("an answer that comes late takes no newer attempt's picks with it", async () => {
  const { store, replies, run } = fresh();
  replies.push(started(), scored);
  const old = run();
  await old.start();
  old.choose(QUESTIONS[0]!, 1);
  // Another screen of the same quiz has a new attempt meanwhile.
  replies.unshift(started("att-2"));
  const next = run();
  await next.start();
  next.choose(QUESTIONS[0]!, 2);
  await old.send();
  assert.deepEqual([store.quiz("invented")!.attemptId, store.quiz("invented")!.picks], ["att-2", { q1: 2 }]);
});

test("at 00:00 what she chose goes by itself, only with a network and once; nothing chosen is never sent for her", async () => {
  const { time, replies, run, calls } = fresh();
  replies.push(started("att-1", 60));
  const q = run();
  await q.start();
  time.pass(60);
  assert.equal(q.due(true), false, "a blank is not sent");
  q.choose(QUESTIONS[0]!, 1);
  assert.equal(q.kept!.picks.q1, undefined, "no picking after the time");

  const chosen = fresh();
  chosen.replies.push(started("att-1", 60), LOST);
  const c = chosen.run();
  await c.start();
  c.choose(QUESTIONS[0]!, 1);
  assert.equal(c.due(true), false, "not before");
  chosen.time.pass(61);
  assert.equal(c.due(false), false, "not without a network");
  assert.equal(c.due(true), true);
  const sending = c.send();
  assert.equal(c.due(true), false, "once");
  await sending;
  assert.equal(c.due(true), false, "GML may have it: from here she asks");
  assert.equal(calls.length, 1);
});

test("two screens of one quiz: the newest picks are sent from either, and one whose answers left opens nothing new from the other", async () => {
  const { store, replies, run, calls } = fresh();
  replies.push(started(), started());
  const behind = run();
  await behind.start();
  behind.choose(QUESTIONS[0]!, 1);
  const front = run();
  await front.start();
  front.choose(QUESTIONS[0]!, 2);
  front.choose(QUESTIONS[1]!, 0);
  assert.deepEqual(behind.kept!.picks, { q1: 2, q2: [0] });
  behind.choose(QUESTIONS[1]!, 1);
  assert.deepEqual(store.quiz("invented")!.picks, { q1: 2, q2: [0, 1] }, "a pick on one takes none of the other's away");
  replies.push(LOST);
  await behind.send();
  assert.deepEqual((calls.at(-1)!.json as { answers: unknown }).answers, [{ questionId: "q1", selectedIndex: 2 }, { questionId: "q2", selectedIndexes: [0, 1] }]);
  assert.equal(front.kept!.sent, true, "the other one knows");
  const asked = calls.length;
  assert.equal(await front.start(), "later");
  assert.equal(calls.length, asked, "no new attempt over answers GML may have");
  replies.push(scored);
  await front.send();
  assert.deepEqual([behind.kept, behind.running], [null, null], "and that it is over");
});

test("a phone without room keeps her picks on the screen, and they are what is sent", async () => {
  const { db, replies, run, calls } = fresh();
  replies.push(started(), scored);
  const q = run();
  await q.start();
  q.choose(QUESTIONS[0]!, 1);
  db.exec("CREATE TRIGGER no_room BEFORE INSERT ON meta BEGIN SELECT RAISE(ABORT, 'full'); END");
  q.choose(QUESTIONS[0]!, 2);
  assert.equal(q.kept!.picks.q1, 2);
  await q.send();
  assert.deepEqual((calls.at(-1)!.json as { answers: unknown }).answers, [{ questionId: "q1", selectedIndex: 2 }]);
  assert.equal(q.kept, null);
});

test("a phone clock that was put forward does not end the quiz: GML is asked for the time before anything is sent", async () => {
  const { time, replies, run, calls } = fresh();
  replies.push(started("att-1", 600), started("att-1", 570));
  const q = run();
  await q.start();
  q.choose(QUESTIONS[0]!, 1);
  time.pass(30, 1230); // corrected by twenty minutes
  assert.equal(q.due(true), true);
  assert.equal(await q.timeUp(), null, "nothing was sent");
  assert.deepEqual([q.left(), q.due(true), q.kept!.picks], [570, false, { q1: 1 }]);
  assert.ok(calls.every((c) => c.path.includes("/start")));

  // It had slept until the time was over: what she chose goes.
  replies.push(no(409, "time_up"), scored);
  time.pass(1, 600);
  assert.equal(q.due(true), true);
  assert.ok("result" in (await q.timeUp())!);

  // GML cannot be reached: nothing is sent, and it does not ask again each second.
  const lost = fresh();
  lost.replies.push(started("att-1", 60), LOST);
  const l = lost.run();
  await l.start();
  l.choose(QUESTIONS[0]!, 1);
  lost.time.pass(1, 600);
  assert.equal(l.due(true), true);
  assert.equal(await l.timeUp(), null);
  assert.deepEqual([l.due(true), l.kept!.picks], [false, { q1: 1 }]);

  // Too late: her picks go, and she hears why.
  const late = fresh();
  late.replies.push(started("att-1", 60), no(409, "time_expired"));
  const x = late.run();
  await x.start();
  x.choose(QUESTIONS[0]!, 1);
  late.time.pass(1, 600);
  assert.equal(x.due(true), true);
  assert.deepEqual(await x.timeUp(), { refused: "time_expired" });

  // The time ran out on the clock that cannot be set: no question, it goes.
  const plain = fresh();
  plain.replies.push(started("att-1", 60), scored);
  const s = plain.run();
  await s.start();
  s.choose(QUESTIONS[0]!, 1);
  plain.time.pass(60);
  assert.equal(s.due(true), true);
  assert.ok("result" in (await s.timeUp())!);
});

test("another attempt than the one she chose answers in: she is told that they are gone", async () => {
  const { replies, run } = fresh();
  replies.push(started("att-1"), started("att-1"), started("att-2"), started("att-3"));
  const q = run();
  await q.start();
  q.choose(QUESTIONS[0]!, 1);
  await q.start();
  assert.equal(q.lost, false, "the same attempt");
  await q.start();
  assert.equal(q.lost, true);
  await q.start();
  assert.equal(q.lost, false, "she had chosen nothing in that one");
});

test("signing out asks while her answers have not reached GML, and no longer once their time is over", async () => {
  const { store, replies, run } = fresh();
  assert.equal(store.unsent(), 0);
  replies.push(started("att-1", null));
  const q = run();
  await q.start();
  assert.equal(store.unsent(), 0, "nothing chosen yet");
  q.choose(QUESTIONS[0]!, 1);
  assert.equal(store.unsent(), 1);
  assert.deepEqual(store.quizzesWaiting().map((x) => [x.slug, x.title, x.subject]), [["invented", "Invented quiz", undefined]]);

  // An RTT quiz is listed with its subject, so that the list opens it where its rules are.
  const rtt = fresh();
  rtt.replies.push(started("att-1", null));
  const r = rtt.run("sub-1");
  await r.start();
  r.choose(QUESTIONS[0]!, 1);
  assert.equal(rtt.store.quizzesWaiting()[0]!.subject, "sub-1");

  // A timed attempt long over can take nothing any more: it does not hold her back for good.
  const old = fresh();
  old.time.at.wall = Date.now() - 3_600_000;
  old.replies.push(started("att-1", 60));
  const o = old.run();
  await o.start();
  o.choose(QUESTIONS[0]!, 1);
  assert.equal(old.store.unsent(), 0);
});

test("the quiz screen is locked like the rest, and the lists say what is done on the website", () => {
  const app = resolve(__dirname, "../../apps/mobile/src");
  const read = (f: string) => readFileSync(join(app, f), "utf8");
  const quiz = read("app/quiz/[slug].tsx");
  assert.match(quiz, /app\.lock \? \(?\s*<Unsent /);
  assert.match(quiz, /if \(!app\.lock && navigation\.isFocused\(\) && run\.due\(online\)\) void post\(\(\) => run\.timeUp\(\)\)/, "nothing goes by itself from a locked screen, or from one behind another");
  assert.match(read("app/_layout.tsx"), /name="quiz\/\[slug\]"/);
  assert.match(read("app/record.tsx"), /app\.lock/);
});

// ── the real routes ─────────────────────────────────────────────────────────

const skip = needsDatabase();
const MARKER = "ZQXWHY";
let p: AppProvider;
let w: RttWorld;
let m: Awaited<ReturnType<typeof melWorld>>;
let second: Awaited<ReturnType<typeof connect>>;
let subject: string;
let admin: string;
let dir: string;
const opened: ReturnType<typeof sqlite>[] = [];

before(async () => {
  if (skip) return;
  p = await appProvider();
  w = await rttWorld("qph");
  second = await connect();
  m = await melWorld(second, "qph");
  subject = await w.subject();
  admin = await m.f.user("programme_admin", "quizadmin");
  dir = mkdtempSync(join(tmpdir(), "gml-qph-"));
  // The routes are compiled on first use; the app's ten seconds are not for that.
  await phone.post({});
  await phone.bootstrap(null);
  await phone.rtt(null);
  await phone.rttSubject(null, randomUUID());
  for (const route of Object.values(ROUTES)) await route();
});
after(async () => {
  if (skip) return;
  // Windows keeps an open database from being deleted.
  for (const db of opened) {
    try {
      db.close();
    } catch {
      // closed by the app already
    }
  }
  rmSync(dir, { recursive: true, force: true });
  await second.query("DELETE FROM notifications WHERE subject LIKE $1", [`%${m.t}%`]);
  await m.finish();
  await second.end();
  await w.cleanup();
  await p.close();
  await closeAppDb();
});

const ROUTES = {
  start: () => import("../../apps/web/src/app/api/app/v1/quizzes/[slug]/start/route.ts"),
  submit: () => import("../../apps/web/src/app/api/app/v1/quizzes/[slug]/submit/route.ts"),
  result: () => import("../../apps/web/src/app/api/app/v1/quizzes/[slug]/result/[submissionId]/route.ts"),
};
type Handler = (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;

/** The routes this file's phone asks, behind one network. */
async function route(method: string, at: string, token: string | null, json: unknown): Promise<{ status: number; raw: string }> {
  const [path, query] = at.split("?") as [string, string?];
  if (path === "session" && method === "POST") return phone.post(json);
  if (path === "session") return phone.signOut(token);
  if (path === "devices") return phone.deviceGone(token, json);
  if (path === "bootstrap") return phone.bootstrap(token);
  if (path === "rtt") return phone.rtt(token);
  if (path.startsWith("rtt/subjects/")) return phone.rttSubject(token, path.split("/")[2]!);
  const [, slug, kind, submissionId] = path.split("/") as [string, string, keyof typeof ROUTES, string?];
  resetRequest({ "x-real-ip": "198.19.7.7" });
  request.cookies = {};
  const headers = new Headers(token ? { authorization: `Bearer ${token}` } : {});
  if (json !== undefined) headers.set("content-type", "application/json");
  const req = new Request(`http://app.test/api/app/v1/${path}${query ? `?${query}` : ""}`, { method, headers, body: json === undefined ? undefined : JSON.stringify(json) });
  const handler = ((await ROUTES[kind]()) as unknown as Record<string, Handler>)[method]!;
  const res = await handler(req, { params: Promise.resolve(submissionId ? { slug, submissionId } : { slug }) });
  return { status: res.status, raw: await res.text() };
}

/** One phone: the app's own accounts and client, its databases in real files. */
function onAPhone() {
  const device = fakePhone();
  const line = { loseNext: "" as string, sent: [] as string[] };
  const open = (id: string) => (opened.push(sqlite(join(dir, `${id}.db`))), opened.at(-1)!);
  const local = { ...device.local, open, exists: (id: string) => existsSync(join(dir, `${id}.db`)), destroy: (id: string) => rmSync(join(dir, `${id}.db`), { force: true }) };
  const net: Net = async (url, init) => {
    const at = url.slice("http://app.test/api/app/v1/".length);
    const token = init.headers.authorization?.slice("Bearer ".length) ?? null;
    line.sent.push(`${init.method} ${at.split("?")[0]}`);
    const r = await route(init.method, at, token, init.body === undefined ? undefined : JSON.parse(init.body as string));
    // The server has done it; the answer does not arrive.
    if (line.loseNext && at.includes(line.loseNext)) {
      line.loseNext = "";
      throw new Error("the line dropped");
    }
    return { status: r.status, text: async () => r.raw };
  };
  const time = () => ({ wall: Date.now(), mono: performance.now(), run: "test" });
  const accounts = new Accounts({ base: "http://app.test", net, secrets: device.store, local, moment: time, newId: randomUUID });
  const signIn = async (userId: string) => {
    const login = await p.account(userId);
    assert.deepEqual(await accounts.signIn(login.email, login.password), { ok: true });
    const account = accounts.current()!;
    return { ...account, quiz: (slug: string) => new QuizRun(account.api, account.store, slug, time) };
  };
  /** Every byte this phone holds of one person's database. */
  const held = (userId: string) =>
    readdirSync(dir)
      .filter((f) => f.startsWith(userId))
      .map((f) => readFileSync(join(dir, f), "latin1"))
      .join("");
  return { accounts, signIn, held, line };
}

const KEY = [1, [0, 2]] as const;
type Made = { id: string; slug: string; questionIds: string[] };
/** Two questions, the second with two right answers. */
async function questions(quizId: string): Promise<string[]> {
  const ids: string[] = [];
  for (const [i, right] of KEY.entries()) {
    const several = Array.isArray(right);
    const { rows } = await w.c.query("INSERT INTO quiz_questions (quiz_id, sequence, prompt, options, correct_index, correct_indexes, explanation) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id", [
      quizId,
      i + 1,
      `Invented question ${i + 1}`,
      JSON.stringify(["First", "Second", "Third"]),
      several ? right[0] : right,
      several ? right : null,
      `${MARKER} invented explanation ${i + 1}`,
    ]);
    ids.push(rows[0].id as string);
  }
  return ids;
}
async function rttQuiz(o: { maxAttempts?: number; timeLimitSeconds?: number; subjectId?: string } = {}): Promise<Made> {
  const made = await w.quiz(o.subjectId ?? subject, { maxAttempts: o.maxAttempts ?? null });
  await w.c.query("UPDATE quizzes SET time_limit_seconds = $2 WHERE id = $1", [made.id, o.timeLimitSeconds ?? null]);
  return { ...made, questionIds: await questions(made.id) };
}
let n = 0;
async function assessment(o: { values?: Record<string, unknown>; practice?: boolean } = {}): Promise<Made & { title: string }> {
  const slug = `${m.t}-${++n}`;
  const title = `Assessment ${slug}`;
  const id = await m.f.row("quizzes", { slug, title, programme_id: ASCEND, active: false, ...o.values });
  const questionIds = await questions(id);
  const { approveQuiz } = await import("../../apps/web/src/lib/quizzes/versions.ts");
  assert.equal((await approveQuiz(appDb(), { id: admin, role: "programme_admin" }, id, null, o.practice)).kind, "approved");
  await w.c.query("UPDATE quizzes SET active = true WHERE id = $1", [id]);
  return { id, slug, title, questionIds };
}
const stored = async (quizId: string) =>
  (await w.c.query("SELECT (SELECT count(*)::int FROM quiz_attempts WHERE quiz_id = $1) AS attempts, (SELECT count(*)::int FROM quiz_submissions WHERE quiz_id = $1) AS results", [quizId])).rows[0] as { attempts: number; results: number };

/** Picks the right options of both. */
function answerRight(run: QuizRun) {
  const [one, two] = run.running!.questions as [Question, Question];
  run.choose(one, 1);
  run.choose(two, 0);
  run.choose(two, 2);
}

test("bootstrap lists her assessments as the website's list does, only hers, with how long and how often", { skip }, async () => {
  const { myAssessments } = await import("../../apps/web/src/lib/quizzes/programme.ts");
  const timed = await assessment({ values: { time_limit_seconds: 600, max_attempts: 2 } });
  const practice = await assessment({ practice: true });
  await w.c.query("UPDATE quizzes SET practice = true WHERE id = $1", [practice.id]);
  const mine = [timed.slug, practice.slug];

  const active = await m.person("quizactive");
  const done = await m.person("quizdone");
  const gone = await m.person("quizgone");
  await w.c.query("INSERT INTO quiz_submissions (quiz_id, user_id, score, passed) VALUES ($1, $2, 90, true)", [timed.id, done.user]);
  await w.c.query("UPDATE programme_enrolments SET status = 'completed', ended_on = current_date WHERE id = $1", [done.enrolment]);
  await w.c.query("UPDATE programme_enrolments SET status = 'withdrawn', ended_on = current_date WHERE id = $1", [gone.enrolment]);
  await w.c.query("INSERT INTO quiz_submissions (quiz_id, user_id, score, passed) VALUES ($1, $2, 90, true)", [timed.id, gone.user]);

  for (const who of [active, done, gone]) {
    const b = await phone.bootstrap((await p.signedIn(who.user)).accessToken);
    assert.equal(b.status, 200);
    assert.deepEqual(b.body.assessments, await myAssessments(appDb(), who.user));
    assert.ok(!b.raw.includes(MARKER) && !b.raw.includes("correctIndex"), "no key and no explanation");
    const listed = b.body.assessments.filter((a) => mine.includes(a.slug)).map((a) => [a.slug, a.practice, a.canTake, a.attempts, a.passed, a.timeLimitSeconds, a.maxAttempts]);
    assert.deepEqual(
      listed,
      who === active ? [[timed.slug, false, true, 0, false, 600, 2], [practice.slug, true, true, 0, false, null, null]] : who === done ? [[timed.slug, false, false, 1, true, 600, 2]] : [],
      who.name,
    );
  }
  await w.c.query("UPDATE quizzes SET active = false WHERE id = ANY($1::uuid[])", [[timed.id, practice.id]]);
});

test("bootstrap.record carries the RTT part of My record with the website's figures, the assessments apart", { skip }, async () => {
  const { myRecord } = await import("../../apps/web/src/lib/learning/record.ts");
  const own = await w.subject({ name: `Counted ${w.T}` });
  const module = await w.module(own, 1);
  const lesson = await w.lesson(module, 1);
  await w.lesson(module, 2);
  await w.reading(own, 1);
  const session = await w.session(own, { sequence: 1 });
  const quiz = await rttQuiz({ subjectId: own });
  const programme = await assessment();

  // A teacher who is also in ASCEND.
  const both = await m.person("quizboth", { role: "teacher" });
  const school = (await w.c.query("SELECT school_id FROM teachers WHERE id = $1", [w.teacherId])).rows[0].school_id as string;
  const teacher = await m.f.row("teachers", { user_id: both.user, school_id: school, full_name: both.name });
  await w.c.query("INSERT INTO rtt_progress (user_id, rtt_lesson_id) VALUES ($1, $2)", [both.user, lesson]);
  await w.c.query("INSERT INTO rtt_attendance (rtt_session_id, teacher_id, status) VALUES ($1, $2, 'present')", [session, teacher]);
  await w.submission(quiz.id, both.user, 80, true);
  await w.submission(programme.id, both.user, 40, false);
  m.f.defer("DELETE FROM rtt_attendance WHERE teacher_id = $1", [teacher]);
  m.f.defer("DELETE FROM rtt_progress WHERE user_id = $1", [both.user]);
  m.f.defer("DELETE FROM teacher_postings WHERE teacher_id = $1", [teacher]);

  const b = (await phone.bootstrap((await p.signedIn(both.user)).accessToken)).body;
  const rec = await myRecord(appDb(), { id: both.user, role: "teacher" });
  assert.deepEqual(b.record.learning, {
    lessonsDone: rec.learning!.roll.lessonsDone,
    lessonsTotal: rec.learning!.roll.lessonsTotal,
    subjects: rec.learning!.subjects.map(({ subjectId, subjectName, termName, phaseLabel, ...counts }) => ({ id: subjectId, name: subjectName, term: termName, phase: phaseLabel, ...counts })),
  });
  const row = b.record.learning!.subjects.find((s) => s.id === own)!;
  assert.deepEqual(
    [row.lessonsDone, row.lessonsTotal, row.readingsDone, row.readingsTotal, row.quizzesPassed, row.quizzesTotal, row.sessionsPresent, row.sessionsMarked],
    [1, 2, 0, 1, 1, 1, 1, 1],
  );
  const taken = (list: typeof rec.quizzes) => list.map((q) => ({ title: q.title, passed: q.passed, attempts: q.attempts, lastAt: q.lastAt.toISOString() }));
  assert.deepEqual([b.record.quizzes, b.record.assessments], [taken(rec.quizzes), taken(rec.assessments)]);
  assert.deepEqual([b.record.quizzes!.map((q) => q.title).length, b.record.assessments!.map((q) => q.title)], [1, [programme.title]]);
  // Never among the workbook, and no answers.
  assert.doesNotMatch(JSON.stringify([b.record.workbook, b.enrolments]), /Assessment |quiz/i);
  assert.doesNotMatch(JSON.stringify(b.record), /selectedIndex|correctIndex|answers/);
  assert.ok(b.assessments.some((a) => a.slug === programme.slug), "and her assessments are listed beside her RTT record");

  // Nothing of RTT and no quiz: the record is as it was.
  const nobody = await m.person("quiznobody");
  const none = (await phone.bootstrap((await p.signedIn(nobody.user)).accessToken)).body;
  assert.deepEqual(Object.keys(none.record).sort(), ["assignments", "programmes", "workbook"]);
  await w.c.query("UPDATE quizzes SET active = false WHERE id = $1", [programme.id]);
});

test("an RTT subject says each quiz's time limit", { skip }, async () => {
  const own = await w.subject();
  const timed = await rttQuiz({ subjectId: own, timeLimitSeconds: 300, maxAttempts: 3 });
  const open = await rttQuiz({ subjectId: own });
  const { user } = await w.addTeacher("rules");
  const r = await phone.rttSubject((await p.signedIn(user.id)).accessToken, own);
  const listed = (r.body as { assessments: { slug: string; timeLimitSeconds: number | null; maxAttempts: number | null }[] }).assessments;
  assert.deepEqual(
    [timed, open].map((q) => listed.filter((a) => a.slug === q.slug).map((a) => [a.timeLimitSeconds, a.maxAttempts])[0]),
    [[300, 3], [null, null]],
  );
});

test("on the real routes: picks stay on the phone, a lost answer is one result, and no key is ever written down", { skip }, async () => {
  const { user } = await w.addTeacher("takes");
  const q = await rttQuiz({ timeLimitSeconds: 600 });
  const device = onAPhone();
  const me = await device.signIn(user.id);

  const run = me.quiz(q.slug);
  assert.equal(await run.start(), "ready");
  assert.ok(run.left()! <= 600 && run.left()! > 560);
  assert.deepEqual(run.running!.questions.map((x) => [x.id, x.multiple ?? false]), [[q.questionIds[0], false], [q.questionIds[1], true]]);
  answerRight(run);
  assert.ok(device.held(user.id).includes(q.questionIds[1]!), "her picks are in her database");
  assert.equal(me.store.unsent(), 1);

  device.line.loseNext = "/submit";
  assert.deepEqual(await run.send(), { unsure: "offline" });
  assert.deepEqual(await stored(q.id), { attempts: 1, results: 1 });
  // The app is killed and opened again: it asks for the same result, and starts nothing.
  const again = me.quiz(q.slug);
  assert.equal(again.kept!.sent, true);
  const sent = await again.send();
  assert.ok("result" in sent);
  assert.deepEqual([sent.result.score, sent.result.passed, sent.result.answeredCount], [100, true, 2]);
  assert.deepEqual(await stored(q.id), { attempts: 1, results: 1 });
  assert.equal(me.store.unsent(), 0);

  // The result, with the key now that she has passed, is for the screen only.
  const seen = await online<QuizResultResponse>(me.api, `quizzes/${q.slug}/result/${sent.result.submissionId}?multiple=1`, "score");
  assert.ok("body" in seen);
  const result = quizResultResponse.parse(seen.body);
  assert.deepEqual([result.keyShown, result.questions[1]!.selectedIndexes, result.questions[1]!.correct], [true, [0, 2], true]);
  assert.doesNotMatch(device.held(user.id), new RegExp(`${MARKER}|correctIndex`));
});

test("sent on the website meanwhile, or too late: the phone takes GML's word, and her picks go", { skip }, async () => {
  const { user } = await w.addTeacher("else");
  const q = await rttQuiz({ timeLimitSeconds: 60 });
  const device = onAPhone();
  const me = await device.signIn(user.id);
  const run = me.quiz(q.slug);
  await run.start();
  answerRight(run);
  // Sent from somewhere else with nothing chosen.
  const { submitAttempt } = await import("../../apps/web/src/lib/quizzes/submit.ts");
  const { quizzes } = await import("@gml/db/schema");
  const { eq } = await import("drizzle-orm");
  const [row] = await appDb().select().from(quizzes).where(eq(quizzes.id, q.id));
  assert.equal((await submitAttempt(appDb(), { id: user.id, role: "teacher" }, row, run.kept!.attemptId, [])).kind, "submitted");
  const sent = await run.send();
  assert.ok("result" in sent);
  assert.deepEqual([sent.result.score, sent.result.answeredCount, me.store.quiz(q.slug)], [0, 0, null]);

  const late = me.quiz(q.slug);
  await late.start();
  answerRight(late);
  await w.c.query("UPDATE quiz_attempts SET started_at = now() - interval '200 seconds' WHERE id = $1", [late.kept!.attemptId]);
  assert.deepEqual(await late.send(), { refused: "time_expired" });
  assert.equal(me.store.quiz(q.slug), null);
  assert.equal((await stored(q.id)).results, 1);
});

test("another person on the phone sees none of her picks; a switched-off login's answers wait for her", { skip }, async () => {
  const { user: asha } = await w.addTeacher("switcha");
  const { user: other } = await w.addTeacher("switchb");
  const q = await rttQuiz();
  const device = onAPhone();
  const first = await device.signIn(asha.id);
  const run = first.quiz(q.slug);
  await run.start();
  answerRight(run);
  const attemptId = run.kept!.attemptId;
  await device.accounts.signOut(false);

  const her = await device.signIn(other.id);
  assert.equal(her.store.quiz(q.slug), null);
  const theirs = her.quiz(q.slug);
  await theirs.start();
  assert.notEqual(theirs.kept!.attemptId, attemptId);
  assert.deepEqual(theirs.kept!.picks, {});

  const back = await device.signIn(asha.id);
  const mine = back.quiz(q.slug);
  assert.deepEqual([mine.kept!.attemptId, Object.keys(mine.kept!.picks).length], [attemptId, 2]);
  await w.c.query("UPDATE users SET active = false WHERE id = $1", [asha.id]);
  assert.deepEqual(await mine.send(), { unsure: "locked" });
  assert.equal(back.store.quiz(q.slug)!.sent, true);
  assert.equal((await stored(q.id)).results, 0);
  await w.c.query("UPDATE users SET active = true WHERE id = $1", [asha.id]);
  const sent = await mine.send();
  assert.ok("result" in sent && sent.result.score === 100);
});

test("a subject taken away during an attempt: GML takes nothing, and her picks stay until she removes them", { skip }, async () => {
  const own = await w.subject();
  const q = await rttQuiz({ subjectId: own });
  const { user } = await w.addTeacher("taken");
  const device = onAPhone();
  const me = await device.signIn(user.id);
  const run = me.quiz(q.slug);
  await run.start();
  answerRight(run);
  await w.c.query("UPDATE rtt_subjects SET active = false WHERE id = $1", [own]);
  assert.deepEqual(await run.send(), { unsure: "gone" });
  assert.equal((await stored(q.id)).results, 0);
  assert.equal(Object.keys(me.store.quiz(q.slug)!.picks).length, 2);
  run.discard();
  assert.equal(me.store.quiz(q.slug), null);
});

test("an ASCEND participant takes a programme quiz on the phone; the list that is kept moves on", { skip }, async () => {
  const q = await assessment({ values: { max_attempts: 1 } });
  const who = await m.person("quizmember");
  const device = onAPhone();
  const me = await device.signIn(who.user);
  assert.equal(await me.ascend.refresh(), "done");
  const listed = () => me.ascend.me()!.assessments!.find((a) => a.slug === q.slug)!;
  assert.deepEqual([listed().canTake, listed().maxAttempts], [true, 1]);
  const run = me.quiz(q.slug);
  assert.equal(await run.start(), "ready");
  answerRight(run);
  const sent = await run.send();
  assert.ok("result" in sent && sent.result.passed);
  await me.ascend.refresh();
  assert.deepEqual([listed().canTake, listed().attempts, listed().passed], [false, 1, true]);
  assert.equal(await me.quiz(q.slug).start(), "attempts_exhausted");
  await w.c.query("UPDATE quizzes SET active = false WHERE id = $1", [q.id]);
});
