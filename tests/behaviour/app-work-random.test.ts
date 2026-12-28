// The four kinds of WP 7.3 on a hostile network (as app-sync-random.test.ts does
// for the workbook): two phones of one teacher, round after round, with messages
// and answers lost, sent twice at once, and old ones arriving after newer ones.
// At the end every change was decided once and said the same every time, the
// ticks, the place and the text are what the last accepted change left, and each
// accepted sending sent once. Fixed seed; SYNC_SEED= is another run. All text is
// invented.

import { appProvider, closeAppDb, phone as api, type AppProvider } from "./_app-api.ts";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { needsDatabase } from "./_harness.js";
import { rttWorld, type RttWorld } from "./_rtt-world.js";

const SEED = Number(process.env.SYNC_SEED ?? 20261223);
const ROUNDS = Number(process.env.SYNC_ROUNDS ?? 120);
const skip = needsDatabase();
let p: AppProvider;
let w: RttWorld;
const made: string[] = [];

before(async () => {
  if (skip) return;
  p = await appProvider();
  w = await rttWorld("workrnd");
});
after(async () => {
  if (skip) return;
  await w.c.query("SET session_replication_role = replica");
  await w.c.query("DELETE FROM assignment_submissions WHERE assignment_id = ANY($1::uuid[])", [made]);
  await w.c.query("DELETE FROM assignments WHERE id = ANY($1::uuid[])", [made]);
  await w.c.query("SET session_replication_role = origin");
  await w.cleanup();
  await p.close();
  await closeAppDb();
});

/** mulberry32. */
function dice(seed: number) {
  let a = seed >>> 0;
  const roll = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const upTo = (n: number) => Math.floor(roll() * n);
  return { chance: (share: number) => roll() < share, upTo, one: <T>(of: readonly T[]): T => of[upTo(of.length)]! };
}

type Sent = { id: string; kind: string; dependsOn?: string } & Record<string, any>;

test(`${ROUNDS} rounds (seed ${SEED}): ticks, place, task and sending are decided once and end as the last accepted left them`, { skip, timeout: 900_000 }, async () => {
  const d = dice(SEED);
  const her = await w.addTeacher("Random");
  const e = (await w.c.query("SELECT id, programme_id, cohort_id FROM programme_enrolments WHERE teacher_id = $1", [her.teacherId])).rows[0];
  const task = async (title: string) => {
    const id = (await w.c.query("INSERT INTO assignments (programme_id, cohort_id, title, kind, requires_review) VALUES ($1, $2, $3, 'reflection', false) RETURNING id", [e.programme_id, e.cohort_id, title])).rows[0].id as string;
    made.push(id);
    return id;
  };
  const subject = await w.subject({});
  const module = await w.module(subject, 1);
  const lessons = [await w.lesson(module, 1), await w.lesson(module, 2)];
  const reading = await w.reading(subject, 1);
  // Sent work is final, so there are several tasks to send.
  const tasks: string[] = [];
  for (let i = 0; i < 8; i++) tasks.push(await task(`Random ${i}`));
  const { accessToken } = await p.signedIn(her.user.id);

  const said = new Map<string, string>();
  /** Every change that was posted, by its id. */
  const allSent = new Map<string, Sent>();
  const happened: Record<string, number> = {};
  const count = (what: string) => void (happened[what] = (happened[what] ?? 0) + 1);

  type Phone = { deviceId: string; cursor: string | null; outbox: Sent[]; seen: Map<string, number>; text: Map<string, string> };
  const phones: Phone[] = [0, 1].map(() => ({ deviceId: randomUUID(), cursor: null, outbox: [], seen: new Map(), text: new Map() }));
  const late: { f: Phone; changes: Sent[] }[] = [];

  const post = async (f: Phone, changes: Sent[]) => {
    await w.c.query("DELETE FROM rate_limits WHERE key LIKE ANY($1::text[])", [[`app-sync:${her.user.id}`, `app-bootstrap:${her.user.id}`]]);
    for (const c of changes) allSent.set(c.id, c);
    const r = await api.sync(accessToken, { deviceId: f.deviceId, sentAt: new Date().toISOString(), cursor: f.cursor, changes });
    assert.equal(r.status, 200, r.error);
    for (const x of r.body.results) {
      if (x.result === "wait") continue;
      const now = `${x.result} ${x.error ?? ""} ${x.revision ?? ""}`;
      assert.equal(now, said.get(x.id) ?? now, "one decision for one id");
      said.set(x.id, now);
    }
    return r.body;
  };
  /** The phone hears the answer: decided changes leave the queue, and it learns what the server holds. */
  const hear = async (f: Phone, body: Awaited<ReturnType<typeof post>>) => {
    f.cursor = body.cursor;
    let refresh = false;
    for (const x of body.results) {
      const c = f.outbox.find((o) => o.id === x.id);
      if (!c || x.result === "wait") continue;
      f.outbox = f.outbox.filter((o) => o !== c);
      if (x.result === "accepted" && c.kind === "task") f.seen.set(c.assignmentId, x.revision!);
      if (x.result !== "accepted" && (c.kind === "task" || c.kind === "taskSubmit")) refresh = true;
    }
    if (refresh || d.chance(0.2)) {
      const r = await api.bootstrap(accessToken);
      assert.equal(r.status, 200, r.error);
      for (const t of r.body.myTasks) {
        f.seen.set(t.id, t.seen);
        if (!f.outbox.some((o) => o.assignmentId === t.id)) f.text.set(t.id, t.latest?.body ?? "");
      }
    }
  };
  for (const f of phones) await hear(f, await post(f, []));

  let n = 0;
  const act = (f: Phone) => {
    const i = d.upTo(10);
    const id = randomUUID();
    if (i < 3) {
      const item = d.one([...lessons, reading]);
      f.outbox.push({ id, kind: "rttTick", item: item === reading ? "reading" : "lesson", itemId: item, done: d.chance(0.6) });
    } else if (i < 5) f.outbox.push({ id, kind: "rttPlace", lessonId: d.one(lessons), seconds: d.upTo(900) });
    else {
      const assignmentId = d.one(tasks);
      const before = f.outbox.findLast((o) => o.assignmentId === assignmentId);
      if (before?.kind === "taskSubmit") return;
      const common = { id, enrolmentId: e.id as string, assignmentId, linkUrl: null, ...(before ? { dependsOn: before.id } : {}) };
      if (i < 9) {
        f.text.set(assignmentId, `words ${++n}`);
        f.outbox.push({ ...common, kind: "task", body: f.text.get(assignmentId)!, seen: f.seen.get(assignmentId) ?? 0 });
      } else if (f.text.get(assignmentId)) f.outbox.push({ ...common, kind: "taskSubmit", body: f.text.get(assignmentId)!, files: [], ...(before ? {} : { seen: f.seen.get(assignmentId) ?? 0 }) });
    }
  };

  for (let round = 0; round < ROUNDS; round++) {
    const f = d.one(phones);
    for (let k = d.upTo(4); k > 0; k--) act(f);
    const changes = structuredClone(f.outbox.slice(0, 50));
    const how = d.one(["well", "well", "well", "lost", "answer lost", "twice", "late"]);
    count(how);
    if (how === "lost") continue;
    if (how === "late") late.push({ f, changes });
    else if (how === "answer lost") await post(f, changes);
    else if (how === "twice") await hear(f, (await Promise.all([post(f, changes), post(f, changes)]))[1]!);
    else await hear(f, await post(f, changes));
    if (late.length && d.chance(0.25)) {
      const old = late.splice(d.upTo(late.length), 1)[0]!;
      await post(old.f, old.changes);
      count("old arrived");
    }
  }
  // The network is well again.
  for (const f of phones) for (let k = 0; k < 5 && f.outbox.length; k++) await hear(f, await post(f, structuredClone(f.outbox.slice(0, 50))));
  assert.deepEqual(phones.map((f) => f.outbox.length), [0, 0], "nothing is left undecided");

  // In the order the server decided them.
  const log = (await w.c.query("SELECT id, kind, result, error, record_id FROM sync_mutations WHERE user_id = $1 ORDER BY created_at", [her.user.id])).rows as { id: string; kind: string; result: string; error: string | null; record_id: string }[];
  // Every change that reached the server is in the log once.
  assert.equal(new Set(log.map((r) => r.id)).size, log.length);
  assert.equal(log.length, said.size);
  const accepted = log.filter((r) => r.result === "accepted").map((r) => allSent.get(r.id)!);
  for (const r of log.filter((x) => x.result !== "accepted")) assert.match(r.error!, /^(changed_elsewhere|depends_failed|already_submitted|empty)$/, `${r.kind} ${r.result} ${r.error}`);

  for (const item of [...lessons, reading]) {
    const last = accepted.findLast((c) => c.kind === "rttTick" && c.itemId === item);
    const { rowCount } = await w.c.query("SELECT 1 FROM rtt_progress WHERE user_id = $1 AND (rtt_lesson_id = $2 OR rtt_reading_id = $2)", [her.user.id, item]);
    assert.equal(rowCount, last?.done ? 1 : 0, `tick ${item}`);
  }
  for (const lesson of lessons) {
    const furthest = Math.max(-1, ...accepted.filter((c) => c.kind === "rttPlace" && c.lessonId === lesson).map((c) => c.seconds as number));
    const { rows } = await w.c.query("SELECT seconds FROM learning_resume WHERE user_id = $1 AND rtt_lesson_id = $2", [her.user.id, lesson]);
    assert.equal(rows[0]?.seconds ?? -1, furthest, `place ${lesson}`);
  }
  let sent = 0;
  for (const assignmentId of tasks) {
    const mine = accepted.filter((c) => c.assignmentId === assignmentId);
    const { rows } = await w.c.query("SELECT status, body FROM assignment_submissions WHERE assignment_id = $1", [assignmentId]);
    assert.equal(rows.length, mine.length ? 1 : 0, "one attempt");
    if (!mine.length) continue;
    const submits = mine.filter((c) => c.kind === "taskSubmit").length;
    sent += submits;
    assert.ok(submits <= 1, "sent once");
    assert.deepEqual([rows[0].status, rows[0].body], [submits ? "submitted" : "draft", mine.at(-1)!.body]);
  }
  const audit = await w.c.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'assignment.submitted' AND user_id = $1", [her.user.id]);
  assert.equal(audit.rows[0].n, sent);
  assert.ok(sent > 0, "something was sent");
  for (const what of ["lost", "answer lost", "twice", "late", "old arrived"]) assert.ok(happened[what], `the run had: ${what}`);
  for (const kind of ["rttTick", "rttPlace", "task", "taskSubmit"]) assert.ok(accepted.some((c) => c.kind === kind), `accepted a ${kind}`);
});
