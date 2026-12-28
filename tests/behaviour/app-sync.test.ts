// The phone's sync (spec 174; plan F7, F8, F14), over the real route and
// against the real database: what is new comes and nothing else; a change is
// carried out once whatever the network does to it; what loses is kept; and
// nothing of anybody else's is reached or told. The random run is in
// app-sync-random.test.ts. All text is invented.

import { appProvider, closeAppDb, consoleOf, phone as api, webRequire, type AppProvider } from "./_app-api.ts";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { needsDatabase } from "./_harness.js";
import { withRowFault } from "./_fake_gotrue.ts";
import { Phone, type Place } from "./_phone.ts";
import { answersOf, daysFromNow, definition, workbookWorld, type Person, type Workbook } from "./_workbook-world.js";
import type { SyncResponse } from "../../packages/shared/src/api-contracts/app/sync.ts";

const skip = needsDatabase();
let p: AppProvider;
let x: Awaited<ReturnType<typeof workbookWorld>>;
let pg: AppProvider["pg"];

before(async () => {
  if (skip) return;
  p = await appProvider();
  pg = p.pg;
  x = await workbookWorld(pg, "sync");
});
after(async () => {
  if (skip) return;
  await x.finish();
  await p.close();
  await closeAppDb();
});

// ── helpers ─────────────────────────────────────────────────────────────────

type WebDb = Parameters<Awaited<ReturnType<typeof drafts>>["saveAnswers"]>[0];
const drafts = () => import("../../apps/web/src/lib/workbook/draft.ts");
const noteLib = () => import("../../apps/web/src/lib/workbook/notes.ts");
const releases = () => import("../../apps/web/src/lib/workbook/release.ts");
/** The website, on the test's own connection. */
const web = () => drizzle(pg) as unknown as WebDb;
const admin = () => ({ id: x.admin, role: "programme_admin" as const });

/** An activity that hands nothing in, so its definition asks nothing: two parts, a tick and a note box. */
const quiet = () => {
  const d = definition();
  d.parts[1]!.blocks = d.parts[1]!.blocks.filter((b) => b.type === "note");
  return d;
};
async function confirmed(): Promise<Workbook> {
  const activity = await x.activity("confirm");
  const version = await x.version(activity, { definition: quiet() });
  return { activity, version, cohort: x.cohort, policy: "confirm", ...(await x.release(activity, version, "confirm")) };
}
const noLimit = (who: Person) => pg.query("DELETE FROM rate_limits WHERE key = $1", [`app-sync:${who.user}`]);
const at = (who: Person, w: Workbook): Place => ({ enrolment: who.enrolment, activity: w.activity });
/** Somebody signed in on a phone that has asked once. */
async function onPhone(who: Person, token?: string): Promise<Phone> {
  const f = new Phone(token ?? (await p.signedIn(who.user)).accessToken);
  const first = await f.sync([]);
  assert.equal(first.full, true);
  return f;
}
const results = (r: SyncResponse) => r.results.map((y) => `${y.result}${y.error ? ` ${y.error}` : ""}`);
/** Saves on the website, from a page that shows what is there now. */
async function onWeb(who: Person, w: Workbook, answers: Record<string, string | string[]>) {
  const now = (await attempts(who, w)).at(-1)?.answers ?? {};
  const base = Object.fromEntries(Object.keys(answers).flatMap((k) => (k in now ? [[k, now[k]]] : [])));
  const r = await (await drafts()).saveAnswers(web(), who.user, { activityId: w.activity, enrolmentId: who.enrolment, versionId: w.version, baseRevision: 0, answers, base });
  assert.equal(r.ok, true, JSON.stringify(r));
}
const attempts = async (who: Person, w: Workbook): Promise<{ attempt: number; status: string; revision: number; answers: Record<string, string | string[]>; version: string }[]> =>
  (await pg.query(`SELECT attempt, status, revision, answers, activity_version_id AS version FROM assignment_submissions WHERE enrolment_id = $1 AND assignment_id = $2 ORDER BY attempt`, [who.enrolment, w.assignment])).rows;
const notes = async (who: Person, w: Workbook) =>
  (await pg.query(`SELECT id, body, revision, deleted_at IS NOT NULL AS deleted FROM workbook_notes WHERE enrolment_id = $1 AND activity_id = $2 ORDER BY created_at`, [who.enrolment, w.activity])).rows as { id: string; body: string; revision: number; deleted: boolean }[];
const copies = async (who: Person, w: Workbook) =>
  (await pg.query(`SELECT payload, reason, version_id AS version, resolved_at IS NOT NULL AS resolved FROM workbook_saved_copies WHERE enrolment_id = $1 AND activity_id = $2 ORDER BY created_at, id`, [who.enrolment, w.activity])).rows as { payload: Record<string, unknown>; reason: string; version: string; resolved: boolean }[];
const progress = async (who: Person, w: Workbook) =>
  (await pg.query(`SELECT version_id AS version, parts, resume, done_at IS NOT NULL AS done, revision FROM workbook_progress WHERE enrolment_id = $1 AND activity_id = $2`, [who.enrolment, w.activity])).rows[0];
const decided = async (...ids: string[]) => (await pg.query(`SELECT id FROM sync_mutations WHERE id = ANY($1::uuid[])`, [ids])).rowCount;
/** What a phone that asks for the first time would hold. */
async function fresh(f: Phone) {
  const other = new Phone(f.token);
  await other.sync([]);
  return other.held();
}
const nothing = { enrolments: null, noteIds: null, copyIds: null, media: null, activities: [], notes: [], copies: [] };
const newsOf = ({ enrolments, noteIds, copyIds, media, activities, notes: n, copies: c }: SyncResponse) => ({ enrolments, noteIds, copyIds, media, activities, notes: n, copies: c });
/** The same phone, but it last read the server `days` ago. */
const olderBy = (cursor: string, days: number) => cursor.replace(/^(1\.[^.]+\.)(\d+)/, (_, head: string, ms: string) => `${head}${Number(ms) - days * 86_400_000}`);

// ── what is new ─────────────────────────────────────────────────────────────

test("the first time everything comes, as bootstrap says it, and her saved copies; the second time nothing", { skip }, async () => {
  const w = await x.workbook("submit");
  const later = await x.workbook("submit", { opensAt: daysFromNow(3) });
  const me = await x.person("first");
  await onWeb(me, w, answersOf("Mine"));
  const note = await x.note(me, w, "My note");
  const copy = await x.savedCopy(me, w, { why: "Mine from before", pick: ["no"] });
  const done = await x.savedCopy(me, w, { why: "Dealt with" }, { resolved_at: daysFromNow(0) });

  const { accessToken } = await p.signedIn(me.user);
  const f = new Phone(accessToken);
  const r = await f.sync([]);
  const b = (await api.bootstrap(accessToken)).body;
  assert.equal(r.full, true);
  assert.equal(Date.parse(r.offlineUntil) - Date.parse(r.serverTime), 14 * 86_400_000);
  const activities = b.enrolments.flatMap((e) => e.workbook!.modules.flatMap((m) => m.activities.map((a) => ({ ...a, enrolmentId: e.id }))));
  assert.deepEqual(r.activities, activities);
  assert.ok([w.activity, later.activity].every((a) => activities.some((y) => y.id === a)));
  assert.deepEqual(r.notes, b.notes);
  assert.deepEqual([r.noteIds, r.copyIds], [[note], [copy]]);
  assert.ok(!r.copyIds!.includes(done));
  const { createdAt, ...mine } = r.copies[0]!;
  assert.ok(createdAt);
  assert.deepEqual(mine, {
    id: copy, enrolmentId: me.enrolment, activityId: w.activity, blockId: null, kind: "answers", reason: "draft_conflict", payload: { why: "Mine from before", pick: ["no"] },
    activityTitle: { en: "Invented activity" }, labels: { why: { en: "Say why" }, pick: { en: "Pick one" } }, options: { pick: { yes: { en: "Yes" }, no: { en: "No" } } },
  });
  assert.deepEqual(r.enrolments!.map((e) => [e.id, e.status, e.workbook!.modules.flatMap((m) => m.activities)]), [[me.enrolment, "active", activities.map((a) => a.id)]]);
  assert.deepEqual(r.media, b.media);

  const again = await f.sync([]);
  assert.equal(again.full, false);
  assert.deepEqual(newsOf(again), nothing);
  assert.ok(!r.cursor.includes("Mine"));
});

test("then only what changed comes, whatever changed it, and the phone ends with what the server has", { skip }, async () => {
  const file = await x.f.row("files", { bucket: "videos-original", object_key: `test/${x.t}/news.mp4`, mime_type: "video/mp4", kind: "video_original", status: "stored" });
  const video = await x.f.row("video_submissions", { file_id: file, source: "direct", status: "queued", context_type: "generic", submitted_by_user_id: x.admin });
  const clip = await x.media({ kind: "video", video_submission_id: video, offline_allowed: true });
  const w = await x.workbook("approve", { media: [clip] });
  const other = await confirmed();
  const soon = await x.workbook("submit", { opensAt: daysFromNow(3) });
  const me = await x.person("news");
  await x.consent(me);
  const f = await onPhone(me);
  assert.equal(f.record(at(me, soon))!.mode, null);
  const { stopRelease } = await releases();
  const { saveNote, deleteNote } = await noteLib();
  const noteId = randomUUID();
  let copyId = "";

  const steps: [string, () => Promise<unknown>, (r: SyncResponse) => void][] = [
    ["a draft on the website", () => onWeb(me, w, answersOf("From the website")), (r) => assert.deepEqual([r.activities.map((a) => a.work!.answers.why), r.notes], [["From the website"], []])],
    ["a note", () => saveNote(web(), me.user, { id: noteId, activityId: w.activity, blockId: "own-note", body: "A note", baseRevision: 0, versionId: w.version }), (r) => assert.deepEqual([r.noteIds, r.notes.map((n) => n.body)], [[noteId], ["A note"]])],
    ["the note deleted", () => deleteNote(web(), me.user, { id: noteId, baseRevision: 1 }), (r) => assert.deepEqual([r.noteIds, r.notes], [[], []])],
    ["a saved copy", async () => (copyId = await x.savedCopy(me, w)), (r) => assert.deepEqual([r.copyIds, r.copies.length], [[copyId], 1])],
    ["the copy dealt with", async () => (await noteLib()).resolveSavedCopy(web(), me.user, copyId), (r) => assert.deepEqual([r.copyIds, r.copies], [[], []])],
    ["sent back with a comment", () => pg.query("UPDATE assignment_submissions SET status = 'submitted', submitted_at = now(), submitted_by_user_id = $2, submit_key = gen_random_uuid() WHERE enrolment_id = $1", [me.enrolment, me.user]).then(() => pg.query("UPDATE assignment_submissions SET status = 'changes_requested', feedback = 'Say more', decided_at = now(), decided_by_user_id = $2 WHERE enrolment_id = $1", [me.enrolment, x.admin])), (r) => assert.deepEqual(r.activities.map((a) => [a.id, a.state, a.work!.feedback]), [[w.activity, "changes_requested", "Say more"]])],
    ["a video withdrawn", () => pg.query("UPDATE learning_media SET rights_status = 'withdrawn', withdrawn_at = now(), withdrawn_reason = 'Invented', offline_allowed = false WHERE id = $1", [clip]), (r) => { assert.deepEqual(r.media!.map((m) => [m.id, m.offlineAllowed]), [[clip, false]]); assert.deepEqual(r.activities.map((a) => a.id), [w.activity], "and the text has a new hash"); }],
    ["a release stopped", () => stopRelease(web(), admin(), { releaseId: other.release }), (r) => assert.deepEqual(r.activities.map((a) => [a.id, a.mode, a.state]), [[other.activity, "read", "closed"]])],
    ["an opening day reached, no row touched", async () => {
      await pg.query("UPDATE workbook_releases SET opens_at = now() + interval '4 seconds' WHERE id = $1", [soon.release]);
      await f.sync([]);
      assert.equal(f.record(at(me, soon))!.mode, null, "not yet");
      await pg.query("SELECT pg_sleep(greatest(0, extract(epoch FROM opens_at - now())) + 0.2) FROM workbook_releases WHERE id = $1", [soon.release]);
    }, (r) => assert.deepEqual(r.activities.map((a) => [a.id, a.mode]), [[soon.activity, "work"]])],
    ["paused", () => x.setStatus(me, "paused"), (r) => assert.deepEqual(r.enrolments!.map((e) => e.status), ["paused"])],
    ["withdrawn: only her own work is left", () => x.setStatus(me, "withdrawn"), (r) => { assert.deepEqual(r.enrolments!.map((e) => [e.status, e.workbook!.current]), [["withdrawn", false]]); assert.deepEqual([r.media, r.activities.map((a) => [a.id, a.mode])], [[], [[w.activity, "own"]]]); }],
  ];
  for (const [label, change, check] of steps) {
    await noLimit(me);
    await change();
    const r = await f.sync([]);
    assert.equal(r.full, false, label);
    check(r);
    assert.deepEqual(f.held(), await fresh(f), label);
    assert.deepEqual(newsOf(await f.sync([])), nothing, `${label}: told once`);
  }
  assert.equal(f.activities.size, 1, "the rest is no longer named, so the phone forgets it");

  // The lost answer: the phone still has its old cursor, so the news is told again.
  const before = f.message([]);
  await x.setStatus(me, "active");
  const lost = (await api.sync(f.token, before)).body;
  assert.deepEqual(newsOf((await api.sync(f.token, before)).body), newsOf(lost));
  assert.ok(lost.activities.length > 0);
});

test("a cursor that is not hers, or not one, is no cursor", { skip }, async () => {
  const [me, she] = [await x.person("cursor"), await x.person("cursor2")];
  const [f, g] = [await onPhone(me), await onPhone(she)];
  assert.equal((await f.sync([])).full, false);
  for (const cursor of [g.cursor, null, "", "1", "2" + f.cursor!.slice(1), `${f.cursor}x`, f.cursor!.toUpperCase(), "x'; --"]) {
    const r = await api.sync(f.token, { ...f.message([]), cursor });
    assert.deepEqual([r.status, r.body.full], [200, true], String(cursor));
  }
});

// ── once ────────────────────────────────────────────────────────────────────

test("a change that arrives again gets its first answer, and does nothing: whatever happened since", { skip }, async () => {
  const w = await x.workbook("submit");
  const confirm = await confirmed();
  const me = await x.person("again");
  await x.consent(me);
  const here = at(me, w);
  const f = await onPhone(me);
  const sent: { id: string }[] = [];
  /** Sends it, and keeps the message a slow network may still deliver. */
  const send = async (c: { id: string }) => {
    sent.push(structuredClone(c));
    return (await f.sync([c])).results[0]!;
  };

  assert.deepEqual((({ id: _, ...r }) => r)(await send(f.type(here, "why", "Typed"))), { result: "accepted", recordId: w.activity, attempt: 1, revision: 1 });
  assert.equal((await send(f.type(here, "why", ""))).result, "accepted");
  await onWeb(me, w, { why: "Typed" }); // the same words again, on the website
  assert.equal((await send(f.note(here, "own-note", "Note one"))).result, "accepted");
  assert.equal((await send(f.deleteNote(here, "own-note"))).result, "accepted");
  assert.equal((await send(f.note(here, "own-note", "Note one"))).result, "accepted");
  const copyId = await x.savedCopy(me, w, { why: "Older" });
  await f.sync([]);
  assert.equal((await send(f.settle(f.copies.get(copyId)!))).result, "accepted");
  const c = at(me, confirm);
  assert.equal((await send(f.begin(c, "think"))).result, "accepted");
  assert.equal((await send(f.tick(c, "start", "seen", "think"))).result, "accepted");
  assert.equal((await send(f.finish(c))).result, "accepted");
  await onWeb(me, w, { pick: ["no"] });
  await f.sync([]);
  const refused = await send(f.type(here, "nowhere", "x"));
  assert.deepEqual([refused.result, refused.error], ["refused", "invalid_answers"]);
  assert.equal((await send(f.submit(here))).result, "accepted");

  const rows = async () => [await attempts(me, w), await notes(me, w), await copies(me, w), await progress(me, w), await progress(me, confirm)];
  const before = await rows();
  const first = (await pg.query("SELECT id, result, error, record_id, attempt, revision, created_at FROM sync_mutations WHERE user_id = $1 ORDER BY id", [me.user])).rows;
  assert.equal(first.length, sent.length);
  // One by one in reverse, then all in one message, then the same message five times at once.
  const mixed = [...sent].reverse();
  await noLimit(me);
  for (const c of mixed) await api.sync(f.token, f.message([c]));
  const all = (await api.sync(f.token, f.message(mixed))).body.results;
  const five = await Promise.all(Array.from({ length: 5 }, () => api.sync(f.token, f.message(sent))));
  for (const r of five) assert.deepEqual([...r.body.results].reverse(), all);
  for (const r of all) {
    const row = first.find((y) => y.id === r.id);
    assert.deepEqual([r.result, r.error ?? null, r.recordId, r.attempt ?? null, r.revision ?? null], [row.result, row.error, row.record_id, row.attempt, row.revision]);
  }
  assert.deepEqual(await rows(), before);
  assert.deepEqual((await pg.query("SELECT id, result, error, record_id, attempt, revision, created_at FROM sync_mutations WHERE user_id = $1 ORDER BY id", [me.user])).rows, first);
  assert.equal(before[0]!.length, 1, "one attempt");
});

test("an id that comes again with something else is refused, whatever the first one was", { skip }, async () => {
  const [w, other] = [await x.workbook("submit"), await x.workbook("submit")];
  const me = await x.person("usedid");
  const f = await onPhone(me);
  const first = structuredClone(f.type(at(me, w), "why", "First words"));
  assert.deepEqual(results(await f.sync()), ["accepted"]);
  const { id } = first;
  const note = { id, enrolmentId: me.enrolment, kind: "note", activityId: w.activity, versionId: w.version, noteId: randomUUID(), blockId: "own-note", body: "A note", base: 0 };
  const again = [{ ...first, answers: { why: "Other words" } }, { ...first, activityId: other.activity, versionId: other.version }, note, { ...first, kind: "nothing" }];
  for (const c of again) assert.deepEqual(results(await f.sync([c])), ["refused id_used"], JSON.stringify(c));
  assert.deepEqual([(await attempts(me, w)).map((a) => a.answers.why), await attempts(me, other), await notes(me, w)], [["First words"], [], []]);
  // The same change, only no longer resting on another: a phone may do that.
  assert.deepEqual(results(await f.sync([{ ...first, dependsOn: randomUUID() }, first])), ["accepted", "accepted"]);
});

/** While `body` runs, storing one of `ids` takes `seconds`. */
async function slowly(ids: string[], seconds: number, body: () => Promise<void>) {
  const name = `test_slow_${x.t.replace(/\W/g, "_")}`;
  await pg.query(`CREATE FUNCTION public.${name}() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN IF NEW.id::text = ANY ('{${ids.join(",")}}'::text[]) THEN PERFORM pg_sleep(${seconds}); END IF; RETURN NEW; END $f$`);
  await pg.query(`CREATE TRIGGER ${name} BEFORE INSERT ON sync_mutations FOR EACH ROW EXECUTE FUNCTION public.${name}()`);
  try {
    await body();
  } finally {
    await pg.query(`DROP TRIGGER ${name} ON sync_mutations`);
    await pg.query(`DROP FUNCTION public.${name}()`);
  }
}

test("a message that takes long is answered in time, and the rest waits for the next one", { skip }, async () => {
  const [w, w2] = [await x.workbook("submit"), await x.workbook("submit")];
  const me = await x.person("long");
  const f = await onPhone(me);
  const slow = f.type(at(me, w), "why", "Slow");
  f.type(at(me, w), "pick", ["yes"]);
  f.type(at(me, w2), "why", "Later");
  await slowly([slow.id], 5.1, async () => assert.deepEqual(results(await f.sync()), ["accepted", "wait not_tried", "wait not_tried"]));
  assert.deepEqual(results(await f.sync()), ["accepted", "accepted"]);
});

test("many messages of one person at once do not keep others from the database", { skip }, async () => {
  const w = await x.workbook("submit");
  const [me, she] = [await x.person("many"), await x.person("next")];
  const [f, g] = [await onPhone(me), await onPhone(she)];
  const mine = Array.from({ length: 25 }, () => f.begin(at(me, w)));
  const order: string[] = [];
  await slowly(mine.map((c) => c.id), 0.2, async () => {
    const all = mine.map((c) => api.sync(f.token, f.message([c])).then((r) => void order.push(results(r.body)[0]!)));
    await new Promise((r) => setTimeout(r, 200));
    g.type(at(she, w), "why", "Meanwhile");
    await g.sync();
    order.push("she");
    await Promise.all(all);
  });
  // The pool has ten connections. Without a turn for each person the other one waits behind fifteen of hers.
  assert.ok(order.indexOf("she") < 10, order.join(" "));
  assert.deepEqual(order.filter((o) => o !== "she"), Array(25).fill("accepted"));
});

test("the same new change ten times at once is carried out once", { skip }, async () => {
  const w = await x.workbook("submit");
  const me = await x.person("atonce");
  await x.consent(me);
  const f = await onPhone(me);
  const here = at(me, w);
  f.type(here, "pick", ["yes"]);
  f.type(here, "why", "Once");
  f.note(here, "own-note", "Once");
  f.submit(here);
  const m = f.message();
  const got = await Promise.all(Array.from({ length: 10 }, () => api.sync(f.token, m)));
  for (const r of got) assert.deepEqual([results(r.body), r.headers.get("cache-control")], [["accepted", "accepted", "accepted", "accepted"], "private, no-store"]);
  assert.deepEqual((await attempts(me, w)).map((a) => [a.attempt, a.status, a.revision, a.answers.why]), [[1, "submitted", 3, "Once"]]);
  assert.deepEqual([(await notes(me, w)).map((n) => n.revision), await copies(me, w)], [[1], []]);
  // The route lets one person's messages in one by one. Two servers would not.
  const { applyChange } = await import("../../apps/web/src/lib/workbook/sync.ts");
  const { db } = await import("@gml/db");
  const note = f.note(here, "own-note", "Twice");
  const told = await Promise.all(Array.from({ length: 5 }, () => applyChange(db as never, { id: me.user, role: "member" }, note, { deviceId: f.deviceId, stale: false })));
  assert.deepEqual(told.map((r) => [r.result, r.revision]), Array(5).fill(["accepted", 2]));
  assert.deepEqual((await notes(me, w)).map((n) => n.revision), [2]);
});

test("the change and its row are stored together or not at all", { skip }, async () => {
  const w = await x.workbook("submit");
  const me = await x.person("fault");
  const f = await onPhone(me);
  const here = at(me, w);
  const [c, after] = [f.type(here, "why", "SECRET words"), f.note(here, "own-note", "SECRET note")];
  const said = await consoleOf(() =>
    withRowFault(pg, "sync_mutations", "INSERT", `NEW.id = '${c.id}'`, async () => {
      assert.deepEqual(results(await f.sync()), ["wait", "accepted"], "one that fails does not stop the others");
    }),
  );
  assert.deepEqual([await attempts(me, w), await decided(c.id, after.id)], [[], 1]);
  assert.match(said, /a change could not be decided.*P0001/);
  assert.ok(!said.includes("SECRET"));
  assert.deepEqual(f.outbox.map((y) => y.id), [c.id], "the phone still has it");
  assert.deepEqual(results(await f.sync()), ["accepted"]);
  assert.equal((await attempts(me, w))[0]!.answers.why, "SECRET words");
});

test("a deadlock is nobody's fault: the change is tried again", { skip }, async () => {
  const w = await x.workbook("submit");
  const me = await x.person("deadlock");
  const f = await onPhone(me);
  const c = f.type(at(me, w), "why", "Second try");
  const name = `test_deadlock_${x.t.replace(/\W/g, "_")}`;
  await pg.query(`CREATE SEQUENCE public.${name}`);
  await pg.query(`CREATE FUNCTION public.${name}() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN IF NEW.id = '${c.id}' AND nextval('public.${name}') < 3 THEN RAISE EXCEPTION 'invented' USING ERRCODE = '40P01'; END IF; RETURN NEW; END $f$`);
  await pg.query(`CREATE TRIGGER ${name} BEFORE INSERT ON sync_mutations FOR EACH ROW EXECUTE FUNCTION public.${name}()`);
  try {
    assert.deepEqual(results(await f.sync()), ["accepted"]);
  } finally {
    await pg.query(`DROP TRIGGER ${name} ON sync_mutations`);
    await pg.query(`DROP FUNCTION public.${name}()`);
    await pg.query(`DROP SEQUENCE public.${name}`);
  }
  assert.deepEqual((await attempts(me, w)).map((a) => a.revision), [1]);
});

// ── whose ───────────────────────────────────────────────────────────────────

test("an id another person used, and an enrolment that is not hers: refused, nothing told, nothing written", { skip }, async () => {
  const w = await x.workbook("submit");
  const [a, b] = [await x.person("owner"), await x.person("stranger")];
  const [f, g] = [await onPhone(a), await onPhone(b)];
  const mine = f.type(at(a, w), "why", "OWNER words");
  const copy = await x.savedCopy(a, w, { why: "OWNER copy" });
  await f.sync();
  const note = f.note(at(a, w), "own-note", "OWNER note");
  await f.sync();
  const before = [await attempts(a, w), await notes(a, w), await copies(a, w)];

  const own = { enrolmentId: b.enrolment };
  const tries: { id: string; kind: string; [k: string]: unknown }[] = [
    { ...mine }, // her very change
    { ...mine, ...own }, // her id on a change of the stranger's
    { ...mine, id: randomUUID() }, // into her enrolment
    { ...mine, id: randomUUID(), enrolmentId: randomUUID() },
    { ...note, ...own, id: randomUUID(), base: 1, body: "Overwritten" }, // her note
    { id: randomUUID(), ...own, kind: "noteDelete", noteId: note.noteId, base: 1 },
    { id: randomUUID(), ...own, kind: "copyResolve", copyId: copy, erase: true },
  ];
  const { raw, body } = await api.sync(g.token, g.message(tries));
  assert.deepEqual(results(body), tries.map(() => "refused not_found"));
  for (const secret of ["OWNER", a.user, a.participant, w.assignment!]) assert.ok(!raw.includes(secret), secret);
  assert.deepEqual([await attempts(a, w), await notes(a, w), await copies(a, w)], before);
  assert.deepEqual([await attempts(b, w), await notes(b, w)], [[], []]);
  // Depending on her change is as depending on nothing: wait.
  const { base: _, ...on } = g.type(at(b, w), "why", "Mine");
  assert.deepEqual(results((await api.sync(g.token, g.message([{ ...on, base: {}, dependsOn: mine.id } as { id: string }]))).body), ["wait"]);
  assert.deepEqual((await pg.query("SELECT result FROM sync_mutations WHERE id = $1", [mine.id])).rows, [{ result: "accepted" }]);
});

test("the phone changes hands in the middle of a sync: nothing of hers becomes his, and hers can still be sent", { skip }, async () => {
  const w = await x.workbook("submit");
  const [a, b] = [await x.person("before"), await x.person("after")];
  const f = await onPhone(a);
  f.type(at(a, w), "why", "HERS");
  f.note(at(a, w), "own-note", "HERS");
  const late = f.message();
  const his = (await p.signedIn(b.user)).accessToken;
  // The message was made for her and leaves with his token, with her cursor and with one of his.
  const wrong = await api.sync(his, late);
  assert.deepEqual([wrong.body.full, results(wrong.body)], [true, ["refused too_old", "refused too_old"]]);
  assert.deepEqual(results((await api.sync(his, { ...late, cursor: wrong.body.cursor })).body), ["refused not_found", "refused not_found"]);
  assert.ok(!wrong.raw.includes("HERS"));
  assert.equal(await decided(...late.changes.map((c) => c.id)), 0);
  assert.deepEqual([await attempts(b, w), await notes(b, w), await copies(b, w)], [[], [], []]);
  assert.deepEqual(results(await f.sync()), ["accepted", "accepted"]);
  assert.equal((await attempts(a, w))[0]!.answers.why, "HERS");
});

// ── submitting ──────────────────────────────────────────────────────────────

test("a submission sends the draft its change left, once, also when the answer is lost", { skip }, async () => {
  for (const policy of ["submit", "approve"] as const) {
    const w = await x.workbook(policy);
    const me = await x.person(`send-${policy}`);
    await x.consent(me);
    const f = await onPhone(me);
    const here = at(me, w);
    f.type(here, "pick", ["yes"]);
    f.type(here, "why", "To be sent");
    f.submit(here);
    const m = f.message();
    assert.equal((await api.sync(f.token, m)).status, 200); // the answer is lost
    assert.deepEqual(results(await f.sync()), ["accepted", "accepted", "accepted"]);
    assert.deepEqual((await attempts(me, w)).map((a) => [a.status, a.answers]), [["submitted", { pick: ["yes"], why: "To be sent" }]]);
    assert.equal(f.record(here)!.work!.status, "submitted");
    const asked = await pg.query("SELECT 1 FROM approvals WHERE item_type = 'assignment_submission' AND submitted_by_user_id = $1", [me.user]);
    assert.equal(asked.rowCount, policy === "approve" ? 1 : 0);
    // A second submission of the same work is a new change; she has nothing to send any more.
    f.submit(here);
    assert.deepEqual(results(await f.sync()), ["refused already_submitted"]);
    // And what she still types goes to a saved copy.
    f.type(here, "why", "Typed after sending");
    assert.deepEqual(results(await f.sync()), ["conflict already_submitted"]);
    assert.deepEqual((await copies(me, w)).map((c) => [c.reason, c.payload]), [["second_submission", { why: "Typed after sending" }]]);
  }
});

test("a submission whose change was not accepted is refused; one whose change is unknown waits", { skip }, async () => {
  const w = await x.workbook("submit");
  const other = await x.workbook("submit");
  const me = await x.person("depends");
  await x.consent(me);
  const [f, g] = [await onPhone(me), await onPhone(me)];
  const here = at(me, w);
  g.type(here, "pick", ["yes"]);
  g.type(here, "why", "From the other phone");
  await g.sync();

  // Conflict: the server has something else than she saw.
  f.type(here, "why", "From this phone");
  f.submit(here);
  assert.deepEqual(results(await f.sync()), ["conflict revision_conflict", "refused depends_failed"]);
  assert.deepEqual((await attempts(me, w)).map((a) => [a.status, a.answers.why]), [["draft", "From the other phone"]]);
  assert.deepEqual((await copies(me, w)).map((c) => c.payload), [{ why: "From this phone" }]);

  // Refused: an answer that cannot be one.
  const bad = f.type(here, "pick", ["maybe"]);
  f.submit(here);
  assert.deepEqual(results(await f.sync()), ["refused invalid_answers", "refused depends_failed"]);
  assert.deepEqual(f.kept.map((k) => k.change.id).includes(bad.id), true, "the phone keeps what the server did not");

  // A change of another activity, or one that is no answer, is nothing to submit by.
  const elsewhere = f.type(at(me, other), "why", "Elsewhere");
  const ticked = f.tick(here, "start");
  await f.sync();
  const { base: _, ...submit } = f.submit(here);
  f.outbox = [];
  const with_ = (dependsOn: string) => ({ ...submit, id: randomUUID(), dependsOn });
  assert.deepEqual(results((await api.sync(f.token, f.message([with_(elsewhere.id), with_(ticked.id), { ...submit, id: randomUUID() } as { id: string }]))).body), ["refused depends_failed", "refused depends_failed", "refused invalid_answers"]);

  // Unknown: it waits, is not written down, and goes through once the change is there.
  const c = f.type(here, "why", "The last word");
  const s = f.submit(here);
  assert.deepEqual(results((await api.sync(f.token, f.message([s, c]))).body), ["wait", "accepted"], "the wrong order");
  assert.equal(await decided(s.id), 0);
  assert.deepEqual(results(await f.sync()), ["accepted", "accepted"]);
  assert.deepEqual((await attempts(me, w)).map((a) => [a.status, a.answers.why]), [["submitted", "The last word"]]);
});

test("a submission names what she saw: work that moved on since is not sent", { skip }, async () => {
  const w = await x.workbook("submit");
  const me = await x.person("moved-on");
  await x.consent(me);
  const f = await onPhone(me);
  const here = at(me, w);
  f.type(here, "pick", ["yes"]);
  f.type(here, "why", "As she saw it");
  await f.sync();
  await onWeb(me, w, { why: "Changed on the website" });
  f.submit(here); // she has not seen that
  assert.deepEqual(results(await f.sync()), ["refused revision_conflict"]);
  assert.equal((await attempts(me, w))[0]!.status, "draft");
  f.submit(here); // now she has
  assert.deepEqual(results(await f.sync()), ["accepted"]);

  // The same between a change and its submission, when they arrive apart.
  const w2 = await x.workbook("submit");
  const there = at(me, w2);
  await f.sync();
  f.type(there, "pick", ["no"]);
  const last = f.type(there, "why", "Mine");
  const s = f.submit(there);
  await f.sync(f.outbox.filter((c) => c !== s));
  assert.equal(s.dependsOn, last.id);
  await onWeb(me, w2, { why: "Later, on the website" });
  assert.deepEqual(results(await f.sync()), ["refused revision_conflict"]);
});

test("text of another phone that she never saw is not handed in, whichever change came before", { skip }, async () => {
  const w = await x.workbook("submit");
  const w2 = await x.workbook("submit");
  const me = await x.person("unseen");
  await x.consent(me);
  const [f, g] = [await onPhone(me), await onPhone(me)];
  for (const here of [at(me, w), at(me, w2)]) {
    f.type(here, "pick", ["yes"]);
    f.type(here, "why", "First words");
  }
  await f.sync();
  await g.sync();
  for (const here of [at(me, w), at(me, w2)]) g.type(here, "why", "Half a sentence on the other phone and");
  await g.sync();

  // She changed the same question too: hers is a saved copy, and the change after it was accepted.
  const lost = at(me, w);
  f.type(lost, "why", "From this phone");
  f.type(lost, "pick", ["no"]);
  f.submit(lost);
  // She changed another question only: nothing is lost, and still her screen showed something else.
  const merged = at(me, w2);
  f.type(merged, "pick", ["no"]);
  f.submit(merged);
  assert.deepEqual(results(await f.sync()), ["conflict revision_conflict", "accepted", "refused revision_conflict", "accepted", "refused revision_conflict"]);

  for (const [here, work] of [[lost, w], [merged, w2]] as const) {
    assert.deepEqual((await attempts(me, work)).map((a) => [a.status, a.answers.why]), [["draft", "Half a sentence on the other phone and"]]);
    f.submit(here); // the page shows it now
    assert.deepEqual(results(await f.sync()), ["accepted"]);
    assert.deepEqual((await attempts(me, work)).map((a) => [a.status, a.answers]), [["submitted", { pick: ["no"], why: "Half a sentence on the other phone and" }]]);
  }
});

// ── order, and two phones ───────────────────────────────────────────────────

test("a file added on the website is not handed in from a phone that did not list it", { skip }, async () => {
  const def = definition();
  def.parts[1]!.blocks.push({ id: "photo", type: "upload", label: { en: "Invented photo" } } as never);
  const activity = await x.activity("submit");
  const version = await x.version(activity, { definition: def });
  const w: Workbook = { activity, version, cohort: x.cohort, policy: "submit", ...(await x.release(activity, version, "submit")) };
  const me = await x.person("listed");
  await x.consent(me);
  const f = await onPhone(me);
  const here = at(me, w);
  f.type(here, "pick", ["yes"]);
  f.type(here, "why", "With a photo");
  await f.sync();
  const file = await x.f.row("files", { bucket: "documents", object_key: `t/${randomUUID()}`, mime_type: "application/pdf", kind: "attachment", status: "stored" });
  await pg.query(
    `INSERT INTO assignment_submission_files (submission_id, file_id) SELECT id, $3 FROM assignment_submissions WHERE enrolment_id = $1 AND assignment_id = $2`,
    [me.enrolment, w.assignment, file],
  );
  f.submit(here);
  assert.deepEqual(results(await f.sync()), ["refused revision_conflict"]);
  assert.equal((await attempts(me, w))[0]!.status, "draft");
  f.submit(here, [file]);
  assert.deepEqual(results(await f.sync()), ["accepted"]);
});

test("an older draft after a newer one: with its order it waits; without, both texts are kept", { skip }, async () => {
  const w = await x.workbook("submit");
  const me = await x.person("order");
  const f = await onPhone(me);
  const here = at(me, w);
  const [one, two, three] = [f.type(here, "why", "One"), f.type(here, "why", "One two"), f.type(here, "why", "One two three")];
  assert.deepEqual([two.dependsOn, three.dependsOn], [one.id, two.id]);
  assert.deepEqual(results((await api.sync(f.token, f.message([three, two]))).body), ["wait", "wait"]);
  assert.deepEqual(results(await f.sync([three, one, two])), ["wait", "accepted", "accepted"]);
  assert.deepEqual(results(await f.sync()), ["accepted"]);
  assert.deepEqual([(await attempts(me, w))[0]!.answers.why, await copies(me, w)], ["One two three", []]);

  const loose = { ...f.type(here, "why", "Newer"), base: { why: "Never on the server" } };
  const r = await f.sync([loose]);
  assert.deepEqual(results(r), ["conflict revision_conflict"]);
  assert.deepEqual([(await attempts(me, w))[0]!.answers.why, (await copies(me, w)).map((c) => c.payload)], ["One two three", [{ why: "Newer" }]]);
});

test("two phones, one answer: the first stays, the second is a saved copy; other questions are both saved", { skip }, async () => {
  const w = await x.workbook("submit");
  const me = await x.person("twophones");
  const [f, g] = [await onPhone(me), await onPhone(me)];
  const here = at(me, w);
  f.type(here, "why", "From the first");
  g.type(here, "why", "From the second");
  g.type(here, "pick", ["no"]);
  assert.deepEqual(results(await f.sync()), ["accepted"]);
  assert.deepEqual(results(await g.sync()), ["conflict revision_conflict", "accepted"]);
  assert.deepEqual((await attempts(me, w)).map((a) => a.answers), [{ why: "From the first", pick: ["no"] }]);
  assert.deepEqual([...g.copies.values()].map((c) => [c.payload, c.labels]), [[{ why: "From the second" }, { why: { en: "Say why" } }]]);
  await f.sync();
  assert.deepEqual(f.held(), g.held());
  // She chooses the other text, and is done with the copy.
  g.type(here, "why", "From the second");
  g.settle([...g.copies.values()][0]!);
  assert.deepEqual(results(await g.sync()), ["accepted", "accepted"]);
  assert.deepEqual([g.shown(here, "why"), g.copies.size], ["From the second", 0]);
});

test("a saved copy she puts back stays when her work did not take it", { skip }, async () => {
  const w = await x.workbook("submit");
  const me = await x.person("copy-back");
  const [f, g] = [await onPhone(me), await onPhone(me)];
  const here = at(me, w);
  g.type(here, "why", "Theirs");
  await g.sync();
  f.type(here, "why", "Precious");
  assert.deepEqual(results(await f.sync()), ["conflict revision_conflict"]);
  g.type(here, "why", "Theirs, longer");
  await g.sync();
  const [copy] = [...f.copies.values()];
  // The same words are in the open copy already, so the first answer is right that nothing is lost: the copy must stay.
  for (const erase of [true, false]) {
    f.settle(copy!, erase, f.type(here, "why", "Precious"));
    assert.deepEqual(results(await f.sync()), ["conflict revision_conflict", "refused depends_failed"]);
    assert.deepEqual((await copies(me, w)).map((c) => c.payload), [{ why: "Precious" }]);
    g.type(here, "why", `Longer still ${erase}`);
    await g.sync();
  }
  await f.sync();
  // Her change is refused in one message, and the settling would only go with the next.
  const refused = f.type(here, "why", "Precious");
  refused.answers.unknown = "x";
  f.settle(copy!, true, refused);
  assert.deepEqual(results(await f.sync([refused])), ["refused invalid_answers"]);
  await f.sync();
  assert.deepEqual((await copies(me, w)).map((c) => c.payload), [{ why: "Precious" }]);

  f.settle(copy!, true, f.type(here, "why", "Precious"));
  assert.deepEqual(results(await f.sync()), ["accepted", "accepted"]);
  assert.equal((await attempts(me, w))[0]!.answers.why, "Precious");
});

test("a note is deleted by its own id, also after a change of another note", { skip }, async () => {
  const [w, w2] = [await x.workbook("submit"), await x.workbook("submit")];
  const me = await x.person("two-notes");
  const f = await onPhone(me);
  f.note(at(me, w), "own-note", "To be deleted");
  await f.sync();
  const kept = f.note(at(me, w2), "own-note", "To be kept");
  f.deleteNote(at(me, w), "own-note").dependsOn = kept.id;
  assert.deepEqual(results(await f.sync()), ["accepted", "accepted"]);
  assert.equal(f.shownNote(at(me, w), "own-note"), null);
  assert.equal(f.shownNote(at(me, w2), "own-note")?.body, "To be kept");
});

test("two phones, one note", { skip }, async () => {
  const w = await confirmed();
  const me = await x.person("onenote");
  const [f, g] = [await onPhone(me), await onPhone(me)];
  const here = at(me, w);
  // Both begin a note for the same question: the first is the note.
  f.note(here, "own-note", "First");
  f.note(here, "own-note", "First, longer");
  g.note(here, "own-note", "Second");
  g.note(here, "own-note", "Second, longer");
  assert.deepEqual(results(await f.sync()), ["accepted", "accepted"], "the second rests on what the first left");
  assert.deepEqual(results(await g.sync()), ["conflict revision_conflict", "conflict revision_conflict"]);
  assert.deepEqual((await notes(me, w)).map((n) => [n.body, n.revision]), [["First, longer", 2]]);
  assert.deepEqual((await copies(me, w)).map((c) => c.payload), [{ body: "Second" }, { body: "Second, longer" }]);
  // Now both change the same one. What the second phone sends in two steps never overwrites what it has not seen.
  await f.sync();
  f.note(here, "own-note", "By the first");
  g.note(here, "own-note", "By the second");
  g.note(here, "own-note", "By the second, longer");
  await f.sync();
  assert.deepEqual(results(await g.sync()), ["conflict revision_conflict", "conflict revision_conflict"]);
  assert.equal((await notes(me, w))[0]!.body, "By the first");
  // One deletes it, the other writes on: the text is kept.
  await f.sync();
  f.deleteNote(here, "own-note");
  g.note(here, "own-note", "Still writing");
  await f.sync();
  assert.deepEqual(results(await g.sync()), ["conflict revision_conflict"]);
  assert.deepEqual([(await notes(me, w)).map((n) => n.deleted), g.notes.size], [[true], 0]);
  // The other way round: the deletion had not seen the new words.
  f.note(here, "own-note", "A new note");
  await f.sync();
  await g.sync();
  f.note(here, "own-note", "With more in it");
  await f.sync();
  g.deleteNote(here, "own-note");
  assert.deepEqual(results(await g.sync()), ["conflict revision_conflict"]);
  assert.equal(g.shownNote(here, "own-note")!.body, "With more in it");
  const kept = (await copies(me, w)).map((c) => c.payload.body);
  assert.deepEqual(kept, ["Second", "Second, longer", "By the second", "By the second, longer", "Still writing"]);
});

test("the same words on two phones are one note, and the second goes on with it", { skip }, async () => {
  const w = await confirmed();
  const me = await x.person("samenote");
  const [f, g] = [await onPhone(me), await onPhone(me)];
  const here = at(me, w);
  const first = f.note(here, "own-note", "The same");
  g.note(here, "own-note", "The same");
  g.note(here, "own-note", "The same and more");
  await f.sync();
  const r = await g.sync();
  assert.deepEqual(r.results.map((y) => [y.result, y.recordId, y.revision]), [["accepted", first.noteId, 1], ["accepted", first.noteId, 2]]);
  assert.deepEqual([(await notes(me, w)).map((n) => [n.id, n.body]), await copies(me, w)], [[[first.noteId, "The same and more"]], []]);
});

// ── the world changes in between ────────────────────────────────────────────

test("what is closed meanwhile takes nothing new, and the words are kept: by the server where it can, else by the phone", { skip }, async () => {
  const cases: [string, (who: Person, w: Workbook) => Promise<unknown>, string[], unknown[]][] = [
    ["the release is stopped", async (_, w) => (await releases()).stopRelease(web(), admin(), { releaseId: w.release }), ["conflict closed", "conflict closed", "refused depends_failed"], ["Offline", "Offline note"]],
    ["she has completed the programme", (who) => x.setStatus(who, "completed"), ["conflict enrolment_closed", "accepted", "refused depends_failed"], ["Offline"]], // her notes stay hers to write
    ["she is withdrawn", (who) => x.setStatus(who, "withdrawn"), ["refused enrolment_closed", "refused enrolment_closed", "refused depends_failed"], []],
  ];
  for (const [label, change, expected, kept] of cases) {
    const w = await x.workbook("submit");
    const me = await x.person(`closed${cases.findIndex((c) => c[0] === label)}`);
    await x.consent(me);
    const f = await onPhone(me);
    const here = at(me, w);
    f.type(here, "pick", ["yes"]);
    f.type(here, "why", "Before");
    await f.sync();
    const typed = f.type(here, "why", "Offline");
    const noted = f.note(here, "own-note", "Offline note");
    f.submit(here);
    await change(me, w);
    assert.deepEqual(results(await f.sync()), expected, label);
    assert.deepEqual((await attempts(me, w)).map((a) => [a.status, a.answers.why]), [["draft", "Before"]], label);
    assert.deepEqual((await copies(me, w)).map((c) => c.payload.why ?? c.payload.body), kept, label);
    assert.deepEqual(f.kept.filter((k) => k.change === typed || k.change === noted).length, kept.length ? 0 : 2, label);
    assert.deepEqual(f.held(), await fresh(f), label);
    // Clearing an answer that is not cleared loses nothing: she is told.
    f.type(here, "why", "");
    assert.equal(results(await f.sync())[0]!.split(" ")[1], expected[0]!.split(" ")[1], label);
  }
});

test("consent withdrawn while she was offline: her words are saved, the submission waits for her to consent", { skip }, async () => {
  const w = await x.workbook("submit");
  const me = await x.person("noconsent");
  const paper = await x.consent(me);
  const f = await onPhone(me);
  const here = at(me, w);
  f.type(here, "pick", ["yes"]);
  f.type(here, "why", "Offline");
  f.submit(here);
  await pg.query("UPDATE consent_documents SET status = 'withdrawn', withdrawn_at = now() WHERE id = $1", [paper]);
  assert.deepEqual(results(await f.sync()), ["accepted", "accepted", "refused no_consent"]);
  assert.deepEqual((await attempts(me, w)).map((a) => [a.status, a.answers.why]), [["draft", "Offline"]]);
  await x.consent(me);
  f.submit(here);
  assert.deepEqual(results(await f.sync()), ["accepted"]);
});

test("a first step made on the version the cohort had before starts that version", { skip }, async () => {
  const { useVersion } = await releases();
  for (const [i, kind] of (["answers", "resume", "note", "parts"] as const).entries()) {
    const w = await x.workbook("submit");
    const me = await x.person(`early${i}`);
    const f = await onPhone(me);
    const here = at(me, w);
    if (kind === "answers") f.type(here, "why", "On the old one");
    if (kind === "resume") f.begin(here);
    if (kind === "note") f.note(here, "own-note", "On the old one");
    if (kind === "parts") f.tick(here, "start");
    f.type(here, "pick", ["yes"]);
    const newer = await x.version(w.activity);
    assert.equal((await useVersion(web(), admin(), { releaseId: w.release, versionId: newer, apply: true })).ok, true);
    assert.deepEqual(results(await f.sync()), ["accepted", "accepted"], kind);
    assert.deepEqual([(await progress(me, w)).version, (await attempts(me, w)).map((a) => a.version), await copies(me, w)], [w.version, [w.version], []], kind);
    assert.equal(f.record(here)!.version!.id, w.version, "and it stays the version of her work");
  }

  // "Mark as done", as the only thing she did.
  const c = await confirmed();
  const me = await x.person("early-finish");
  const f = await onPhone(me);
  f.tick(at(me, c), "start", "seen", "think");
  f.finish(at(me, c));
  assert.equal((await useVersion(web(), admin(), { releaseId: c.release, versionId: await x.version(c.activity, { definition: quiet() }), apply: true })).ok, true);
  assert.deepEqual(results(await f.sync()), ["accepted", "accepted"]);
  assert.deepEqual([(await progress(me, c)).version, (await progress(me, c)).done], [c.version, true]);
});

test("any other version is not started: what she wrote is kept beside the one it was written on", { skip }, async () => {
  const { useVersion } = await releases();
  const w = await x.workbook("submit");
  const me = await x.person("otherversion");
  const f = await onPhone(me);
  const here = at(me, w);
  // Published, and never given to her cohort.
  const never = await x.version(w.activity);
  const c = { ...f.type(here, "why", "On a version nobody gave her"), versionId: never };
  assert.deepEqual(results(await f.sync([c])), ["conflict version_unknown"]);
  assert.deepEqual([await progress(me, w), (await copies(me, w)).map((y) => [y.reason, y.version])], [undefined, [["version_move", never]]]);
  // A version of no activity, or of another: the server cannot keep it.
  const other = await x.workbook("submit");
  for (const versionId of [randomUUID(), other.version]) {
    const d = { ...f.type(here, "why", "Nowhere"), versionId };
    assert.deepEqual(results(await f.sync([d])), ["refused version_unknown"]);
  }
  assert.equal((await useVersion(web(), admin(), { releaseId: w.release, versionId: never, apply: true })).ok, true);
  // Nor when her cohort did have another one before.
  const she = await x.person("otherversion2");
  const g = await onPhone(she);
  const e = { ...g.type(at(she, w), "why", "On a third one"), versionId: await x.version(w.activity) };
  assert.deepEqual(results(await g.sync([e])), ["conflict version_unknown"]);
  assert.deepEqual([await progress(she, w), await attempts(she, w)], [undefined, []]);
  // She has started on the newer one, on the website; the phone still wrote on the older one.
  await onWeb(me, { ...w, version: never }, { why: "On the website" });
  f.type(here, "why", "On the older one");
  f.note(here, "own-note", "On the older one");
  assert.deepEqual(results(await f.sync()), ["conflict version_unknown", "conflict version_unknown"]);
  assert.deepEqual((await attempts(me, w)).map((a) => [a.answers.why, a.version]), [["On the website", never]]);
  assert.deepEqual((await copies(me, w)).slice(1).map((y) => [y.payload, y.version]), [[{ why: "On the older one" }, w.version], [{ body: "On the older one" }, w.version]]);
});

test("a version her cohort never had open is not started, and a refused step starts none", { skip }, async () => {
  const { useVersion } = await releases();
  const moved = async (release: string, to: string) => assert.equal((await useVersion(web(), admin(), { releaseId: release, versionId: to, apply: true })).ok, true);
  const sends = async (who: Person, activity: string, versionId: string) => {
    const f = await onPhone(who);
    const c = { id: randomUUID(), enrolmentId: who.enrolment, activityId: activity, versionId, kind: "answers", answers: { why: "Mine" }, base: {} };
    const said = results(await f.sync([c]));
    return [said, (await pg.query("SELECT version_id FROM workbook_progress WHERE enrolment_id = $1 AND activity_id = $2", [who.enrolment, activity])).rows];
  };
  // Another cohort had it before; hers had the newer one from the start.
  const activity = await x.activity("submit");
  const [one, two] = [await x.version(activity), await x.version(activity)];
  const theirs = await x.release(activity, one, "submit", { cohort: await x.newCohort("sync-two") });
  await x.release(activity, two, "submit");
  await moved(theirs.release, two);
  assert.deepEqual(await sends(await x.person("othercohort"), activity, one), [["conflict version_unknown"], []]);
  // Replaced before anybody could open it.
  const early = await x.activity("submit");
  const [draft, shown] = [await x.version(early), await x.version(early)];
  const release = await x.release(early, draft, "submit", { opensAt: daysFromNow(2) });
  await moved(release.release, shown);
  await pg.query("UPDATE workbook_releases SET opens_at = now() WHERE id = $1", [release.release]);
  assert.deepEqual(await sends(await x.person("notopen"), early, draft), [["conflict version_unknown"], []]);
  // Nothing answered yet, so nothing is sent; and nothing has begun.
  const w = await x.workbook("submit");
  const me = await x.person("refusedstep");
  await x.consent(me);
  const f = await onPhone(me);
  f.submit(at(me, w));
  await moved(w.release, await x.version(w.activity));
  assert.equal((await f.sync()).results[0]!.result, "refused");
  assert.equal(await progress(me, w), undefined);
});

test("the phone lets go of words only for an open copy of hers, of this very question", { skip }, async () => {
  const words = { why: "Same words" };
  const other = await x.workbook("submit");
  const cases: [string, string, (me: Person, w: Workbook) => Promise<unknown>][] = [
    ["resolved", "refused", (me, w) => x.savedCopy(me, w, words, { resolved_at: new Date().toISOString() })],
    ["whose", "refused", async (_, w) => x.savedCopy(await x.person("copywhose2"), w, words)],
    ["note", "refused", (me, w) => x.savedCopy(me, w, words, { kind: "note", block_id: "own-note" })],
    ["activity", "refused", (me) => x.savedCopy(me, other, words)],
    ["none", "refused", async () => undefined],
    ["open", "conflict", (me, w) => x.savedCopy(me, w, words)],
  ];
  for (const [name, expected, copy] of cases) {
    const w = await x.workbook("submit");
    const me = await x.person(`copy${name}`);
    const f = await onPhone(me);
    f.type(at(me, w), "why", "Before"); // the question has an answer, and not this one
    await f.sync();
    await copy(me, w);
    await x.setStatus(me, "withdrawn");
    f.type(at(me, w), "why", words.why);
    assert.deepEqual(results(await f.sync()), [`${expected} enrolment_closed`], name);
  }
});

test("a submission rests on a change of its own enrolment", { skip }, async () => {
  const w = await x.workbook("submit");
  const me = await x.person("ownenrolment");
  await x.consent(me);
  const f = await onPhone(me);
  const here = at(me, w);
  f.type(here, "pick", ["yes"]);
  f.type(here, "why", "Mine");
  await f.sync();
  const { attempt, revision } = (await attempts(me, w))[0]!;
  // As a change of her earlier enrolment would be, with the same numbers.
  const before = randomUUID();
  await pg.query(`INSERT INTO sync_mutations (id, user_id, device_id, enrolment_id, record_id, kind, digest, result, attempt, revision) VALUES ($1, $2, $3, $4, $5, 'answers', '000', 'accepted', $6, $7)`, [before, me.user, f.deviceId, randomUUID(), w.activity, attempt, revision]);
  const { base: _, ...s } = f.submit(here) as Record<string, unknown> & { id: string };
  assert.deepEqual(results(await f.sync([{ ...s, dependsOn: before }])), ["refused depends_failed"]);
  assert.equal((await attempts(me, w))[0]!.status, "draft");
});

// ── sixty days ──────────────────────────────────────────────────────────────

test("a phone that has not read the server for 60 days reads first; then its words go through", { skip }, async () => {
  const [w, untouched] = [await x.workbook("submit"), await x.workbook("submit")];
  const me = await x.person("sixty");
  const f = await onPhone(me);
  const here = at(me, w);
  f.type(here, "why", "Decided long ago");
  await f.sync();
  const known = f.type(here, "pick", ["no"]);
  await api.sync(f.token, f.message()); // carried out; the answer is lost
  await onWeb(me, w, { why: "Newer on the website" });

  f.cursor = olderBy(f.cursor!, 59.99);
  assert.equal((await api.sync(f.token, f.message([]))).body.full, false, "a day less is not too old");
  f.cursor = olderBy(f.cursor!, 0.02);
  const typed = f.type(here, "why", "Written offline");
  const cleared = f.type(at(me, untouched), "why", "");
  const r = await f.sync();
  assert.deepEqual(r.results.map((y) => [y.id, y.result, y.error]), [[known.id, "accepted", undefined], [typed.id, "refused", "too_old"], [cleared.id, "refused", "too_old"]]);
  assert.equal(r.full, true);
  assert.equal(await decided(typed.id), 0, "not written down: the same change may come again");
  assert.deepEqual(f.outbox.map((c) => c.id), [typed.id]);
  assert.deepEqual(results(await f.sync()), ["conflict revision_conflict"], "what she wrote is not put over what she had not seen");
  assert.deepEqual([(await attempts(me, w))[0]!.answers.why, (await copies(me, w)).map((c) => c.payload)], ["Newer on the website", [{ why: "Written offline" }]]);

  // The same without any cursor.
  const g = new Phone(f.token);
  assert.deepEqual(results((await api.sync(g.token, g.message([{ ...typed, id: randomUUID() }]))).body), ["refused too_old"]);
});

// ── what is not a change ────────────────────────────────────────────────────

test("one change that cannot be read is refused and stops no other; a message that cannot be read is a 400", { skip }, async () => {
  const w = await x.workbook("submit");
  const me = await x.person("malformed");
  const f = await onPhone(me);
  const here = at(me, w);
  const good = f.type(here, "why", "Good");
  const bad = (more: Record<string, unknown>) => ({ ...good, id: randomUUID(), ...more });
  const { base: _, ...baseless } = good;
  const odd = [
    bad({ kind: "score" }), bad({ kind: undefined }), bad({ answers: "x" }), bad({ answers: { why: 3 } }), bad({ answers: { why: "a\u0000b" } }), bad({ answers: { why: "\ud800" } }),
    bad({ base: null }), { ...baseless, id: randomUUID() }, bad({ score: 5 }), bad({ enrolmentId: "x" }), bad({ versionId: null }), bad({ kind: "note", noteId: randomUUID(), blockId: "own-note", body: "x".repeat(10), base: -1 }),
  ];
  const r = await f.sync([...odd, good]);
  assert.deepEqual(results(r), [...odd.map(() => "refused invalid_answers"), "accepted"]);
  assert.equal(await decided(...odd.map((c) => c.id)), 0);

  const m = f.message([]);
  const many = Array.from({ length: 51 }, () => bad({}));
  for (const [label, body] of [
    ["51 changes", { ...m, changes: many }], ["no device", { ...m, deviceId: undefined }], ["an id that is none", { ...m, changes: [bad({ id: "x" })] }], ["a list", []], ["a person", { ...m, userId: me.user }], ["nothing", {}],
  ] as const) {
    const a = await api.sync(f.token, body);
    assert.deepEqual([a.status, a.error], [400, "invalid_request"], label);
  }
  assert.deepEqual(((a) => [a.status, a.error])(await api.sync(f.token, "{")), [400, "invalid_json"]);
  assert.deepEqual(((a) => [a.status, a.error])(await api.sync(f.token, { ...m, changes: [bad({ answers: { why: "x".repeat(1024 * 1024) } })] })), [413, "too_large"]);
  assert.equal(((a) => a.body.results.length)(await api.sync(f.token, { ...m, changes: many.slice(0, 50) })), 50);
});

test("ids in capitals are the same ids", { skip }, async () => {
  const w = await x.workbook("submit");
  const me = await x.person("capitals");
  const f = await onPhone(me);
  const c = f.type(at(me, w), "why", "Once");
  const loud = { ...c, id: c.id.toUpperCase(), enrolmentId: c.enrolmentId.toUpperCase(), activityId: c.activityId.toUpperCase(), versionId: c.versionId.toUpperCase() };
  assert.deepEqual((await f.sync([loud])).results.map((r) => [r.id, r.result]), [[c.id, "accepted"]]);
  assert.deepEqual(results(await f.sync([c])), ["accepted"]);
  assert.deepEqual((await attempts(me, w)).map((a) => a.revision), [1]);
});

// ── what is left behind ─────────────────────────────────────────────────────

test("her words are in her work and her copies, and nowhere else", { skip }, async () => {
  const w = await x.workbook("submit");
  const me = await x.person("private");
  await x.consent(me);
  const [f, g] = [await onPhone(me), await onPhone(me)];
  const here = at(me, w);
  const since = (await pg.query("SELECT now() AS at")).rows[0].at as Date;
  const said = await consoleOf(async () => {
    f.type(here, "pick", ["yes"]);
    f.type(here, "why", "PRIVATE one");
    f.note(here, "own-note", "PRIVATE two");
    await f.sync();
    g.type(here, "why", "PRIVATE three");
    g.note(here, "own-note", "PRIVATE four");
    g.type(here, "why", "PRIVATE five".repeat(2000)); // too long
    await g.sync();
    await f.sync();
    f.submit(here);
    assert.deepEqual(results(await f.sync()), ["accepted"]);
  });
  assert.equal(said, "");
  for (const table of ["sync_mutations", "audit_log", "notifications"]) {
    const { rows } = await pg.query(`SELECT count(*)::int AS n FROM ${table} r WHERE created_at >= $1 AND row_to_json(r)::text LIKE '%PRIVATE%'`, [since]);
    assert.equal(rows[0].n, 0, table);
  }
  const { rows } = await pg.query("SELECT DISTINCT device_id FROM sync_mutations WHERE user_id = $1 ORDER BY 1", [me.user]);
  assert.deepEqual(rows.map((r) => r.device_id), [f.deviceId, g.deviceId].sort());
});

test("the limit is each person's own; a database that is away is a 503 and changes nothing on the phone", { skip }, async () => {
  const w = await x.workbook("submit");
  const [me, other] = [await x.person("limit"), await x.person("limit2")];
  const [f, g] = [await onPhone(me), await onPhone(other)];
  await pg.query("UPDATE rate_limits SET count = 30 WHERE key = $1", [`app-sync:${me.user}`]);
  const r = await api.sync(f.token, f.message([]));
  assert.deepEqual([r.status, r.error], [429, "rate_limited"]);
  assert.equal((await g.sync([])).full, false);
  await pg.query("DELETE FROM rate_limits WHERE key = $1", [`app-sync:${me.user}`]);

  f.type(at(me, w), "why", "PRIVATE");
  const { db } = webRequire("@gml/db") as { db: { transaction: unknown } };
  const was = db.transaction;
  db.transaction = () => Promise.reject(new Error("Failed query: SELECT 1\nparams: PRIVATE", { cause: new Error("connection ended") }));
  let status = 0;
  const said = await consoleOf(async () => {
    status = (await api.sync(f.token, f.message())).status;
  }).finally(() => (db.transaction = was));
  assert.equal(status, 503);
  assert.ok(said.includes("connection ended") && !said.includes("PRIVATE"));
  assert.deepEqual(results(await f.sync()), ["accepted"]);
});
