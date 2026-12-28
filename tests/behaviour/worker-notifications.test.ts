// The worker's reminders and phone notifications (spec 174; plan F12), against
// the real database. All text and every person is invented.

import "./_ui.js";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { connect, needsDatabase, withClient } from "./_harness.js";
import { closeAppDb } from "./_server-actions.js";
import { ASCEND, definition, workbookWorld, type Person, type Workbook, type DonePolicy } from "./_workbook-world.js";
import { waitFor, withWorkerWorld } from "./_worker.js";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const reminders = () => import("../../apps/worker/src/reminders.ts");
const push = () => import("../../apps/worker/src/push.ts");

/** A word that stands in every title, name, reason and answer here: it may reach the inbox row, never the phone or a log. */
const MARK = "Zyxmarker";

const IST = 330 * 60_000;
const DAY = 86_400_000;
// The scans read the whole database, and other files' data is there when the suite
// runs. So "today" here is more than a year ahead: nothing of theirs is due, opening,
// meeting or unread then.
const AHEAD = 400;
/** A wall-clock time in India, `days` from the real today. */
function wall(days: number, hours: number, minutes = 0): Date {
  const d = new Date(Date.now() + IST);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + days, hours, minutes) - IST);
}
const dayOf = (at: Date) => new Date(at.getTime() + IST).toISOString().slice(0, 10);
/** The same, `days` from the pretended today. */
const ist = (days: number, hours: number, minutes = 0) => wall(AHEAD + days, hours, minutes);
const istDay = (days: number) => dayOf(ist(days, 12));
const NOON = () => ist(0, 12);

type World = Awaited<ReturnType<typeof workbookWorld>>;

function inWorld(label: string, body: (x: World, c: Client) => Promise<void>) {
  return withClient(async (c) => {
    const x = await workbookWorld(c, label);
    x.f.defer(`DELETE FROM rtt_sessions WHERE title LIKE $1`, [`%${x.t}%`]);
    try {
      await body(x, c);
    } finally {
      // Before finish(): it deletes the people first and with the triggers off, so nothing cascades.
      const theirs = `(SELECT id FROM users WHERE email LIKE $1)`;
      for (const sql of [
        `DELETE FROM jobs WHERE queue = 'push' AND payload->>'notificationId' IN (SELECT id::text FROM notifications WHERE user_id IN ${theirs})`,
        `DELETE FROM notifications WHERE user_id IN ${theirs}`,
        `DELETE FROM app_devices WHERE user_id IN ${theirs}`,
        `DELETE FROM user_prefs WHERE user_id IN ${theirs}`,
      ]) await c.query(sql, [`%${x.t}%`]);
      await x.finish();
    }
  });
}

/**
 * An activity of this policy, released to the world's cohort. Open since ten real
 * days ago unless `opensAt` says otherwise: the database takes work on an activity
 * only once its own clock is past the opening.
 */
async function released(x: World, policy: DonePolicy, opts: Parameters<World["release"]>[3] = {}, title = `${MARK} activity`): Promise<Workbook> {
  const activity = await x.activity(policy);
  const version = await x.version(activity, { definition: definition([], title) });
  return { activity, version, cohort: x.cohort, policy, ...(await x.release(activity, version, policy, { opensAt: wall(-10, 9).toISOString(), ...opts })) };
}

async function session(x: World, at: Date, values: Record<string, unknown> = {}): Promise<string> {
  return x.insert("rtt_sessions", { programme_id: ASCEND, cohort_id: x.cohort, sequence: Math.floor(Math.random() * 1e6), title: `${MARK} session ${x.t}`, scheduled_at: at.toISOString(), ...values });
}

type Row = { id: string; user_id: string; kind: string; entity_type: string; entity_id: string; subject: string; body: string | null };
const rowsOf = async (c: Client, ...people: Person[]) =>
  (await c.query(`SELECT id, user_id, kind, entity_type, entity_id, subject, body FROM notifications WHERE user_id = ANY($1) ORDER BY entity_type, entity_id, user_id`, [people.map((p) => p.user)])).rows as Row[];
const what = (rows: Row[]) => rows.map((r) => `${r.kind} ${r.entity_type} ${r.entity_id}`).sort();

async function device(c: Client, p: Person, token: string | null = `token-${randomUUID()}`, revoked = false): Promise<{ id: string; token: string | null }> {
  const id = randomUUID();
  await c.query(`INSERT INTO app_devices (user_id, device_id, platform, app_version, push_token, revoked_at) VALUES ($1, $2, 'android', '1.0.0', $3, $4)`, [p.user, id, token, revoked ? new Date() : null]);
  return { id, token };
}

/** An inbox row as a producer writes it: feedback on a task unless `values` say otherwise. */
async function row(x: World, p: Person, at: Date, values: Record<string, unknown> = {}): Promise<string> {
  return x.insert("notifications", { user_id: p.user, kind: "approval", entity_type: "assignment_submission", entity_id: randomUUID(), subject: `${MARK} subject`, body: `${MARK} reason`, created_at: at.toISOString(), ...values });
}

type Job = { id: string; payload: { notificationId: string; deviceId: string }; run_at: Date; status: string; name: string };
const jobsOf = async (c: Client, ...people: Person[]) =>
  (await c.query(`SELECT j.id, j.payload, j.run_at, j.status, j.name FROM jobs j WHERE j.queue = 'push' AND j.payload->>'notificationId' IN (SELECT id::text FROM notifications WHERE user_id = ANY($1))`, [people.map((p) => p.user)])).rows as Job[];

/** Everything written to stderr, the worker's log, while `body` runs. */
async function logged(body: () => Promise<unknown>): Promise<string> {
  const write = process.stderr.write;
  let out = "";
  process.stderr.write = ((chunk: unknown) => ((out += String(chunk)), true)) as typeof process.stderr.write;
  try {
    await body();
  } finally {
    process.stderr.write = write;
  }
  return out;
}

/** `body` with one category switched off by the administrator. */
async function without(c: Client, kind: string, body: () => Promise<void>) {
  const id = "00000000-0000-0000-0000-000000000001";
  const made = await c.query(`INSERT INTO system_settings (id) VALUES ($1) ON CONFLICT (id) DO NOTHING`, [id]);
  const [had] = (await c.query(`SELECT notifications_enabled FROM system_settings WHERE id = $1`, [id])).rows;
  await c.query(`UPDATE system_settings SET notifications_enabled = notifications_enabled - $2::text WHERE id = $1`, [id, kind]);
  try {
    await body();
  } finally {
    if (made.rowCount) await c.query(`DELETE FROM system_settings WHERE id = $1`, [id]);
    else await c.query(`UPDATE system_settings SET notifications_enabled = $2 WHERE id = $1`, [id, JSON.stringify(had.notifications_enabled)]);
  }
}

/** `run` twice at once while the table refuses writes, so neither sees what the other writes. */
async function bothAtOnce(c: Client, table: "notifications" | "jobs", run: () => Promise<number>): Promise<number[]> {
  const holder = await connect();
  try {
    await holder.query("BEGIN");
    await holder.query(`LOCK TABLE ${table} IN SHARE MODE`);
    const both = Promise.all([run(), run()]);
    const waiting = await waitFor(async () => (await c.query(`SELECT 1 FROM pg_locks WHERE relation = $1::regclass AND NOT granted`, [table])).rowCount, 10_000, 50);
    assert.ok(waiting, "a worker reached its write");
    await new Promise((r) => setTimeout(r, 500));
    await holder.query("COMMIT");
    return await both;
  } finally {
    await holder.end();
  }
}

// ── the rows ────────────────────────────────────────────────────────────────

test("a session tomorrow by the Indian date: the cohort's active people once, in their own language", { skip }, () =>
  inWorld("ntf-session", async (x, c) => {
    const { writeReminders } = await reminders();
    const [en, hi, bo, paused, gone] = await Promise.all(["en", "hi", "bo", "paused", "gone"].map((n) => x.person(n)));
    await c.query(`INSERT INTO user_prefs (user_id, ui_language) VALUES ($1, 'hi'), ($2, 'bo')`, [hi!.user, bo!.user]);
    await x.setStatus(paused!, "paused");
    await x.setStatus(gone!, "withdrawn");
    // 00:30 tomorrow in India is still today in UTC: the Indian date decides.
    const early = await session(x, ist(1, 0, 30));
    const late = await session(x, ist(1, 23, 30));
    await session(x, ist(0, 23, 30));
    await session(x, ist(2, 0, 30));
    await session(x, ist(1, 10), { status: "cancelled", cancelled_at: new Date(), cancel_reason: `${MARK} reason` });
    await writeReminders(NOON());
    for (const p of [en!, hi!, bo!]) assert.deepEqual(what(await rowsOf(c, p)), [`meeting.scheduled rtt_session ${early}`, `meeting.scheduled rtt_session ${late}`].sort());
    assert.deepEqual(await rowsOf(c, paused!, gone!), []);
    const [first] = (await rowsOf(c, en!)).filter((r) => r.entity_id === early);
    assert.equal(first!.subject, `Session tomorrow: ${MARK} session ${x.t}`);
    assert.match(first!.body!, /00:30/);
    assert.match((await rowsOf(c, hi!))[0]!.subject, /[ऀ-ॿ]/);
    assert.match((await rowsOf(c, bo!))[0]!.subject, /[ༀ-࿿]/);
  }));

test("an activity that opened today, and work due in two days that still has to be handed in (plan E7)", { skip }, () =>
  inWorld("ntf-work", async (x, c) => {
    const { writeReminders } = await reminders();
    const names = ["fresh", "started", "drafted", "sent", "sentBack", "done", "exempt", "paused", "gone"] as const;
    const p = Object.fromEntries(await Promise.all(names.map(async (n) => [n, await x.person(n)]))) as Record<(typeof names)[number], Person>;
    await x.setStatus(p.paused, "paused");
    await x.setStatus(p.gone, "withdrawn");
    const due = { dueOn: istDay(2) };
    const S = await released(x, "submit", due);
    const A = await released(x, "approve", due);
    const F = await released(x, "confirm", due);
    // Not due: in one day, in three, stopped, not open yet.
    await released(x, "submit", { dueOn: istDay(1) });
    await released(x, "submit", { dueOn: istDay(3) });
    await released(x, "submit", { ...due, stopped: true });
    await released(x, "submit", { ...due, opensAt: ist(1, 9).toISOString() });
    // Opened today, and yesterday evening.
    const today = await released(x, "confirm", { opensAt: ist(0, 0, 10).toISOString() });
    await released(x, "confirm", { opensAt: ist(-1, 23, 50).toISOString() });
    await released(x, "confirm", { opensAt: ist(0, 9).toISOString(), stopped: true });

    await x.start(p.started, S);
    await x.draft(p.drafted, S);
    await x.submit(p.sent, await x.draft(p.sent, S));
    const back = await x.draft(p.sentBack, A);
    await x.submit(p.sentBack, back);
    await c.query(`UPDATE assignment_submissions SET status = 'changes_requested', decided_at = now(), decided_by_user_id = $2 WHERE id = $1`, [back, x.admin]);
    await x.start(p.done, F, { done_at: new Date() });
    for (const w of [S, A, F, today])
      await x.insert("workbook_progress", { programme_id: ASCEND, enrolment_id: p.exempt.enrolment, activity_id: w.activity, exempt_at: new Date(), exempt_reason: `${MARK} reason`, exempt_by_user_id: x.admin });

    await writeReminders(NOON());

    const rows = await rowsOf(c, ...Object.values(p));
    assert.ok(rows.every((r) => r.kind === "workbook"));
    const got = (type: string, w: Workbook) => names.filter((n) => rows.some((r) => r.user_id === p[n].user && r.entity_type === type && r.entity_id === w.release));
    assert.deepEqual(got("workbook_due", S), ["fresh", "started", "drafted", "sentBack", "done"]);
    assert.deepEqual(got("workbook_due", A), ["fresh", "started", "drafted", "sent", "done"]);
    assert.deepEqual(got("workbook_due", F), ["fresh", "started", "drafted", "sent", "sentBack"]);
    assert.deepEqual(got("workbook_open", today), ["fresh", "started", "drafted", "sent", "sentBack", "done"]);
    assert.equal(rows.filter((r) => r.entity_type === "workbook_due").length, 15, "no other release is due");
    assert.equal(rows.filter((r) => r.entity_type === "workbook_open").length, 6, "only what opened today");
    assert.equal(rows.find((r) => r.entity_type === "workbook_open")!.subject, `Now open: ${MARK} activity`);

    // The same people the progress report would call not started or started (plan E7).
    const { progressRows, progressFilter } = await import("../../apps/web/src/lib/workbook/metrics.ts");
    const report = await progressRows(drizzle(c) as unknown as Parameters<typeof progressRows>[0], progressFilter({ cohort: x.cohort }).filter, NOON());
    const expected = report
      .filter((r) => r.dueOn === istDay(2) && r.available && r.enrolmentStatus === "active" && (r.state === "not_started" || r.state === "started"))
      .map((r) => `${r.enrolmentId} ${r.activityId}`);
    const releaseOf = new Map([S, A, F].map((w) => [w.release, w.activity]));
    const told = rows.filter((r) => r.entity_type === "workbook_due").map((r) => `${Object.values(p).find((v) => v.user === r.user_id)!.enrolment} ${releaseOf.get(r.entity_id)}`);
    assert.deepEqual(told.sort(), expected.sort());
  }));

// ── once ────────────────────────────────────────────────────────────────────

test("two workers at once, and again after a restart: one row for each person and thing", { skip }, () =>
  inWorld("ntf-once", async (x, c) => {
    const { writeReminders } = await reminders();
    const one = await x.person("one");
    const id = await session(x, ist(1, 10));
    await released(x, "submit", { dueOn: istDay(2), opensAt: ist(0, 1).toISOString() });
    await bothAtOnce(c, "notifications", () => writeReminders(NOON()));
    assert.equal((await rowsOf(c, one)).length, 3);
    await writeReminders(NOON());
    await writeReminders(ist(0, 23, 59));
    assert.equal((await rowsOf(c, one)).length, 3);
    // Moved to the day after: the day before it she is reminded again.
    await c.query(`UPDATE rtt_sessions SET scheduled_at = $2 WHERE id = $1`, [id, ist(2, 10).toISOString()]);
    await writeReminders(ist(1, 8));
    assert.equal((await rowsOf(c, one)).filter((r) => r.entity_id === id).length, 2);
  }));

test("one push for each event and device over two rounds and two workers, also after the job ran", { skip }, () =>
  inWorld("ntf-push-once", async (x, c) => {
    const { queuePushes } = await push();
    const [one, other] = [await x.person("one"), await x.person("other")];
    const phones = [await device(c, one), await device(c, one)];
    await device(c, one, null);
    await device(c, one, null, true);
    await device(c, other);
    const at = NOON();
    const a = await row(x, one, at);
    const b = await row(x, one, at, { kind: "meeting.scheduled", entity_type: "rtt_session" });
    await bothAtOnce(c, "jobs", () => queuePushes(at));
    await queuePushes(at);
    const expected = [a, b].flatMap((n) => phones.map((d) => `${n} ${d.id}`)).sort();
    const pairs = async () => (await jobsOf(c, one, other)).map((j) => `${j.payload.notificationId} ${j.payload.deviceId}`).sort();
    assert.deepEqual(await pairs(), expected);
    for (const j of await jobsOf(c, one)) assert.deepEqual(Object.keys(j.payload).sort(), ["deviceId", "notificationId"]);
    await c.query(`UPDATE jobs SET status = 'succeeded', completed_at = now() WHERE id = ANY($1)`, [(await jobsOf(c, one)).map((j) => j.id)]);
    await queuePushes(at);
    assert.deepEqual(await pairs(), expected);
  }));

test("what is pushed: the four events of plan F12, unread, of the last 24 hours, with the category on", { skip }, () =>
  inWorld("ntf-which", async (x, c) => {
    const { queuePushes } = await push();
    const one = await x.person("one");
    await device(c, one);
    const at = NOON();
    const yes = [
      await row(x, one, at, { entity_type: "assignment_submission" }),
      await row(x, one, at, { entity_type: "lesson_plan" }),
      await row(x, one, at, { kind: "meeting.scheduled", entity_type: "rtt_session" }),
      await row(x, one, at, { kind: "workbook", entity_type: "workbook_open" }),
      await row(x, one, new Date(at.getTime() - DAY + 60_000), { kind: "workbook", entity_type: "workbook_due" }),
    ];
    // Stays in the app: work waiting for a reviewer, account and video notices, a mentor's meeting, a changed workbook, read, old.
    await row(x, one, at, { entity_type: "approval" });
    await row(x, one, at, { entity_type: "account_request" });
    await row(x, one, at, { kind: "video.transcoded", entity_type: "video_submission" });
    await row(x, one, at, { kind: "meeting.scheduled", entity_type: "mentor_pairing" });
    await row(x, one, at, { kind: "workbook", entity_type: "workbook_release" });
    await row(x, one, at, { read_at: at.toISOString() });
    await row(x, one, new Date(at.getTime() - DAY - 60_000));
    await without(c, "workbook", async () => {
      await queuePushes(at);
      assert.deepEqual((await jobsOf(c, one)).map((j) => j.payload.notificationId).sort(), yes.slice(0, 3).sort(), "workbook is switched off");
    });
    await queuePushes(at);
    assert.deepEqual((await jobsOf(c, one)).map((j) => j.payload.notificationId).sort(), [...yes].sort());
  }));

// ── quiet hours ─────────────────────────────────────────────────────────────

test("quiet from 21:00 to 07:00 in India: queued for 07:00, and nothing is sent in between", { skip }, () =>
  inWorld("ntf-quiet", async (x, c) => {
    const { queuePushes, quietUntil, sendPush } = await push();
    assert.equal(quietUntil(ist(0, 20, 59)), null);
    assert.equal(quietUntil(ist(0, 7)), null);
    assert.equal(quietUntil(ist(0, 21))?.toISOString(), ist(1, 7).toISOString());
    assert.equal(quietUntil(ist(0, 6, 59))?.toISOString(), ist(0, 7).toISOString());
    assert.equal(quietUntil(ist(0, 0))?.toISOString(), ist(0, 7).toISOString());

    for (const [at, runAt] of [
      [ist(0, 20, 59), null],
      [ist(0, 21), ist(1, 7)],
      [ist(0, 6, 59), ist(0, 7)],
      [ist(0, 7), null],
    ] as const) {
      const p = await x.person(`q${at.getTime()}`);
      await device(c, p);
      await row(x, p, new Date(at.getTime() - 60_000));
      const before = Date.now();
      await queuePushes(at);
      const [job] = await jobsOf(c, p);
      if (runAt) assert.equal(job!.run_at.toISOString(), runAt.toISOString(), at.toISOString());
      else assert.ok(Math.abs(job!.run_at.getTime() - before) < 60_000, "at once");
      const sent: unknown[] = [];
      const outcome = await sendPush(job!.payload, at, (m) => void sent.push(m));
      assert.equal(sent.length, runAt ? 0 : 1, at.toISOString());
      assert.equal(outcome instanceof Date ? outcome.toISOString() : null, runAt?.toISOString() ?? null);
    }
  }));

// ── at sending ──────────────────────────────────────────────────────────────

test("the phone gets the general sentence in her language and the id; nothing is sent that was read, switched off or signed out", { skip }, () =>
  inWorld("ntf-send", async (x, c) => {
    const { sendPush } = await push();
    const one = await x.person("one");
    await c.query(`INSERT INTO user_prefs (user_id, ui_language) VALUES ($1, 'hi')`, [one.user]);
    const phone = await device(c, one);
    const at = NOON();
    const send = async (notificationId: string, deviceId = phone.id) => {
      const sent: unknown[] = [];
      await sendPush({ notificationId, deviceId }, at, (m) => void sent.push(m));
      return sent;
    };
    const id = await row(x, one, at);
    assert.deepEqual(await send(id), [{ token: phone.token, text: "आपके काम पर प्रतिक्रिया आई है", data: { notificationId: id } }]);
    await without(c, "approval", async () => assert.deepEqual(await send(id), []));
    await c.query(`UPDATE notifications SET read_at = now() WHERE id = $1`, [id]);
    assert.deepEqual(await send(id), []);
    const next = await row(x, one, at);
    assert.deepEqual(await send(next, randomUUID()), [], "no such device");
    await c.query(`UPDATE app_devices SET push_token = NULL, revoked_at = now() WHERE user_id = $1`, [one.user]);
    assert.deepEqual(await send(next), [], "signed out");
  }));

test("a reminder that is no longer true is not sent", { skip }, () =>
  inWorld("ntf-stale", async (x, c) => {
    const { writeReminders } = await reminders();
    const { sendPush } = await push();
    const one = await x.person("one");
    const phone = await device(c, one);
    const sent = await session(x, ist(1, 10));
    const off = await session(x, ist(1, 11));
    const work = await released(x, "submit", { dueOn: istDay(2) });
    const open = await released(x, "confirm", { opensAt: ist(0, 1).toISOString() });
    await writeReminders(NOON());
    const rows = await rowsOf(c, one);
    const send = async (entity: string, at: Date) => {
      const got: { text: string }[] = [];
      await sendPush({ notificationId: rows.find((r) => r.entity_id === entity)!.id, deviceId: phone.id }, at, (m) => void got.push(m));
      return got.map((m) => m.text);
    };
    assert.deepEqual(await send(sent, NOON()), ["You have an ASCEND session tomorrow"]);
    assert.deepEqual(await send(work.release, NOON()), ["You have work due soon"]);
    assert.deepEqual(await send(open.release, NOON()), ["New learning is ready"]);
    // Held over to the next morning: still to hand in, still new; but the session is no longer tomorrow.
    assert.deepEqual(await send(work.release, ist(1, 7)), ["You have work due soon"]);
    assert.deepEqual(await send(open.release, ist(1, 7)), ["New learning is ready"]);
    assert.deepEqual(await send(sent, ist(1, 7)), []);
    await c.query(`UPDATE rtt_sessions SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [off]);
    assert.deepEqual(await send(off, NOON()), []);
    await x.submit(one, await x.draft(one, work));
    assert.deepEqual(await send(work.release, NOON()), []);
    await x.stop(open);
    assert.deepEqual(await send(open.release, NOON()), []);
  }));

// ── nothing private ─────────────────────────────────────────────────────────

test("no title, name, reason or answer in a job, a push or the log; a claimed job is run, or put off until morning", { skip }, () =>
  inWorld("ntf-mark", async (x, c) => {
    const { writeReminders } = await reminders();
    const { queuePushes } = await push();
    const { runJob } = await import("../../apps/worker/src/index.ts");
    const one = await x.person(MARK);
    await c.query(`UPDATE users SET name = $2 WHERE id = $1`, [one.user, `${MARK} person`]);
    await c.query(`UPDATE ascend_participants SET full_name = $2 WHERE id = $1`, [one.participant, `${MARK} person`]);
    await device(c, one);
    await session(x, ist(1, 10));
    const w = await released(x, "submit", { dueOn: istDay(2) });
    await released(x, "confirm", { opensAt: ist(0, 1).toISOString() });
    await x.draft(one, w, { pick: ["yes"], why: `${MARK} answer` });
    await row(x, one, NOON());
    let jobs: Job[] = [];
    const log = await logged(async () => {
      await writeReminders(NOON());
      await queuePushes(NOON());
      jobs = await jobsOf(c, one);
      for (const [i, j] of jobs.entries()) {
        await c.query(`UPDATE jobs SET status = 'running', attempts = 1, locked_by = 'test', lease_expires_at = now() + interval '1 minute' WHERE id = $1`, [j.id]);
        // The first at 23:00 in India, the others at noon.
        await runJob({ id: j.id, queue: "push", name: j.name, payload: j.payload, attempts: 1, maxAttempts: 3 }, "test", i === 0 ? ist(0, 23) : NOON());
      }
    });
    assert.ok((await rowsOf(c, one)).some((r) => r.subject.includes(MARK)), "the inbox row does carry the title");
    assert.equal(jobs.length, 4);
    assert.equal(log.split("would send").length - 1, 3, log);
    assert.doesNotMatch(log, new RegExp(MARK, "i"));
    assert.doesNotMatch(log, /token-/);
    assert.doesNotMatch(JSON.stringify(jobs), new RegExp(MARK, "i"));
    const after_ = await jobsOf(c, one);
    const put = after_.find((j) => j.id === jobs[0]!.id)!;
    assert.deepEqual([put.status, put.run_at.toISOString()], ["queued", ist(1, 7).toISOString()]);
    assert.deepEqual(after_.filter((j) => j.id !== put.id).map((j) => j.status), ["succeeded", "succeeded", "succeeded"]);
  }));

// ── the real worker ─────────────────────────────────────────────────────────

test("two real workers, then one after a restart: each row and each push once", { skip, timeout: 180_000 }, () =>
  inWorld("ntf-real", async (x, c) => {
    const one = await x.person("one");
    await device(c, one);
    // The real worker reads the real clock. Ten minutes ago is today in India except just after midnight there.
    const earlier = new Date(Date.now() - 600_000);
    await released(x, "submit", { dueOn: dayOf(wall(2, 12)), opensAt: earlier.toISOString() });
    await session(x, wall(1, 10));
    const opened = dayOf(wall(0, 12)) === dayOf(earlier);
    const expected = opened ? 3 : 2;
    const { quietUntil } = await push();
    await withWorkerWorld(async (w) => {
      const state = async () => ({
        rows: await w.q<{ n: number }>(`SELECT count(*)::int AS n FROM ${w.schema}.notifications WHERE user_id = $1`, [one.user]).then((r) => r[0]!.n),
        jobs: await w.q<{ status: string }>(
          `SELECT status FROM ${w.schema}.jobs WHERE queue = 'push' AND payload->>'notificationId' IN (SELECT id::text FROM ${w.schema}.notifications WHERE user_id = $1)`,
          [one.user],
        ),
      });
      const settled = async () => {
        const s = await state();
        const want = quietUntil(new Date()) ? "queued" : "succeeded";
        return s.jobs.length >= expected && s.jobs.every((j) => j.status === want) ? s : null;
      };
      const two = [w.spawnWorker(), w.spawnWorker()];
      const first = await waitFor(settled, 90_000);
      assert.ok(first, two.map((p) => p.output()).join("\n"));
      await new Promise((r) => setTimeout(r, 3_000));
      assert.deepEqual([first.rows, (await state()).jobs.length], [expected, expected]);
      // At night the jobs wait for 07:00: made due now, a real consumer claims them and puts them off again.
      if (quietUntil(new Date())) {
        await w.q(`UPDATE ${w.schema}.jobs SET run_at = now() WHERE queue = 'push'`);
        assert.ok(await waitFor(async () => two.some((p) => p.output().includes("job put off")), 30_000), two.map((p) => p.output()).join("\n"));
      }
      for (const p of two) await p.kill();
      const again = w.spawnWorker();
      assert.ok(await waitFor(async () => again.output().includes("online"), 60_000));
      await new Promise((r) => setTimeout(r, 8_000));
      assert.deepEqual([(await state()).rows, (await state()).jobs.length], [expected, expected]);
      for (const p of [...two, again]) assert.doesNotMatch(p.output(), new RegExp(MARK, "i"));
    });
  }));
