// The phone app's own rules (apps/mobile/src/core), without a server: its
// database is a real SQLite, the network and the folders are the test's. All
// text is invented.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { clockNow, fakePhone, sqlite } from "./_mobile.ts";
import { Accounts } from "../../apps/mobile/src/core/account.ts";
import { Api, send, type Net, type Reply } from "../../apps/mobile/src/core/api.ts";
import { Downloads, PIECE_BYTES, RESERVE_BYTES, type Files } from "../../apps/mobile/src/core/downloads.ts";
import { BACKOFF_MS, Engine, nextDelay, type Outcome } from "../../apps/mobile/src/core/engine.ts";
import { EDIT_DELAY_MS, Runner } from "../../apps/mobile/src/core/runner.ts";
import { contact, locked, tick, until, type Moment } from "../../apps/mobile/src/core/offline.ts";
import { migrate, MIGRATIONS, UpgradeError } from "../../apps/mobile/src/core/sql.ts";
import { forKeeping, MAX_CHANGES, Store } from "../../apps/mobile/src/core/store.ts";
import { myNotes } from "../../apps/mobile/src/core/notes.ts";
import { changeFirst, may, moduleMedia, notReceived, onPhone, serverUrl, spaceByModule, start, statusOf, stepOf, stillThere, when } from "../../apps/mobile/src/core/words.ts";
import { SESSION_TYPES } from "../../packages/db/src/schema/rtt.ts";
import { LOCALES, translator } from "../../apps/mobile/src/i18n/index.ts";
import bo from "../../apps/mobile/src/i18n/bo.json";
import en from "../../apps/mobile/src/i18n/en.json";
import hi from "../../apps/mobile/src/i18n/hi.json";
import type { SyncRequest, SyncResponse } from "../../packages/shared/src/api-contracts/app/sync.ts";

// ── what a server would say ───────────────────────────────────────────────

const P = { enrolment: "e1", activity: "a1" };
const work = (over: object = {}) => ({ attempt: 0, status: null, revision: 0, answers: {}, submittedAt: null, feedback: null, progressRevision: 0, parts: [], resume: {}, startedAt: null, doneAt: null, files: [], ...over });
const activity = (over: object = {}) => ({ id: "a1", enrolmentId: "e1", title: { en: "Invented activity" }, mode: "work", version: { id: "v1", hash: "h1", media: [] }, work: work(), ...over }) as SyncResponse["activities"][number];
const answered = (over: Partial<SyncResponse> = {}): SyncResponse => ({
  serverTime: "2026-12-23T00:00:00.000Z",
  offlineUntil: "2027-01-06T00:00:00.000Z",
  results: [],
  cursor: "c1",
  full: false,
  enrolments: null,
  noteIds: null,
  copyIds: null,
  media: null,
  activities: [],
  notes: [],
  copies: [],
  ...over,
});
const AT: Moment = { wall: Date.parse("2026-12-23T00:00:00Z"), mono: 0, run: "one" };
const copy = (over: object = {}) => ({ id: "c-1", enrolmentId: "e1", activityId: "a1", blockId: null, kind: "answers", reason: "conflict", payload: { why: "the earlier words" }, createdAt: "2026-12-23T00:00:00.000Z", reviewed: true, labels: {}, options: {}, ...over }) as unknown as SyncResponse["copies"][number];
const media = (id: string, offlineAllowed: boolean, download: { bytes: number; sha256: string } | null = null) => ({ id, kind: "video", offlineAllowed, download });

function store(over: Partial<SyncResponse> = {}, newId: () => string = randomUUID) {
  const db = sqlite();
  migrate(db);
  const s = new Store(db, newId);
  s.take(answered({ activities: [activity()], ...over }), AT);
  return { db, s };
}
const changes = (s: Store) => s.waiting().map((r) => r.change);
const results = (s: Store, result: "accepted" | "conflict" | "refused" | "wait", error?: string) => s.message(new Date()).changes.map((c) => ({ id: (c as { id: string }).id, result, ...(error ? { error } : {}) }));

// ── the database ──────────────────────────────────────────────────────────

test("an upgrade keeps unsent work; one that fails, or a database of a newer app, changes nothing", () => {
  const { db, s } = store();
  s.type(P, "why", "not sent yet");
  const two = [...MIGRATIONS, "ALTER TABLE outbox ADD COLUMN later TEXT"];
  migrate(db, two);
  assert.equal(s.shown(P, "why"), "not sent yet");
  // The second statement of the step fails: the first is undone with it.
  assert.throws(() => migrate(db, [...two, "ALTER TABLE outbox ADD COLUMN half TEXT; CREATE TABLE records (x)"]), (e) => e instanceof UpgradeError && e.reason === "failed");
  assert.equal(db.all<{ user_version: number }>("PRAGMA user_version")[0]!.user_version, 2);
  assert.ok(!db.all<{ name: string }>("PRAGMA table_info(outbox)").some((c) => c.name === "half"));
  assert.throws(() => migrate(db), (e) => e instanceof UpgradeError && e.reason === "newer");
  assert.equal(s.shown(P, "why"), "not sent yet");
});

test("her edit and its queue entry are kept together or not at all", () => {
  let broken = false;
  const { s } = store({}, () => {
    if (broken) throw new Error("disk full");
    return randomUUID();
  });
  s.type(P, "why", "first");
  s.submit(P, s.screen(P));
  s.message(new Date(), 1); // her first words are on their way, so the next go into a change of their own
  broken = true;
  // Typing takes the queued submission back and adds that change: the second fails, so the first did not happen.
  let told = 0;
  s.subscribe(() => told++);
  assert.equal(s.type(P, "why", "second"), null);
  assert.equal(s.shown(P, "why"), "first");
  assert.equal(s.submitState(P), "queued");
  // And she is told, until the phone can keep things again.
  assert.deepEqual([s.full, told], [true, 1]);
  broken = false;
  s.type(P, "why", "third");
  assert.deepEqual([s.full, s.shown(P, "why")], [false, "third"]);
});

test("a full phone: reading goes on, nothing is sent that could not be marked, and she is told", async () => {
  const { db, s } = store();
  s.type(P, "why", "kept before the phone was full");
  let full = true;
  const sql = { ...db, exec: (q: string) => db.exec(q), all: db.all.bind(db), run: (q: string, ...v: never[]) => { if (full) throw new Error("database or disk is full"); db.run(q, ...v); } } as typeof db;
  const stuck = new Store(sql, randomUUID);
  assert.equal(locked(stuck.clock({ ...AT, wall: AT.wall + 60_000 })!), null, "the material is shown");
  assert.equal(stuck.shown(P, "why"), "kept before the phone was full");
  let asked = 0;
  const e = new Engine(stuck, { call: async (_m: string, path: string, m: SyncRequest) => (path === "sync" ? (asked++, { status: 200, body: answered({ results: m.changes.map((c) => ({ id: c.id, result: "accepted" })) as never }) }) : { status: 404, body: null }) } as unknown as Api, () => AT);
  assert.equal(await e.sync(), "storage");
  assert.deepEqual([asked, e.failures, stuck.full, e.sending], [0, 1, true, false]);
  full = false;
  assert.equal(await e.sync(), "done");
  assert.deepEqual([asked, e.failures, stuck.full], [1, 0, false]);
});

test("her words that lost are let go with the copy and with the note they belong to", () => {
  const { s } = store({ copies: [copy({ payload: { why: "first" } })] });
  s.type(P, "why", "first");
  s.note(P, "own-note", "private words");
  s.take(answered({ results: results(s, "conflict"), notes: [{ id: "n1", enrolmentId: "e1", activityId: "a1", blockId: "own-note", body: "the other phone's", revision: 2 }] as never }), AT);
  assert.deepEqual(s.lost(P), [["why", "first"], ["own-note", "private words"]]);
  s.settle(s.copies()[0]!);
  assert.deepEqual(s.lost(P), [["own-note", "private words"]]);
  s.deleteNote(P, "own-note");
  assert.deepEqual(s.lost(P), []);
});

// ── the queue ─────────────────────────────────────────────────────────────

test("typing stays one change until it is in a message; after that it is never edited", () => {
  const { s } = store({ activities: [activity({ work: work({ answers: { why: "server's" }, startedAt: "2026-12-01T00:00:00.000Z" }) })] });
  s.type(P, "why", "a");
  s.type(P, "why", "ab");
  assert.equal(changes(s).length, 1);
  assert.deepEqual((changes(s)[0] as { base: object }).base, { why: "server's" });
  const sent = s.message(new Date()).changes[0]!;
  s.type(P, "why", "abc");
  s.type(P, "why", "abcd");
  assert.equal(changes(s).length, 2);
  assert.deepEqual(changes(s)[0], sent);
  assert.deepEqual(changes(s)[1], { ...changes(s)[1]!, base: { why: "ab" }, dependsOn: (sent as { id: string }).id, answers: { why: "abcd" } });
  // The same value again is no change, and a half of a surrogate pair is not sent.
  assert.equal(s.type(P, "why", "abcd"), null);
  s.type(P, "why", "x\ud800y\u0000");
  assert.equal(s.shown(P, "why"), "xy");
});

test("a submission not yet sent is taken back by an edit; a sent one is not", () => {
  const { s } = store();
  s.type(P, "why", "one");
  s.submit(P, s.screen(P));
  assert.equal(s.submitState(P), "queued");
  assert.equal(s.submit(P, s.screen(P)), null, "one at a time");
  s.type(P, "why", "two");
  assert.equal(s.submitState(P), null);
  s.submit(P, s.screen(P));
  const submit = changes(s).at(-1) as { answers: object; dependsOn: string };
  assert.deepEqual(submit.answers, { why: "two" });
  assert.equal(submit.dependsOn, (changes(s).at(-2) as { id: string }).id);
  s.message(new Date());
  assert.equal(s.submitState(P), "sent");
  s.type(P, "why", "three");
  assert.equal(s.submitState(P), "sent");
});

test("refused: the phone keeps the text; a submission falls with it, and the copy it was to put back stays", () => {
  const { s } = store({ copies: [copy()] });
  s.useCopy(copy(), "instead");
  s.submit(P, s.screen(P));
  assert.deepEqual(changes(s).map((c) => c.kind), ["answers", "copyResolve", "submit"]);
  assert.equal(s.copies().length, 0, "dealt with, as far as she sees");
  const [first] = s.message(new Date(), 1).changes as { id: string }[];
  s.take(answered({ results: [{ id: first!.id, result: "refused", error: "closed" }] }), AT);
  assert.deepEqual(changes(s), []);
  assert.deepEqual(s.kept().map((r) => [r.change.kind, r.refused]), [["answers", "closed"], ["submit", "depends_failed"]]);
  assert.equal(s.copies().length, 1, "the copy is still there");
  s.dismiss(first!.id);
  assert.equal(s.kept().length, 1);
});

test("`id_used` is a refusal like any other: her words stay on the phone", () => {
  const { s } = store();
  s.type(P, "why", "words");
  s.take(answered({ results: results(s, "refused", "id_used") }), AT);
  assert.deepEqual(s.kept().map((r) => [(r.change as { answers: object }).answers, r.refused]), [[{ why: "words" }, "id_used"]]);
});

test("`wait` stays, `conflict` goes", () => {
  const { s } = store();
  s.type(P, "why", "words");
  s.take(answered({ results: results(s, "wait") }), AT);
  assert.equal(changes(s).length, 1);
  s.take(answered({ results: results(s, "conflict", "revision_conflict") }), AT);
  assert.equal(changes(s).length, 0);
  assert.equal(s.kept().length, 0);
});

test("too long ago: what the server has is let go, a submission is asked again, the rest is sent once more", () => {
  const { s } = store();
  s.type(P, "why", "there already");
  s.message(new Date());
  s.type(P, "other", "only here");
  s.submit(P, s.screen(P));
  const old = results(s, "conflict", "too_old");
  s.take(answered({ full: true, results: old, activities: [activity({ work: work({ answers: { why: "there already" }, startedAt: "2026-12-01T00:00:00.000Z" }) })] }), AT);
  assert.deepEqual(changes(s).map((c) => (c.kind === "answers" ? c.answers : c.kind)), [{ other: "only here" }]);
  assert.equal(changes(s)[0]!.dependsOn, undefined);
  assert.deepEqual(s.kept().map((r) => r.refused), ["too_old"]);
});

test("too long ago: a later answer stays when an earlier one for the same question has to be sent again", () => {
  const { s } = store();
  s.type(P, "why", "older, not on the server");
  s.message(new Date());
  s.type(P, "why", "newer, on the server");
  const old = results(s, "conflict", "too_old");
  s.take(answered({ full: true, results: old, activities: [activity({ work: work({ answers: { why: "newer, on the server" } }) })] }), AT);
  // Sending only the older one again would put it over the newer.
  assert.equal(changes(s).length, 2);
});

test("an answer that says everything replaces what the server said before, and never her queue", () => {
  const { s } = store({ notes: [{ id: "n1", enrolmentId: "e1", activityId: "a1", blockId: "b", body: "old note", revision: 1, updatedAt: "2026-12-23T00:00:00.000Z" }] });
  s.type(P, "why", "queued");
  s.take(answered({ full: true, activities: [], cursor: "c2" }), AT);
  assert.equal(s.notes().length, 0);
  assert.equal(s.activity(P), undefined);
  assert.equal(changes(s).length, 1);
  assert.equal(s.unsent(), 1);
  assert.equal(s.cursor(), "c2");
});

// ── the material ──────────────────────────────────────────────────────────

const reading = (id: string, mediaId: string | undefined, body: string) => ({ id, type: "reading", ...(mediaId ? { mediaId } : {}), sections: [{ title: { en: "Invented" }, body: { en: body } }] });
const version = (over: object = {}) =>
  ({
    id: "v1",
    hash: "h1",
    definition: { parts: [{ id: "p", blocks: [reading("r1", "keep", "text that may be kept"), reading("r2", "online", "text for online only"), reading("r3", undefined, "text of the activity")] }] },
    media: [
      { id: "keep", kind: "article", title: "t", attribution: null, available: true, licence: null, offlineAllowed: true, captions: null, chapters: null, transcript: null },
      { id: "online", kind: "article", title: "t", attribution: null, available: true, licence: null, offlineAllowed: false, captions: { en: [{ start: 0, end: 1, text: "cue for online only" }] }, chapters: null, transcript: { en: "transcript for online only" } },
    ],
    ...over,
  }) as unknown as Parameters<typeof forKeeping>[0];
const onDisk = (db: ReturnType<typeof sqlite>) => JSON.stringify(["records", "content_versions", "outbox", "meta"].map((t) => db.all(`SELECT * FROM ${t}`)));

test("what may not be kept is never written to the phone, and goes when rights end", () => {
  const { db, s } = store({ media: [media("keep", true), media("online", false)] });
  s.putContent(version());
  const disk = onDisk(db);
  assert.ok(disk.includes("text that may be kept") && disk.includes("text of the activity"));
  for (const secret of ["text for online only", "cue for online only", "transcript for online only"]) assert.ok(!disk.includes(secret), secret);
  assert.ok(s.content(P));
  // Rights end: the next answer says so, before anything new is fetched.
  s.take(answered({ media: [media("keep", false), media("online", false)] }), AT);
  assert.ok(!onDisk(db).includes("text that may be kept"));
  assert.ok(onDisk(db).includes("text of the activity"));
});

test("an activity is fetched once for each version and hash, also when two versions have the same hash", () => {
  const { s } = store({ activities: [activity(), activity({ id: "a2", version: { id: "v2", hash: "h1", media: [] } })] });
  assert.deepEqual(s.missingContent().map((m) => m.versionId), ["v1", "v2"]);
  s.putContent(version());
  s.putContent(version({ id: "v2" }));
  assert.deepEqual(s.missingContent(), []);
  assert.equal(s.content(P)!.id, "v1");
  assert.equal(s.content({ enrolment: "e1", activity: "a2" })!.id, "v2");
  // Not the one the last sync named: not kept.
  s.putContent(version({ hash: "h-old" }));
  assert.equal(s.content(P)!.hash, "h1");
  // A new state of the same version: the old copy serves until it is fetched.
  s.take(answered({ activities: [activity({ version: { id: "v1", hash: "h2", media: [] } })] }), AT);
  assert.equal(s.content(P)!.hash, "h1");
  s.putContent(version({ hash: "h2" }));
  assert.equal(s.content(P)!.hash, "h2");
});

// ── the offline period ────────────────────────────────────────────────────

test("content locks when the server's time span is over, and when the clock is turned back; her writing does not", () => {
  const day = 86_400_000;
  const at = (days: number, mono = days, run = "one"): Moment => ({ wall: AT.wall + days * day, mono: mono * day, run });
  const c = contact("2026-12-23T00:00:00.000Z", "2027-01-06T00:00:00.000Z", at(0));
  assert.equal(locked(tick(c, at(13))), null);
  assert.equal(locked(tick(c, at(15))), "expired");
  // The wall clock held still while the app runs does not stop the time.
  assert.equal(locked(tick(c, { wall: AT.wall, mono: 15 * day, run: "one" })), "expired");
  assert.equal(locked(tick(tick(c, at(10)), at(9))), "clock");
  assert.equal(locked(tick(c, { wall: AT.wall - 60_000, mono: 0, run: "two" })), null, "a small correction");
  // Turned back and forth does not give time again.
  assert.equal(locked(tick(tick(c, at(13)), at(14.5, 0, "two"))), "expired");
  assert.equal(until(c), AT.wall + 14 * day);

  const { s } = store();
  s.type(P, "why", "mine");
  assert.equal(locked(s.clock(at(20))!), "expired");
  assert.equal(s.shown(P, "why"), "mine");
  s.take(answered(), at(20));
  assert.equal(locked(s.clock(at(20))!), null, "contact opens it again");
});

// ── the words ─────────────────────────────────────────────────────────────

test("GML has not received it until the server says so", () => {
  const { s } = store();
  const say = (now: Partial<{ online: boolean; sending: boolean; blocked: boolean }> = {}) => statusOf(s, P, { online: true, sending: false, blocked: false, ...now });
  assert.equal(say(), null);
  s.type(P, "why", "words");
  assert.equal(say(), "saved");
  assert.equal(say({ online: false }), "waiting");
  assert.equal(say({ blocked: true }), "action");
  s.submit(P, s.screen(P));
  assert.equal(say(), "ready");
  assert.equal(say({ online: false }), "ready");
  s.message(new Date());
  assert.equal(say({ sending: true }), "sending");
  assert.equal(say(), "ready", "the answer was lost: not received as far as the phone knows");
  const all = results(s, "accepted");
  s.take(answered({ results: all, activities: [activity({ work: work({ status: "submitted", revision: 1, submittedAt: "2026-12-23T10:40:00.000Z" }) })] }), AT);
  assert.equal(say(), "received");
  s.take(answered({ activities: [activity({ work: work({ status: "draft", revision: 1, startedAt: "2026-12-01T00:00:00.000Z" }) })] }), AT);
  assert.equal(say(), "synced");
  s.type(P, "why", "more");
  s.take(answered({ results: results(s, "refused", "closed") }), AT);
  assert.equal(say(), "action");
});

test("Start is told as a change of its own, and only then is the work open for writing", () => {
  const of = (state: string, over: object = {}) => store({ activities: [activity({ state: state as never, donePolicy: "submit", ...over })] }).s;
  const s = of("not_started");
  assert.deepEqual(may(s, P), { queued: null, notStarted: true, editing: false, answering: false, noting: false });
  start(s, P, "think");
  assert.deepEqual(changes(s).map((c) => c.kind), ["resume"]);
  assert.deepEqual(may(s, P), { queued: null, notStarted: false, editing: true, answering: true, noting: true });

  s.submit(P, {});
  assert.equal(may(s, P).editing, true, "not sent yet: an edit takes it back");
  s.message(new Date());
  assert.deepEqual([may(s, P).queued, may(s, P).editing], ["sent", false]);

  for (const state of ["in_progress", "ready", "changes_requested", "exempt"]) assert.equal(may(of(state), P).editing, true, state);
  for (const state of ["submitted", "waiting", "done", "rejected", "closed"]) assert.equal(may(of(state), P).editing, false, state);
  assert.equal(may(of("exempt", { work: work({ submittedAt: "2026-12-23T00:00:00.000Z" }) }), P).editing, false);
  assert.deepEqual(may(of("in_progress", { donePolicy: "confirm" }), P), { queued: null, notStarted: false, editing: true, answering: false, noting: true });
  assert.deepEqual(may(of("in_progress", { mode: "read" }), P), { queued: null, notStarted: false, editing: false, answering: false, noting: false });
});

test("the words of plan F9, in every language the same keys and places", () => {
  assert.equal(en["status.saved"], "Saved on this device");
  assert.equal(en["status.waiting"], "Waiting for internet");
  assert.equal(en["status.ready"], "Ready to send. GML has not received it yet");
  assert.equal(en["status.sending"], "Sending…");
  assert.equal(en["status.synced"], "Saved and synced");
  assert.equal(translator("en")("status.received", { date: when("2026-01-12T16:10:00", en.months.split(",")) }), "Submission received, 12 January, 4:10 pm");
  assert.equal(en["status.action"], "Action needed");
  assert.equal(translator("en")("content.downloading", { percent: 40 }), "Downloading 40%");
  assert.deepEqual([en["content.available"], en["content.paused"], en["content.expired"], en["content.update"]], ["Available offline", "Paused", "Download expired", "Update available"]);
  const places = (s: string) => [...s.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort();
  for (const [name, other] of Object.entries({ hi, bo })) {
    for (const [k, v] of Object.entries(other)) {
      assert.ok(k in en, `${name} has ${k}, which en does not`);
      assert.deepEqual(places(v as string), places((en as Record<string, string>)[k]!), `${name} ${k}`);
    }
  }
  assert.deepEqual(Object.keys(hi), Object.keys(en), "Hindi is whole");
  for (const type of SESSION_TYPES) for (const texts of [en, hi, bo]) assert.ok((texts as Record<string, string>)[`word.${type}`], `a session of type ${type} has a word`);
  assert.equal(translator("bo")("learning.first"), en["learning.first"], "what Tibetan lacks is shown in English");
  assert.equal(LOCALES.length, 3);
});

test("a development build talks to this computer only, a released one only over https", () => {
  assert.equal(serverUrl(undefined, true), "http://localhost:3000");
  assert.equal(serverUrl("http://10.0.2.2:3100/", true), "http://10.0.2.2:3100");
  for (const no of ["https://lms.example.org", "http://192.168.1.4:3000", "http://localhost.example.org", "http://localhost:3000@example.org"]) assert.throws(() => serverUrl(no, true), no);
  assert.equal(serverUrl("https://lms.example.org", false), "https://lms.example.org");
  for (const no of [undefined, "http://lms.example.org", "https://user@lms.example.org", "https://lms.example.org/path"]) assert.throws(() => serverUrl(no, false), String(no));
});

// ── the API client ────────────────────────────────────────────────────────

const json = (status: number, body: unknown) => ({ status, text: async () => JSON.stringify(body) });
const session = (n: number) => ({ accessToken: `access-${n}`, refreshToken: `refresh-${n}`, expiresAt: 0, user: { id: "u1" } });
/** A server with one session that rotates, and one route that wants the newest access token. */
function server(over: { route?: () => ReturnType<typeof json>; refresh?: () => ReturnType<typeof json> } = {}) {
  const log: string[] = [];
  let n = 1;
  let kept = "refresh-1";
  const net: Net = async (url, init) => {
    await new Promise((r) => setTimeout(r, 1));
    if (url.endsWith("/session") && init.method === "POST") {
      const { refreshToken } = JSON.parse(init.body!);
      log.push(`renew ${refreshToken}`);
      if (over.refresh) return over.refresh();
      if (refreshToken !== `refresh-${n}`) return json(401, { error: "unauthenticated" });
      return json(200, session(++n));
    }
    log.push(`call ${init.headers.authorization}`);
    if (over.route) return over.route();
    return init.headers.authorization === `Bearer access-${n}` ? json(200, { ok: true }) : json(401, { error: "unauthenticated" });
  };
  const tokens = { read: () => kept, keep: (t: string) => void (log.push(`keep ${t}`), (kept = t)) };
  return { net, tokens, log, age: () => n++, kept: () => kept };
}

test("one renewal at a time, and the new refresh token is kept before it is used", async () => {
  const s = server();
  const api = new Api("http://app.test", s.net, s.tokens, "access-old");
  const [a, b] = await Promise.all([api.call("GET", "bootstrap"), api.call("GET", "bootstrap")]);
  assert.deepEqual([a.status, b.status], [200, 200]);
  assert.equal(s.log.filter((l) => l.startsWith("renew")).length, 1);
  assert.ok(s.log.indexOf("keep refresh-2") < s.log.indexOf("call Bearer access-2"));
});

test("401 after a renewal asks her to sign in; a switched-off account is said to be one", async () => {
  const still = server({ route: () => json(401, { error: "unauthenticated" }) });
  assert.equal((await new Api("http://app.test", still.net, still.tokens, "x").call("GET", "bootstrap")).auth, "signin");
  assert.equal(still.log.filter((l) => l.startsWith("renew")).length, 1, "not again and again");
  const off = server({ refresh: () => json(403, { error: "inactive" }) });
  assert.equal((await new Api("http://app.test", off.net, off.tokens).call("GET", "bootstrap")).auth, "locked");
  const gone = server({ refresh: () => json(401, { error: "invalid_credentials" }) });
  assert.equal((await new Api("http://app.test", gone.net, gone.tokens).call("GET", "bootstrap")).auth, "signin");
  const down = server({ refresh: () => json(503, { error: "unavailable" }) });
  const r: Reply = await new Api("http://app.test", down.net, down.tokens).call("GET", "bootstrap");
  assert.deepEqual([r.status, r.auth], [503, undefined]);
  const tooOld = server({ route: () => json(426, { error: "update_required" }) });
  assert.equal((await new Api("http://app.test", tooOld.net, tooOld.tokens).call("GET", "bootstrap")).auth, "update");
  const old = server({ route: () => json(403, { error: "password_change_required" }) });
  assert.equal((await new Api("http://app.test", old.net, old.tokens).call("GET", "bootstrap")).auth, "password");
  const other = server({ route: () => json(403, { error: "offline_not_allowed" }) });
  assert.equal((await new Api("http://app.test", other.net, other.tokens).call("GET", "media/x/download")).auth, undefined);
});

test("the phone waits its own time and no longer, and takes only JSON for an answer", async () => {
  let aborted = false;
  const never: Net = (_u, init) => new Promise(() => init.signal.addEventListener("abort", () => (aborted = true)));
  assert.deepEqual(await send("http://app.test", never, "GET", "bootstrap", undefined, "t", 20), { status: 0, body: null });
  assert.ok(aborted);
  const portal: Net = async () => ({ status: 200, text: async () => "<html>sign in to this wifi</html>" });
  assert.equal((await send("http://app.test", portal, "GET", "bootstrap", undefined, "t")).status, 0);
});

// ── the engine ────────────────────────────────────────────────────────────

/** A sync route that takes what it is sent, unless `refuse` says otherwise. */
function syncServer(refuse: (m: SyncRequest, n: number) => ReturnType<typeof json> | "lost" | null = () => null) {
  const messages: SyncRequest[] = [];
  const net: Net = async (url, init) => {
    if (url.endsWith("/session")) return json(200, session(2));
    if (url.includes("/versions/")) return json(404, { error: "not_found" });
    const m = JSON.parse(init.body!) as SyncRequest;
    messages.push(structuredClone(m));
    const no = refuse(m, messages.length);
    if (no === "lost") throw new Error("lost");
    return no ?? json(200, answered({ results: m.changes.map((c) => ({ id: (c as { id: string }).id, result: "accepted" })) }));
  };
  const api = new Api("http://app.test", net, { read: () => "refresh-1", keep: () => {} }, "access-1");
  return { messages, api };
}
const four = () => {
  const { s } = store();
  for (const q of ["a", "b", "c", "d"]) s.type(P, q, "words");
  return s;
};
const idsOf = (m: SyncRequest) => m.changes.map((c) => (c as { id: string }).id);

test("a lost answer: the same changes go again with the same ids", async () => {
  const s = four();
  const net = syncServer((_m, n) => (n === 1 ? "lost" : null));
  const engine = new Engine(s, net.api, clockNow);
  assert.equal(await engine.sync(), "offline");
  assert.equal(engine.failures, 1);
  assert.equal(await engine.sync(), "done");
  assert.deepEqual(idsOf(net.messages[1]!), idsOf(net.messages[0]!));
  assert.equal(engine.failures, 0);
  assert.deepEqual(changes(s), []);
});

test("too large: fewer changes at a time, until all are there", async () => {
  const s = four();
  const net = syncServer((m) => (m.changes.length > 1 ? json(413, { error: "too_large" }) : null));
  assert.equal(await new Engine(s, net.api, clockNow).sync(), "done");
  assert.deepEqual(changes(s), []);
  assert.ok(net.messages.some((m) => m.changes.length === 1));
});

test("an answer that arrives after the account was left is thrown away", async () => {
  const s = four();
  let engine: Engine;
  const net = syncServer(() => (engine.stop(), null));
  engine = new Engine(s, net.api, clockNow);
  await engine.sync();
  assert.equal(changes(s).length, 4);
});

test("of a message in which nothing was decided, only what was tried goes behind the others", async () => {
  const { s } = store();
  for (const block of ["a", "b", "c"]) s.note(P, block, "words");
  const ids = changes(s).map((c) => c.id);
  // The first took all the server's time and failed: nobody has looked at the rest.
  const net = syncServer((m, n) =>
    json(200, answered({ results: m.changes.map((c, i) => ({ id: (c as { id: string }).id, ...(n > 1 ? { result: "accepted" as const } : { result: "wait" as const, ...(i ? { error: "not_tried" } : {}) }) })) })),
  );
  assert.equal(await new Engine(s, net.api, clockNow).sync(), "done");
  assert.deepEqual(net.messages.map(idsOf), [ids, ids.slice(1)]);
  assert.deepEqual(changes(s).map((c) => c.id), [ids[0]]);
});

test("asked while it is under way, it is done once more", async () => {
  const s = four();
  let engine: Engine;
  const net = syncServer((_m, n) => {
    if (n === 1) void engine.sync();
    return null;
  });
  engine = new Engine(s, net.api, clockNow);
  assert.equal(await engine.sync(), "done");
  assert.equal(net.messages.length, 2);
});

test("a submission names the files its check page listed, and no others", () => {
  const { s } = store();
  s.type(P, "why", "words");
  s.submit(P, s.screen(P), ["file-2", "file-1"]);
  assert.deepEqual((changes(s).at(-1) as { files: string[] }).files, ["file-2", "file-1"]);
});

test("a refused submission opens the check page again, and once it is sent she stays at the end", () => {
  const { s } = store({ activities: [activity({ state: "ready", donePolicy: "submit", work: work({ resume: { part: "think" }, startedAt: "2026-12-01T00:00:00.000Z" }) })] });
  const steps = ["start", "think", "check"];
  assert.equal(stepOf(s, P, steps, null), 1, "where she was");
  assert.equal(stepOf(s, P, steps, "start"), 0, "where she went");
  assert.equal(stepOf(s, P, steps, "gone"), 0);
  // Sent: she may not answer now, so there is no check step. She does not fall back to the first part.
  assert.equal(stepOf(s, P, ["start", "think"], "check"), 1);
  s.submit(P, {});
  s.take(answered({ results: results(s, "refused", "revision_conflict") }), AT);
  assert.equal(stepOf(s, P, steps, null), 2);
  // The last part asks nothing: the check view is on it.
  assert.equal(stepOf(s, P, ["start", "think"], null), 1);
  assert.equal(stepOf(s, P, steps, "start"), 0, "she is not pulled away from where she went");
});

test("work sent back is submitted again only after an answer has changed", () => {
  const sentBack = activity({ state: "changes_requested", donePolicy: "approve", work: work({ attempt: 1, status: "changes_requested", answers: { why: "as sent", pick: ["a", "b"] } }) });
  const { s } = store({ activities: [sentBack] });
  assert.equal(changeFirst(s, P), true);
  s.type(P, "why", "better");
  assert.equal(changeFirst(s, P), false);
  s.type(P, "why", "as sent");
  s.type(P, "pick", ["b", "a"]);
  assert.equal(changeFirst(s, P), true, "back to what was sent");
  assert.equal(changeFirst(store({ activities: [activity({ state: "ready" })] }).s, P), false);
});

test("on a new attempt she is told that the files of the earlier one stay there", () => {
  const again = (attempt: number, status: "draft" | "changes_requested") => store({ activities: [activity({ work: work({ attempt, status }) })] }).s.again(P);
  assert.deepEqual([again(1, "draft"), again(1, "changes_requested"), again(2, "draft")], [false, true, true]);
  assert.equal(store({ activities: [activity()] }).s.again(P), false, "nothing begun");
});

test("where the activity cannot be shown, what she wrote there and GML has not received stays readable", () => {
  const { s } = store({ activities: [activity(), activity({ id: "a2" })] });
  const other = { enrolment: "e1", activity: "a2" };
  s.type(P, "why", "refused words");
  s.take(answered({ results: results(s, "refused", "closed") }), AT);
  s.type(P, "why", "waiting words");
  s.note(P, "n", "waiting note");
  s.position(P, { part: "think" });
  s.note(other, "n", "another activity");
  const kinds = (rows: ReturnType<typeof notReceived>) => rows.map((r) => [r.change.kind, r.refused]);
  assert.deepEqual(kinds(notReceived(s, P, false)), [["answers", "closed"]], "on the activity's own screen the rest is in its fields");
  assert.deepEqual(kinds(notReceived(s, P, true)), [["answers", "closed"], ["answers", null], ["note", null]]);
  assert.equal(notReceived(s, null, true).length, 4);
});

test("a refused submission is not repeated above the boxes that still hold the same answers", () => {
  const { s } = store({ activities: [activity({ state: "ready", work: work({ answers: { why: "mine", pick: ["a", "b"] } }) })] });
  s.submit(P, { why: "mine", pick: ["b", "a"] });
  s.take(answered({ results: results(s, "refused", "consent") }), AT);
  const row = () => notReceived(s, P, false).find((r) => r.change.kind === "submit")!;
  assert.equal(stillThere(s, P, row()), true);
  s.type(P, "why", "better");
  assert.equal(stillThere(s, P, row()), false, "what she had submitted is now nowhere else on the screen");
  s.type(P, "why", "mine");
  s.note(P, "n", "refused note");
  s.take(answered({ results: results(s, "refused", "closed") }), AT);
  assert.equal(stillThere(s, P, notReceived(s, P, false).find((r) => r.change.kind === "note")!), false);
});

test("My notes: each note once, as it stands with what is still on its way, also of an activity that is not on the phone", () => {
  const definition = { reviewed: [], parts: [{ id: "one", blocks: [{ id: "n", type: "note", label: { en: "Invented question" } }] }] };
  const held = (id: string, blockId: string, body: string, over: object = {}) => ({ id, enrolmentId: "e1", activityId: "a1", blockId, body, revision: 1, updatedAt: "2026-12-23T00:00:00.000Z", ...over });
  const { s } = store({ activities: [activity()], notes: [held("n1", "n", "old"), held("n2", "gone", "deleted here"), held("n3", "m", "of an earlier programme", { enrolmentId: "e0", activityId: "a0" })] as never });
  s.putContent({ id: "v1", hash: "h1", definition, media: [] } as never);
  s.note(P, "n", "changed here");
  s.deleteNote(P, "gone");
  s.note(P, "new", "written without internet");
  assert.deepEqual(
    myNotes(s).map((n) => [n.place.activity, n.title?.en, n.label?.en, n.body]),
    [
      ["a1", "Invented activity", "Invented question", "changed here"],
      ["a1", "Invented activity", undefined, "written without internet"],
      ["a0", undefined, undefined, "of an earlier programme"],
    ],
  );
});

test("the space her downloaded videos take is told for each module", () => {
  const unit = (id: string, activities: string[]) => ({ id, code: id, title: { en: `Invented ${id}` }, reviewed: [], outcomes: [], counts: null, activities });
  const { s } = store({
    enrolments: [{ id: "e1", programmeName: "Invented", cohortLabel: "A", status: "active", workbook: { current: true, next: null, added: [], modules: [unit("m1", ["a1", "a2"]), unit("m2", ["a3"]), unit("m3", [])] } }] as never,
    activities: [["a1", ["v1", "v2"]], ["a2", ["v1"]], ["a3", ["v3"]]].map(([id, media]) => activity({ id, version: { id: `of-${id as string}`, hash: "h", media } })),
  });
  const file = (mediaId: string, bytes: number, done = true) => s.putFile({ mediaId, bytes, sha256: "x", done, paused: false, error: null });
  assert.deepEqual(spaceByModule(s), []);
  file("v1", 100);
  file("v2", 20);
  file("v3", 5, false);
  assert.deepEqual(spaceByModule(s).map((m) => [m.title.en, m.bytes]), [["Invented m1", 120]], "counted once, and only what is whole");
  file("v3", 5);
  assert.deepEqual(spaceByModule(s).map((m) => [m.title.en, m.bytes]), [["Invented m1", 120], ["Invented m2", 5]]);
});

/** A server that cannot decide the changes `stuck` names, ever. */
function stuckServer(stuck: (c: { kind: string; blockId?: string }) => boolean) {
  const messages: SyncRequest[] = [];
  const net: Net = async (url, init) => {
    if (url.includes("/versions/")) return json(404, { error: "not_found" });
    const m = JSON.parse(init.body!) as SyncRequest;
    messages.push(structuredClone(m));
    const results = (m.changes as { id: string; kind: string; blockId?: string }[]).map((c) => ({ id: c.id, result: stuck(c) ? "wait" : "accepted" }) as const);
    return json(200, answered({ results }));
  };
  return { messages, api: new Api("http://app.test", net, { read: () => "refresh-1", keep: () => {} }, "access-1") };
}

test("changes the server cannot decide do not hold back what does not depend on them, past one message", async () => {
  const { s } = store();
  // Her words, then more of them while the first are on their way: the second change rests on the first.
  s.type(P, "why", "one");
  s.message(new Date(), 1);
  s.type(P, "why", "two");
  for (let i = 0; i < MAX_CHANGES + 5; i++) s.note(P, `stuck-${i}`, "words");
  for (let i = 0; i < 3; i++) s.note(P, `free-${i}`, "words");
  // The server never says anything about "why"; its dependant is said to wait, as the server does.
  const net = stuckServer((c) => c.kind === "answers" || Boolean(c.blockId?.startsWith("stuck-")));
  const engine = new Engine(s, net.api, clockNow);
  assert.equal(await engine.sync(), "done");
  const left = changes(s) as { kind: string; blockId?: string }[];
  assert.ok(!left.some((c) => c.blockId?.startsWith("free-")), "sent and taken");
  assert.equal(left.length, MAX_CHANGES + 7, "nothing else is lost");
  assert.ok(net.messages.length <= 4, String(net.messages.length));
  // The next run asks for them again, oldest first.
  const before = net.messages.length;
  await engine.sync();
  assert.deepEqual(idsOf(net.messages[before]!), idsOf(net.messages[0]!));
});

test("after the server's time was up the rest goes at once, in the same order", async () => {
  const s = four();
  const net = syncServer((m) => json(200, answered({ results: m.changes.map((c, i) => ({ id: (c as { id: string }).id, ...(i ? { result: "wait" as const, error: "not_tried" } : { result: "accepted" as const }) })) })));
  const ids = changes(s).map((c) => c.id);
  assert.equal(await new Engine(s, net.api, clockNow).sync(), "done");
  assert.deepEqual(net.messages.map(idsOf), [ids, ids.slice(1), ids.slice(2), ids.slice(3)]);
});

test("after a failure it waits longer each time, and as long as the server asks", () => {
  assert.equal(nextDelay(1, 0, () => 0.5), BACKOFF_MS[0]);
  assert.equal(nextDelay(99, 0, () => 0.5), BACKOFF_MS.at(-1));
  assert.ok(nextDelay(2, 0, () => 0) < BACKOFF_MS[1] && nextDelay(2, 0, () => 1) > BACKOFF_MS[1]);
  assert.equal(nextDelay(1, 60_000), 60_000);
});

// ── when it syncs ─────────────────────────────────────────────────────────

function runner(outcomes: Outcome[]) {
  const ran: number[] = [];
  const marks = new Map<string, unknown>();
  let online = true;
  const engine = { failures: 0, retryAfterMs: 0, sync: async () => {
    ran.push(Date.now());
    const out = outcomes.shift() ?? "done";
    engine.failures = out === "done" ? 0 : engine.failures + 1;
    return out;
  } };
  const r = new Runner(engine, { setting: <T>(k: string) => marks.get(k) as T | undefined, set: (k: string, v: unknown) => void marks.set(k, v) }, () => online);
  return { r, ran, marks, engine, network: (on: boolean) => (online = on) };
}

test("it syncs soon after she writes, and after a failure waits longer however much she writes", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const settled = () => new Promise((r) => setImmediate(r));
  const k = runner(["offline", "offline"]);
  k.r.edited();
  k.r.edited();
  t.mock.timers.tick(EDIT_DELAY_MS - 1);
  assert.equal(k.ran.length, 0);
  t.mock.timers.tick(1);
  await settled();
  assert.equal(k.ran.length, 1);
  // Failed: what she writes now does not bring the next try forward, so what is in a message stays small.
  for (let i = 0; i < 20; i++) k.r.edited();
  t.mock.timers.tick(BACKOFF_MS[0] * 0.8 - 1);
  assert.equal(k.ran.length, 1);
  t.mock.timers.tick(BACKOFF_MS[0]);
  await settled();
  assert.equal(k.ran.length, 2);
  // The network is back, or she asks: at once.
  await k.r.now();
  assert.equal(k.ran.length, 3);
  k.r.stop();
});

test("what may not be kept goes after every try, and a try that breaks is followed by another", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const settled = () => new Promise((r) => setImmediate(r));
  let after = 0;
  let done = 0;
  const outcomes: Outcome[] = ["storage", "later", "done"];
  const engine = { failures: 1, retryAfterMs: 0, sync: async () => outcomes.shift()! };
  const r = new Runner(engine, { setting: () => undefined, set: () => {} }, () => true, () => after++, () => done++);
  assert.equal(await r.now(), "storage");
  assert.deepEqual([outcomes.length, after, done], [2, 1, 0]);
  t.mock.timers.tick(BACKOFF_MS[0] * 1.2);
  await settled();
  assert.deepEqual([outcomes.length, after, done], [1, 2, 0]);
  t.mock.timers.tick(BACKOFF_MS[0] * 1.2);
  await settled();
  assert.deepEqual([outcomes.length, after, done], [0, 3, 1]);
  r.stop();
});

test("with no network nothing is tried; when she must sign in it stops until she does, and a switched-off account is remembered", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const k = runner(["locked"]);
  k.network(false);
  assert.equal(await k.r.now(), "offline");
  assert.equal(k.ran.length, 0, "nothing of the queue is put into a message");
  k.network(true);
  assert.equal(await k.r.now(), "locked");
  assert.equal(k.r.blocked, "locked");
  k.r.edited();
  t.mock.timers.tick(10_000_000);
  assert.equal(k.ran.length, 1);
  assert.equal(runner([]).r.blocked, null);
  assert.equal(new Runner(k.engine, { setting: <T>(n: string) => k.marks.get(n) as T | undefined, set: () => {} }, () => true).blocked, "locked", "also after the app was started again");
  await k.r.now();
  assert.equal(k.r.blocked, null);
  k.r.stop();
  await k.r.now();
  assert.equal(k.ran.length, 2, "stopped for good");
});

// ── accounts on one phone ─────────────────────────────────────────────────

function school() {
  const phone = fakePhone();
  const log: string[] = [];
  let online = true;
  const net: Net = async (url, init) => {
    if (!online) throw new Error("no network");
    const body = init.body ? JSON.parse(init.body) : {};
    log.push(`${init.method} ${url.split("/v1/")[1]} ${body.email ?? body.refreshToken ?? body.deviceId ?? ""}`.trim());
    if (url.endsWith("/session") && init.method === "POST") {
      const name = body.email ? body.email.split("@")[0] : body.refreshToken.split(".")[0];
      if (body.password === "wrong") return json(401, { error: "invalid_credentials" });
      return json(200, { accessToken: `${name}.access`, refreshToken: `${name}.${randomUUID()}`, expiresAt: 0, user: { id: name, name, email: `${name}@example.invalid`, role: "teacher" } });
    }
    return json(200, { ok: true });
  };
  const deps = { base: "http://app.test", net, secrets: phone.store, local: phone.local, moment: clockNow, newId: randomUUID };
  const accounts = new Accounts(deps);
  const writes = () => {
    const s = accounts.current()!.store;
    s.take(answered({ activities: [activity()] }), AT);
    s.type(P, "why", "her own words");
  };
  return { phone, log, deps, accounts, writes, network: (on: boolean) => (online = on) };
}

test("another account on the phone sees nothing of the first", async () => {
  const k = school();
  assert.deepEqual(await k.accounts.signIn("asha@example.invalid", "right"), { ok: true });
  k.writes();
  assert.deepEqual(await k.accounts.signIn("bina@example.invalid", "right"), { ok: true });
  const b = k.accounts.current()!;
  assert.equal(b.user.id, "bina");
  assert.equal(b.store.activities().length + b.store.waiting().length, 0);
  // Asha was locked: her session is forgotten, her work is not.
  assert.equal(k.phone.secrets.get("rt.asha"), undefined);
  assert.notEqual(k.phone.secrets.get("key.asha"), k.phone.secrets.get("key.bina"));
  await k.accounts.signIn("asha@example.invalid", "right");
  assert.equal(k.accounts.current()!.store.shown(P, "why"), "her own words");
});

test("sign out: the session and the registration end at the server; unsent work stays locked, or is removed when she says so", async () => {
  const k = school();
  await k.accounts.signIn("asha@example.invalid", "right");
  k.writes();
  await k.accounts.signOut(false);
  assert.deepEqual(k.log.slice(-3).map((l) => l.split(" ").slice(0, 2).join(" ")), ["POST session", "DELETE devices", "DELETE session"]);
  assert.equal(k.accounts.current(), null);
  assert.equal(k.phone.secrets.get("rt.asha"), undefined);
  assert.ok(k.phone.databases.has("asha"), "her work is still here");
  await k.accounts.signIn("asha@example.invalid", "right");
  assert.equal(k.accounts.current()!.store.shown(P, "why"), "her own words");
  await k.accounts.signOut(true);
  assert.ok(!k.phone.databases.has("asha") && !k.phone.secrets.has("key.asha") && !k.phone.secrets.has("user.asha"));
});

test("with nothing unsent her data goes at sign-out; without a network she is signed out all the same", async () => {
  const k = school();
  await k.accounts.signIn("asha@example.invalid", "right");
  k.accounts.current()!.store.take(answered({ activities: [activity()] }), AT);
  k.network(false);
  await k.accounts.signOut(false);
  assert.equal(k.accounts.current(), null);
  assert.ok(!k.phone.databases.has("asha"));
  assert.equal(k.phone.secrets.get("rt.asha"), undefined);
});

test("the app started again opens the same account; a renewal that ends after she left keeps nothing", async () => {
  const k = school();
  await k.accounts.signIn("asha@example.invalid", "right");
  k.writes();
  const again = new Accounts(k.deps);
  assert.equal(again.current()!.store.shown(P, "why"), "her own words");
  const renewing = again.current()!.api.renew();
  await again.signIn("bina@example.invalid", "right");
  await renewing;
  assert.equal(k.phone.secrets.get("rt.asha"), undefined);
});

test("an app that was deleted and installed again belongs to nobody, also where the secure store has outlived it", async () => {
  const k = school();
  await k.accounts.signIn("asha@example.invalid", "right");
  k.phone.databases.clear();
  assert.equal(new Accounts(k.deps).current(), null);
  assert.deepEqual([...k.phone.secrets.keys()], ["key.asha"], "her token too");
});

test("a wrong password says so; saved work that cannot be opened is not touched", async () => {
  const k = school();
  assert.deepEqual(await k.accounts.signIn("asha@example.invalid", "wrong"), { ok: false, error: "invalid_credentials", retryAfterMs: undefined });
  await k.accounts.signIn("asha@example.invalid", "right");
  k.writes();
  await k.accounts.signOut(false);
  k.phone.secrets.set("key.asha", "not the key");
  const r = await k.accounts.signIn("asha@example.invalid", "right");
  assert.deepEqual(r, { ok: false, error: "storage", userId: "asha" });
  assert.ok(k.phone.databases.has("asha"));
  assert.equal(k.accounts.current(), null);
  k.accounts.forget("asha");
  assert.deepEqual(await k.accounts.signIn("asha@example.invalid", "right"), { ok: true });
});

// ── downloads ─────────────────────────────────────────────────────────────

const video = Buffer.alloc(PIECE_BYTES * 2 + 100, 7);
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

function downloads(over: { free?: number; wifi?: boolean; link?: (n: number) => Reply | null; piece?: (from: number, url: string) => { status: number; bytes: Uint8Array } | null; bytes?: Buffer } = {}) {
  const whole = over.bytes ?? video;
  const disk = new Map<string, Buffer>();
  const files: Files = {
    free: () => over.free ?? 10 * RESERVE_BYTES,
    size: (n) => disk.get(n)?.length ?? 0,
    append: (n, b) => void disk.set(n, Buffer.concat([disk.get(n) ?? Buffer.alloc(0), b])),
    sha256: async (n) => sha(disk.get(n)!),
    rename: (from, to) => void (disk.set(to, disk.get(from)!), disk.delete(from)),
    remove: (n) => void disk.delete(n),
  };
  const { s } = store({ media: [media("m1", true, { bytes: video.length, sha256: sha(video) })] });
  const asked: string[] = [];
  let links = 0;
  const api = {
    call: async (_m: string, path: string): Promise<Reply> => {
      asked.push(path);
      return over.link?.(++links) ?? { status: 200, body: { url: `https://files.invalid/${++links}`, expiresAt: "", bytes: video.length, sha256: sha(video) } };
    },
  } as unknown as Api;
  const d: Downloads = new Downloads(
    s,
    api,
    files,
    async (url, from, to) => {
      asked.push(`${url} ${from}`);
      return over.piece?.(from, url) ?? { status: 206, bytes: whole.subarray(from, to + 1) };
    },
    async () => over.wifi ?? true,
  );
  return { d, s, disk, asked };
}

test("a video is fetched in pieces and counts only when its checksum is right", async () => {
  const k = downloads();
  assert.deepEqual(k.d.state("m1"), { is: "none" });
  await k.d.start("m1");
  assert.deepEqual(k.d.state("m1"), { is: "done" });
  assert.equal(k.d.ready("m1"), "m1.mp4");
  assert.ok(k.disk.get("m1.mp4")!.equals(video) && !k.disk.has("m1.part"));
  const bad = downloads({ bytes: Buffer.alloc(video.length, 8) });
  await bad.d.start("m1");
  assert.deepEqual(bad.d.state("m1"), { is: "failed", error: "checksum" });
  assert.equal(bad.d.ready("m1"), null);
  assert.equal(bad.disk.size, 0);
});

test("paused, it goes on from where it was; an ended link is replaced once", async () => {
  let k: ReturnType<typeof downloads>;
  k = downloads({ piece: (from) => (from === PIECE_BYTES && k.asked.filter((a) => a.includes("/download")).length === 1 ? (k.d.pause("m1"), { status: 206, bytes: video.subarray(from, from + PIECE_BYTES) }) : null) });
  await k.d.start("m1");
  assert.deepEqual(k.d.state("m1"), { is: "paused" });
  assert.equal(k.disk.get("m1.part")!.length, PIECE_BYTES, "what came after she paused is not written");
  await k.d.start("m1");
  assert.deepEqual(k.d.state("m1"), { is: "done" });
  assert.equal(k.asked.filter((a) => a.startsWith("https://")).map((a) => a.split(" ")[1]).join(), `0,${PIECE_BYTES},${PIECE_BYTES},${2 * PIECE_BYTES}`);

  const old = downloads({ piece: (from, url) => (from === PIECE_BYTES && url.endsWith("/1") ? { status: 400, bytes: new Uint8Array() } : null) });
  await old.d.start("m1");
  assert.deepEqual(old.d.state("m1"), { is: "done" });
  assert.equal(old.asked.filter((a) => a.includes("/download")).length, 2);
  const never = downloads({ piece: () => ({ status: 403, bytes: new Uint8Array() }) });
  await never.d.start("m1");
  assert.deepEqual(never.d.state("m1"), { is: "failed", error: "network" });
  assert.equal(never.asked.filter((a) => a.includes("/download")).length, 2);
});

test("not without room for her writing, and not on mobile data unless she chose so", async () => {
  const full = downloads({ free: RESERVE_BYTES + video.length - 1 });
  await full.d.start("m1");
  assert.deepEqual(full.d.state("m1"), { is: "failed", error: "no_space" });
  assert.deepEqual(full.asked, []);
  const mobile = downloads({ wifi: false });
  await mobile.d.start("m1");
  assert.deepEqual(mobile.d.state("m1"), { is: "failed", error: "wifi" });
  mobile.s.set("wifiOnly", false);
  await mobile.d.start("m1");
  assert.deepEqual(mobile.d.state("m1"), { is: "done" });
});

test("a download broken off by the network or waiting for Wi-Fi goes on by itself; a paused or failed one does not", async () => {
  let fail = true;
  const k = downloads({ piece: () => (fail ? { status: 500, bytes: new Uint8Array() } : null) });
  await k.d.start("m1");
  fail = false;
  await k.d.resume();
  assert.deepEqual(k.d.state("m1"), { is: "done" });
  const paused = downloads();
  paused.s.putFile({ mediaId: "m1", bytes: video.length, sha256: sha(video), done: false, paused: true, error: null });
  await paused.d.resume();
  assert.deepEqual(paused.d.state("m1"), { is: "paused" });
  paused.s.putFile({ mediaId: "m1", bytes: video.length, sha256: sha(video), done: false, paused: false, error: "checksum" });
  await paused.d.resume();
  assert.deepEqual(paused.d.state("m1"), { is: "failed", error: "checksum" });
});

test("rights ended, online only, not ready yet, a newer file, and leaving the account", async () => {
  const k = downloads();
  await k.d.start("m1");
  k.s.take(answered({ media: [media("m1", true, { bytes: 5, sha256: "f".repeat(64) })] }), AT);
  assert.deepEqual(k.d.state("m1"), { is: "update" });
  assert.equal(k.d.ready("m1"), "m1.mp4", "the older one still plays");
  k.s.take(answered({ media: [media("m1", false)] }), AT);
  k.d.reconcile();
  assert.deepEqual(k.d.state("m1"), { is: "none" });
  assert.equal(k.disk.size, 0);

  const ended = downloads({ link: () => ({ status: 403, body: { error: "withdrawn" } }) });
  await ended.d.start("m1");
  assert.deepEqual(ended.d.state("m1"), { is: "none" });
  const later = downloads({ link: () => ({ status: 409, body: { error: "not_ready" } }) });
  await later.d.start("m1");
  assert.deepEqual(later.d.state("m1"), { is: "failed", error: "not_ready" });

  let out: ReturnType<typeof downloads>;
  out = downloads({ piece: () => (out.d.stop(), null) });
  await out.d.start("m1");
  assert.equal(out.disk.size, 0, "nothing is written after she left");

  // Signed out while one of the queue is fetched: the database is closed, and it is not asked again.
  const closed = downloads({ piece: () => (closed.d.stop(), (closed.s.file = () => assert.fail("database is closed")), null) });
  closed.s.putFile({ mediaId: "m1", bytes: video.length, sha256: sha(video), done: false, paused: false, error: null });
  await closed.d.resume();
});

// ── a whole module ────────────────────────────────────────────────────────

type Item = { id: string; kind?: "video" | "file"; bytes: Buffer; served?: Buffer; allowed?: boolean; ready?: boolean };
const bytesOf = (n: number, size = PIECE_BYTES + 10) => Buffer.alloc(size, n);
const item = (id: string, n: number, over: Partial<Item> = {}): Item => ({ id, bytes: bytesOf(n), ...over });
const picture = (id: string, n: number) => item(id, n, { kind: "file", bytes: bytesOf(n, 700) });

/**
 * Several things to keep. `at` is told each question to the network before it is answered: it may stop the app or take
 * something away, and may answer for the network. The disk and the database outlive the app.
 */
function shelf(items: Item[], at: (n: number, what: string) => "cut" | "ended" | "refused" | "busy" | void = () => {}) {
  const disk = new Map<string, Buffer>();
  const room = { free: () => 10 * RESERVE_BYTES };
  const files: Files = {
    free: () => room.free(),
    size: (name) => disk.get(name)?.length ?? 0,
    append(name, b) {
      disk.set(name, Buffer.concat([disk.get(name) ?? Buffer.alloc(0), b]));
      assert.ok(room.free() >= RESERVE_BYTES, "a download never takes the room kept for her writing");
    },
    sha256: async (name) => sha(disk.get(name)!),
    rename: (from, to) => void (disk.set(to, disk.get(from)!), disk.delete(from)),
    remove: (name) => void disk.delete(name),
  };
  const { s } = store({
    media: items.map((i) => ({ id: i.id, kind: i.kind ?? "video", offlineAllowed: i.allowed !== false, download: i.allowed === false || i.ready === false ? null : { bytes: i.bytes.length, sha256: sha(i.bytes) } })),
  });
  const asked: string[] = [];
  let n = 0;
  let waiting = 0;
  let most = 0;
  const ask = async <T>(what: string, answer: (happens: string | void) => T): Promise<T> => {
    asked.push(what);
    most = Math.max(most, ++waiting);
    await new Promise((r) => setImmediate(r));
    const happens = at(++n, what);
    waiting--;
    return answer(happens);
  };
  const of = (id: string) => items.find((i) => i.id === id)!;
  const refusal = (happens: string | void): Reply | null =>
    happens === "cut" ? { status: 0, body: null } : happens === "refused" ? { status: 403, body: { error: "offline_not_allowed" } } : happens === "busy" ? { status: 503, body: { error: "unavailable" } } : null;
  const api = {
    call: (_m: string, path: string) =>
      ask<Reply>(path, (happens) => {
        const i = of(path.split("/")[1]!);
        return refusal(happens) ?? { status: 200, body: { url: `https://files.invalid/${i.id}`, expiresAt: "", bytes: i.bytes.length, sha256: sha(i.bytes) } };
      }),
    bytes: (path: string) =>
      ask<Reply>(path, (happens) => {
        const i = of(path.split("/")[1]!);
        return refusal(happens) ?? { status: 200, body: new Uint8Array(i.served ?? i.bytes) };
      }),
  } as unknown as Api;
  const fetchRange = (url: string, from: number, to: number) =>
    ask(`${url} ${from}`, (happens) => {
      const i = of(url.split("/").at(-1)!);
      if (happens === "cut") throw new Error("cut");
      return happens === "ended" ? { status: 400, bytes: new Uint8Array() } : { status: 206, bytes: (i.served ?? i.bytes).subarray(from, to + 1) };
    });
  const app = () => new Downloads(s, api, files, fetchRange, async () => true);
  const ids = items.map((i) => i.id);
  /** Each one there, byte for byte, and no half file beside it. */
  const whole = (...which: string[]) => {
    for (const id of which) {
      const name = `${id}.${of(id).kind === "file" ? "img" : "mp4"}`;
      assert.ok(disk.get(name)?.equals(of(id).bytes), `${id} is whole`);
      assert.ok(!disk.has(`${id}.part`), `${id} has no half file`);
    }
  };
  return { d: app(), again: app, s, disk, files, room, asked, ids, whole, most: () => most };
}
const statesOf = (d: Downloads, ids: string[]) => ids.map((id) => d.state(id).is);

test("a whole module: the size of what is missing first, then one after the other; what may not be kept is neither counted nor asked for", async () => {
  const k = shelf([item("v1", 1), item("no", 2, { allowed: false }), item("v2", 3), picture("p1", 4), item("later", 5, { ready: false })]);
  assert.deepEqual(k.d.missing(k.ids), { ids: ["v1", "v2", "p1"], bytes: 2 * (PIECE_BYTES + 10) + 700 });
  const run = k.d.all(k.ids);
  assert.deepEqual(statesOf(k.d, ["v1", "v2", "p1"]), ["downloading", "queued", "queued"]);
  assert.equal(k.d.waiting(k.ids), true);
  k.s.putFile({ mediaId: "later", bytes: 1, sha256: "x", done: false, paused: false, error: null });
  assert.equal(k.d.waiting(["later", "no"]), false, "what the server does not give now is not waited for");
  k.s.dropFile("later");
  await run;
  assert.deepEqual(statesOf(k.d, k.ids), ["done", "none", "done", "done", "none"]);
  k.whole("v1", "v2", "p1");
  assert.equal(k.most(), 1);
  assert.deepEqual(k.asked, ["media/v1/download", "https://files.invalid/v1 0", `https://files.invalid/v1 ${PIECE_BYTES}`, "media/v2/download", "https://files.invalid/v2 0", `https://files.invalid/v2 ${PIECE_BYTES}`, "media/p1/file?keep=1"], "in the order of the module");
  assert.ok(!k.asked.some((a) => a.includes("/no") || a.includes("later")));
  assert.deepEqual(k.d.missing(k.ids), { ids: [], bytes: 0 });
  assert.equal(k.d.ready("p1"), "p1.img");
  k.d.remove("p1");
  assert.ok(!k.disk.has("p1.img"));
});

test("stop, and go on from where it was", async () => {
  let k: ReturnType<typeof shelf>;
  let stop = true;
  k = shelf([item("v1", 1), item("v2", 2), item("v3", 3)], (_n, what) => {
    if (stop && what === `https://files.invalid/v2 ${PIECE_BYTES}`) ((stop = false), k.d.halt(k.ids));
  });
  await k.d.all(k.ids);
  assert.deepEqual(statesOf(k.d, k.ids), ["done", "paused", "paused"]);
  assert.deepEqual(k.d.missing(k.ids), { ids: ["v2", "v3"], bytes: 10 + PIECE_BYTES + 10 });
  await k.d.resume();
  assert.deepEqual(statesOf(k.d, k.ids), ["done", "paused", "paused"], "what she stopped does not go on by itself");
  await k.d.all(k.ids);
  k.whole("v1", "v2", "v3");
  assert.equal(k.asked.filter((a) => a === "https://files.invalid/v2 0").length, 1);
});

test("stopped and at once gone on, while the old answer is still on its way", async () => {
  let k: ReturnType<typeof shelf>;
  let gone: Promise<void> | undefined;
  k = shelf([item("v1", 1), item("v2", 2)], (_n, what) => {
    if (!gone && what === "https://files.invalid/v1 0") (k.d.halt(k.ids), (gone = k.d.all(k.ids)));
  });
  await k.d.all(k.ids);
  await gone;
  k.whole("v1", "v2");
});

test("the network cut at every step, and the app killed at every step: it goes on, and no file is wrong", async () => {
  const things = () => [item("v1", 1), picture("p1", 2), item("v2", 3)];
  const clean = shelf(things());
  await clean.d.all(clean.ids);
  const steps = clean.asked.length;
  assert.equal(steps, 7);
  for (let at = 1; at <= steps; at++) {
    const cut = shelf(things(), (n) => (n === at ? "cut" : undefined));
    await cut.d.all(cut.ids);
    assert.equal(cut.ids.filter((id) => cut.d.state(id).is === "failed").length, 1, `cut at ${at}: one failed, the others went on`);
    await cut.d.resume();
    cut.whole("v1", "p1", "v2");

    let k: ReturnType<typeof shelf>;
    k = shelf(things(), (n) => void (n === at && k.d.stop()));
    await k.d.all(k.ids);
    await k.again().resume();
    k.whole("v1", "p1", "v2");
  }
  // Killed between the last check and the note that it is done.
  const k = shelf(things());
  const rename = k.files.rename;
  k.files.rename = (from, to) => {
    rename(from, to);
    k.files.rename = rename;
    throw new Error("killed");
  };
  await k.d.all(k.ids);
  await k.again().resume();
  assert.deepEqual(statesOf(k.again(), k.ids), ["done", "done", "done"]);
  k.whole("v1", "p1", "v2");
});

test("a wrong checksum fails that one alone; a link that has ended is asked for again", async () => {
  const wrong = shelf([item("v1", 1), item("v2", 2, { served: bytesOf(9) }), { ...picture("p1", 3), served: bytesOf(8, 700) }, item("v3", 4)]);
  await wrong.d.all(wrong.ids);
  assert.deepEqual(statesOf(wrong.d, wrong.ids), ["done", "failed", "failed", "done"]);
  assert.deepEqual([wrong.d.state("v2"), wrong.d.state("p1")], [{ is: "failed", error: "checksum" }, { is: "failed", error: "checksum" }]);
  assert.deepEqual([...wrong.disk.keys()].sort(), ["v1.mp4", "v3.mp4"]);
  assert.deepEqual(wrong.d.missing(wrong.ids).ids, ["v2", "p1"], "asked for again with the next go");

  const ended = new Set<string>();
  const k = shelf([item("v1", 1), item("v2", 2)], (_n, what) => (what.endsWith(` ${PIECE_BYTES}`) && !ended.has(what) ? (ended.add(what), "ended") : undefined));
  await k.d.all(k.ids);
  k.whole("v1", "v2");
  assert.equal(k.asked.filter((a) => a.endsWith("/download")).length, 4);
});

test("a half file of an older version is not built upon", async () => {
  const k = shelf([item("v1", 1)]);
  k.s.putFile({ mediaId: "v1", bytes: PIECE_BYTES + 10, sha256: "0".repeat(64), done: false, paused: true, error: null });
  k.disk.set("v1.part", bytesOf(9, 500));
  assert.equal(k.d.missing(k.ids).bytes, PIECE_BYTES + 10);
  await k.d.all(k.ids);
  k.whole("v1");
});

test("a full disk stops the downloads, and nothing takes the room for her writing", async () => {
  const k = shelf([item("v1", 1), item("v2", 2), item("v3", 3), picture("p1", 4)]);
  const used = () => [...k.disk.values()].reduce((sum, b) => sum + b.length, 0);
  let capacity = PIECE_BYTES + 10 + 750;
  k.room.free = () => RESERVE_BYTES + capacity - used();
  await k.d.all(["v1", "v2", "v3", "p1"]);
  assert.deepEqual(statesOf(k.d, ["v1", "v2", "v3", "p1"]), ["done", "failed", "failed", "failed"], "the small one would fit: all the same, it stops");
  assert.deepEqual(k.d.state("v3"), { is: "failed", error: "no_space" });
  assert.ok(!k.asked.some((a) => a.includes("v2") || a.includes("v3") || a.includes("p1")));
  await k.d.resume();
  assert.equal(k.d.state("v2").is, "failed", "not tried again by itself");
  capacity = 10 * PIECE_BYTES;
  await k.d.all(k.ids);
  k.whole("v1", "v2", "v3", "p1");

  // It fills up while a file is half there: that piece stays, and it goes on from it.
  const half = shelf([item("v1", 1)]);
  let free = 10 * RESERVE_BYTES;
  half.room.free = () => free;
  const append = half.files.append;
  half.files.append = (name, b) => {
    append(name, b);
    if (half.disk.get(name)!.length === PIECE_BYTES) free = RESERVE_BYTES;
  };
  await half.d.all(half.ids);
  assert.deepEqual([half.d.state("v1"), half.disk.get("v1.part")!.length], [{ is: "failed", error: "no_space" }, PIECE_BYTES]);
  free = 10 * RESERVE_BYTES;
  await half.d.all(half.ids);
  half.whole("v1");
});

test("asked twice at once, each is fetched once and one at a time", async () => {
  const k = shelf([item("v1", 1), picture("p1", 2), item("v2", 3)]);
  await Promise.all([k.d.all(k.ids), k.d.all(k.ids), k.d.resume(), k.d.start("v1")]);
  k.whole("v1", "p1", "v2");
  assert.equal(k.most(), 1);
  assert.equal(k.asked.length, new Set(k.asked).size, "nothing asked for twice");
});

test("removed while it is fetched or while it waits; and what the server refuses goes, the rest goes on", async () => {
  let k: ReturnType<typeof shelf>;
  k = shelf([item("v1", 1), item("v2", 2), item("v3", 3), picture("p9", 5), item("v4", 4)], (_n, what) => {
    if (what === "https://files.invalid/v1 0") k.d.remove("v3");
    if (what === "https://files.invalid/v2 0") k.d.remove("v2");
    if (what === "media/p9/file?keep=1") k.d.remove("p9");
  });
  await k.d.all(k.ids);
  assert.deepEqual(statesOf(k.d, k.ids), ["done", "none", "none", "none", "done"]);
  assert.deepEqual([...k.disk.keys()].sort(), ["v1.mp4", "v4.mp4"]);
  assert.ok(!k.asked.some((a) => a.includes("v3")));

  const left: ReturnType<typeof shelf> = shelf([picture("p1", 1)], () => void left.d.stop());
  await left.d.all(left.ids);
  assert.equal(left.disk.size, 0, "nothing is written after she left");

  const no = shelf([item("v1", 1), picture("p1", 2), item("v2", 3)], (_n, what) => (what === "media/v1/download" || what.startsWith("media/p1/") ? "refused" : undefined));
  await no.d.all(no.ids);
  assert.deepEqual(statesOf(no.d, no.ids), ["none", "none", "done"]);
  assert.deepEqual([...no.disk.keys()], ["v2.mp4"]);
});

test("a server that is busy for a moment: it goes on by itself", async () => {
  let busy = true;
  const k = shelf([item("v1", 1), picture("p1", 2)], () => (busy ? "busy" : undefined));
  await k.d.all(k.ids);
  assert.deepEqual([k.d.state("v1"), k.d.state("p1")], [{ is: "failed", error: "network" }, { is: "failed", error: "network" }]);
  busy = false;
  await k.d.resume();
  k.whole("v1", "p1");
});

test("a private file comes whole, as bytes; a refusal comes as the server said it", async () => {
  const net: Net = async (url) =>
    url.endsWith("/ok")
      ? { status: 200, text: async () => "", arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer }
      : { status: 404, text: async () => JSON.stringify({ error: "not_found" }) };
  const api = new Api("http://app.test", net, { read: () => "refresh-1", keep: () => {} }, "access-1");
  assert.deepEqual(await api.bytes("ok"), { status: 200, body: new Uint8Array([1, 2, 3]) });
  assert.deepEqual(await api.bytes("no"), { status: 404, body: { error: "not_found" } });
});

test("how much of an activity is on the phone, and the media of each module", () => {
  const medium = (id: string, kind: string, over: object = {}) => ({ id, kind, title: "t", attribution: null, available: true, licence: null, offlineAllowed: true, captions: null, chapters: null, transcript: null, ...over });
  const blocks = [{ id: "v", type: "video", mediaId: "vid" }, { id: "i", type: "image", mediaId: "pic" }, reading("r", "art", "words")];
  const activities = [activity({ version: { id: "v1", hash: "h1", media: ["vid", "pic", "art"] } })];
  const unit = { id: "m1", code: "m1", title: { en: "Invented m1" }, reviewed: [], outcomes: [], counts: null, activities: ["a1", "gone"] };
  const { s } = store({
    activities,
    enrolments: [{ id: "e1", programmeName: "Invented", cohortLabel: "A", status: "active", workbook: { current: true, next: null, added: [], modules: [unit, { ...unit, id: "m2", activities: [] }] } }] as never,
    media: [media("vid", true), media("pic", true), media("art", true)],
  });
  assert.deepEqual(moduleMedia(s).map((m) => [m.title.en, m.media]), [["Invented m1", ["vid", "pic", "art"]]]);
  const none = () => false;
  assert.equal(onPhone(s, P, none), "none");
  s.putContent(version({ definition: { parts: [{ id: "p", blocks }] }, media: [medium("vid", "video"), medium("pic", "file"), medium("art", "text")] }));
  assert.equal(onPhone(s, P, none), "part");
  assert.equal(onPhone(s, P, (id) => id === "vid"), "part");
  assert.equal(onPhone(s, P, () => true), "all");

  const online = store({ activities, media: [media("vid", true), media("art", false)] }).s;
  online.putContent(version({ definition: { parts: [{ id: "p", blocks: [blocks[0], blocks[2]] }] }, media: [medium("vid", "video", { available: false }), medium("art", "text", { offlineAllowed: false })] }));
  assert.equal(onPhone(online, P, () => true), "part", "a reading that may not be kept is not on the phone");

  const pdf = store({ activities, media: [media("art", true)] }).s;
  pdf.putContent(version({ definition: { parts: [{ id: "p", blocks: [{ id: "f", type: "file", mediaId: "doc" }] }] }, media: [medium("doc", "file")] }));
  assert.deepEqual([onPhone(pdf, P, () => true), onPhone(pdf, P, none)], ["all", "part"], "a PDF counts like a video");
});
