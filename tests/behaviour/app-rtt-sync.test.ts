// RTT ticks and the place in a lesson video from the phone (WP 7.3; F8 row 1,
// F14 scenario 9), over the real sync route and the real database: once each
// whatever the network does, the last one the server accepts wins, and only on
// a subject she is shown. All text is invented.

import { appProvider, closeAppDb, phone as api, type AppProvider } from "./_app-api.ts";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { drizzle } from "drizzle-orm/node-postgres";
import { connect, needsDatabase } from "./_harness.js";
import { rttWorld, type RttUser, type RttWorld } from "./_rtt-world.js";

const skip = needsDatabase();
let p: AppProvider;
let w: RttWorld;

before(async () => {
  if (skip) return;
  p = await appProvider();
  w = await rttWorld("rttsync");
});
after(async () => {
  if (skip) return;
  await w.cleanup();
  await p.close();
  await closeAppDb();
});

type Sent = { id: string } & Record<string, unknown>;
const tick = (itemId: string, done = true, item: "lesson" | "reading" = "lesson"): Sent => ({ id: randomUUID(), kind: "rttTick", item, itemId, done });
const place = (lessonId: string, seconds: number): Sent => ({ id: randomUUID(), kind: "rttPlace", lessonId, seconds });

/** Signed in on a phone that has asked once. `send` answers what each change got. */
async function onPhone(who: RttUser, token?: string) {
  const access = token ?? (await p.signedIn(who.id)).accessToken;
  const deviceId = randomUUID();
  let cursor: string | null = null;
  const send = async (changes: Sent[]) => {
    await w.c.query("DELETE FROM rate_limits WHERE key = $1", [`app-sync:${who.id}`]);
    const r = await api.sync(access, { deviceId, sentAt: new Date().toISOString(), cursor, changes });
    assert.equal(r.status, 200, r.error);
    cursor = r.body.cursor;
    return r.body.results.map((y) => `${y.result}${y.error ? ` ${y.error}` : ""}`);
  };
  await send([]);
  return { token: access, send };
}

const ticked = async (userId: string, itemId: string) =>
  (await w.c.query("SELECT 1 FROM rtt_progress WHERE user_id = $1 AND (rtt_lesson_id = $2 OR rtt_reading_id = $2)", [userId, itemId])).rowCount;
const secondsOf = async (userId: string, lessonId: string) =>
  (await w.c.query("SELECT seconds FROM learning_resume WHERE user_id = $1 AND rtt_lesson_id = $2", [userId, lessonId])).rows[0]?.seconds as number | undefined;
/** A subject with one module of two lessons and one reading. */
async function content(opts: Parameters<RttWorld["subject"]>[0] = {}) {
  const subject = await w.subject(opts);
  const module = await w.module(subject, 1);
  return { subject, a: await w.lesson(module, 1), b: await w.lesson(module, 2), reading: await w.reading(subject, 1) };
}

test("a tick from the phone is the website's tick; sent again it gets the first answer and does nothing", { skip }, async () => {
  const s = await content();
  const f = await onPhone(w.teacher);
  const [on, read] = [tick(s.a), tick(s.reading, true, "reading")];
  assert.deepEqual(await f.send([on, read]), ["accepted", "accepted"]);
  assert.deepEqual([await ticked(w.teacher.id, s.a), await ticked(w.teacher.id, s.reading)], [1, 1]);
  const { rows } = await w.c.query("SELECT kind, enrolment_id, record_id, result FROM sync_mutations WHERE id = $1", [on.id]);
  assert.deepEqual(rows[0], { kind: "rttTick", enrolment_id: null, record_id: s.a, result: "accepted" });

  // Unticked on the website meanwhile: the old message, its answer lost, does not tick it again.
  await w.c.query("DELETE FROM rtt_progress WHERE user_id = $1 AND rtt_lesson_id = $2", [w.teacher.id, s.a]);
  assert.deepEqual(await f.send([on, read]), ["accepted", "accepted"]);
  assert.equal(await ticked(w.teacher.id, s.a), 0);
  assert.deepEqual(await f.send([{ ...on, done: false }]), ["refused id_used"]);
});

test("two phones tick and untick: the last one the server accepts wins", { skip }, async () => {
  const s = await content();
  const [one, two] = [await onPhone(w.teacher), await onPhone(w.teacher)];
  const first = tick(s.a);
  assert.deepEqual(await one.send([first]), ["accepted"]);
  const off = tick(s.a, false);
  assert.deepEqual(await two.send([off]), ["accepted"]);
  assert.equal(await ticked(w.teacher.id, s.a), 0);
  // Late repeats of either change nothing.
  assert.deepEqual(await one.send([first]), ["accepted"]);
  assert.equal(await ticked(w.teacher.id, s.a), 0);
  assert.deepEqual(await one.send([tick(s.a)]), ["accepted"]);
  assert.deepEqual(await two.send([off]), ["accepted"]);
  assert.equal(await ticked(w.teacher.id, s.a), 1);
});

test("an untick waits for a tick on the website that is still on its way, and wins over it", { skip }, async () => {
  const s = await content();
  const f = await onPhone(w.teacher);
  const { setTick } = await import("../../apps/web/src/lib/rtt/tick.ts");
  const other = await connect();
  try {
    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const inFlight = new Promise<void>((r) => (started = r));
    const website = drizzle(other).transaction(async (tx) => {
      assert.equal(await setTick(tx as never, w.teacher.id, "lesson", s.a, true), true);
      started();
      await gate;
    });
    await inFlight;
    let answered = false;
    const untick = f.send([tick(s.a, false)]).then((r) => ((answered = true), r));
    await delay(500);
    assert.equal(answered, false, "it waits");
    release();
    await website;
    assert.deepEqual(await untick, ["accepted"]);
    assert.equal(await ticked(w.teacher.id, s.a), 0);
  } finally {
    await other.end();
  }
});

test("only on a subject she is shown: another place, a retired one, an unknown id and a wrong kind are one refusal", { skip }, async () => {
  const [near, far, retired] = [await content(), await content({ zoneId: w.zoneYId }), await content({ active: false })];
  const f = await onPhone(w.teacher);
  assert.deepEqual(
    await f.send([tick(far.a), tick(retired.a), tick(retired.reading, true, "reading"), tick(randomUUID()), tick(near.a, true, "reading"), tick(near.reading)]),
    Array(6).fill("refused not_found"),
  );
  assert.deepEqual(await f.send([place(far.a, 5), place(retired.a, 5), place(randomUUID(), 5), place(near.reading, 5)]), Array(4).fill("refused not_found"));
  assert.equal((await w.c.query("SELECT 1 FROM rtt_progress WHERE user_id = $1 AND (rtt_lesson_id = ANY($2) OR rtt_reading_id = ANY($3))", [w.teacher.id, [far.a, retired.a, near.a], [retired.reading]])).rowCount, 0);
  assert.equal((await w.c.query("SELECT 1 FROM learning_resume WHERE rtt_lesson_id = ANY($1)", [[far.a, retired.a]])).rowCount, 0);
  // As on the website: an administrator sees a retired subject; a login without RTT sees none.
  assert.deepEqual(await (await onPhone(w.admin)).send([tick(retired.a)]), ["accepted"]);
  const member = await w.user("Member", "member");
  assert.deepEqual(await (await onPhone(member)).send([tick(near.a), place(near.a, 3)]), ["refused not_found", "refused not_found"]);
  assert.deepEqual([await ticked(member.id, near.a), await secondsOf(member.id, near.a)], [0, undefined]);
});

test("a subject taken away while she was without a network: her tick is refused and says so", { skip }, async () => {
  const s = await content();
  const f = await onPhone(w.teacher);
  const waiting = [tick(s.a), place(s.a, 40)];
  await w.c.query("UPDATE rtt_subjects SET active = false WHERE id = $1", [s.subject]);
  assert.deepEqual(await f.send(waiting), ["refused not_found", "refused not_found"]);
  assert.equal(await ticked(w.teacher.id, s.a), 0);
});

test("the place in a video: the furthest wins, whatever arrives last", { skip }, async () => {
  const s = await content();
  const [one, two] = [await onPhone(w.teacher), await onPhone(w.teacher)];
  const early = place(s.a, 30);
  assert.deepEqual(await one.send([early]), ["accepted"]);
  assert.equal(await secondsOf(w.teacher.id, s.a), 30);
  assert.deepEqual(await two.send([place(s.a, 90), place(s.a, 10)]), ["accepted", "accepted"]);
  assert.deepEqual(await one.send([early]), ["accepted"]);
  assert.equal(await secondsOf(w.teacher.id, s.a), 90);
  assert.deepEqual(await one.send([place(s.a, -1), place(s.a, 10_000_000), place(s.a, 1.5)]), Array(3).fill("refused invalid_answers"));
  assert.equal(await secondsOf(w.teacher.id, s.a), 90);
});

test("another person on the phone, and a login switched off: nothing is done for anybody", { skip }, async () => {
  const s = await content();
  const hers = tick(s.a);
  assert.deepEqual(await (await onPhone(w.teacher)).send([hers]), ["accepted"]);
  const next = await w.addTeacher("Next");
  const g = await onPhone(next.user);
  assert.deepEqual(await g.send([hers]), ["refused not_found"]);
  assert.equal(await ticked(next.user.id, s.a), 0);

  await w.c.query("UPDATE users SET active = false WHERE id = $1", [next.user.id]);
  const r = await api.sync(g.token, { deviceId: randomUUID(), sentAt: new Date().toISOString(), cursor: null, changes: [tick(s.b)] });
  assert.ok([401, 403].includes(r.status), String(r.status));
  assert.equal(await ticked(next.user.id, s.b), 0);
});
