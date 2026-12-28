// The table of plan F8, one test for each row: two phones of one person, each
// with the app's own accounts, engine and store, against the real routes. A
// phone that does not sync is a phone without a network. Row 9 (attachments)
// is in app-files.test.ts, which has the Storage for it. All text is invented.

import { appProvider, closeAppDb, phone as api, webRequire, type AppProvider } from "./_app-api.ts";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { needsDatabase } from "./_harness.js";
import { clockNow, fakePhone } from "./_mobile.ts";
import { definition, workbookWorld, type DonePolicy } from "./_workbook-world.js";
import { Accounts } from "../../apps/mobile/src/core/account.ts";
import type { Net } from "../../apps/mobile/src/core/api.ts";
import { besideCopy } from "../../apps/mobile/src/core/words.ts";
import type { SyncRequest } from "../../packages/shared/src/api-contracts/app/sync.ts";

const skip = needsDatabase();
let p: AppProvider;
let x: Awaited<ReturnType<typeof workbookWorld>>;

before(async () => {
  if (skip) return;
  p = await appProvider();
  x = await workbookWorld(p.pg, "appconflict");
});
after(async () => {
  if (skip) return;
  await x.finish();
  await p.close();
  await closeAppDb();
});

/** One phone of hers. `lose()`: the answer to its next message does not arrive. */
function realPhone(userId: string) {
  const device = fakePhone();
  let lost = false;
  const net: Net = async (url, init) => {
    const at = new URL(url);
    const path = at.pathname.replace("/api/app/v1/", "");
    const token = init.headers.authorization?.slice("Bearer ".length) ?? null;
    const json = init.body === undefined ? undefined : JSON.parse(init.body);
    await p.pg.query("DELETE FROM rate_limits WHERE key LIKE $1", [`app-%:${userId}`]);
    const r =
      path === "sync"
        ? await api.sync(token, json as SyncRequest)
        : path.startsWith("versions/")
          ? await api.version(token, path.slice("versions/".length), { query: at.search })
          : path === "session" && init.method === "POST"
            ? await api.post(json)
            : null;
    if (!r) throw new Error(`the test has no road to ${init.method} ${path}`);
    if (path === "sync" && lost) {
      lost = false;
      throw new Error("the answer is lost");
    }
    return { status: r.status, text: async () => r.raw };
  };
  const accounts = new Accounts({ base: "http://app.test", net, secrets: device.store, local: device.local, moment: clockNow, newId: randomUUID });
  return {
    accounts,
    get store() {
      return accounts.current()!.store;
    },
    sync: () => accounts.current()!.engine.sync(),
    lose: () => void (lost = true),
  };
}

/** A participant with two phones that are up to date, and one activity released to her. */
async function two(label: string, o: { policy?: DonePolicy; def?: ReturnType<typeof definition>; media?: string[] } = {}) {
  const policy = o.policy ?? "submit";
  const me = await x.person(label);
  const paper = await x.consent(me);
  const activity = await x.activity(policy);
  const version = await x.version(activity, { definition: o.def ?? definition(), media: o.media });
  const release = await x.release(activity, version, policy);
  const login = await p.account(me.user);
  const phones = [realPhone(me.user), realPhone(me.user)] as const;
  for (const f of phones) {
    assert.deepEqual(await f.accounts.signIn(login.email, login.password), { ok: true });
    assert.equal(await f.sync(), "done");
  }
  const here = { enrolment: me.enrolment, activity };
  const sql = async <T>(text: string) => (await p.pg.query(text, [me.enrolment, activity])).rows as T[];
  const server = {
    progress: async () => (await sql<{ parts: string[]; resume: { video?: Record<string, number>; practice?: Record<string, Record<string, string>> }; done_at: Date | null }>("SELECT parts, resume, done_at FROM workbook_progress WHERE enrolment_id = $1 AND activity_id = $2"))[0],
    attempts: () =>
      sql<{ attempt: number; status: string; answers: Record<string, unknown> }>(
        "SELECT s.attempt, s.status, s.answers FROM assignment_submissions s JOIN workbook_releases r ON r.assignment_id = s.assignment_id WHERE s.enrolment_id = $1 AND r.activity_id = $2 ORDER BY s.attempt",
      ),
    notes: async () => (await sql<{ body: string }>("SELECT body FROM workbook_notes WHERE enrolment_id = $1 AND activity_id = $2 AND deleted_at IS NULL")).map((n) => n.body),
    copies: () => sql<{ payload: Record<string, unknown>; resolved_at: Date | null }>("SELECT payload, resolved_at FROM workbook_saved_copies WHERE enrolment_id = $1 AND activity_id = $2 ORDER BY created_at, id"),
  };
  return { me, paper, activity, version, ...release, here, a: phones[0], b: phones[1], server };
}
type Two = Awaited<ReturnType<typeof two>>;
type Phone = Two["a"];
const synced = async (...phones: Phone[]) => {
  for (const f of phones) assert.equal(await f.sync(), "done");
};
/** What a phone still holds that did not go through, with why. */
const held = (f: Phone) => f.store.kept().map((r) => `${r.change.kind} ${r.refused}`);
/** Every word a phone can still show her: saved copies, and what it keeps unsent. */
const inHand = (f: Phone) => JSON.stringify([f.store.copies(), f.store.kept().map((r) => r.change)]);
const lib = <T>(name: string) => import(`../../apps/web/src/lib/workbook/${name}.ts`) as Promise<T>;
const web = () => (webRequire("@gml/db") as { db: never }).db;

test("F8 row 1, video position: the furthest point, and she is never asked", { skip }, async () => {
  const file = await x.f.row("files", { bucket: "videos-original", object_key: `test/${x.t}/row1.mp4`, mime_type: "video/mp4", kind: "video_original", status: "stored" });
  const video = await x.f.row("video_submissions", { file_id: file, source: "direct", status: "queued", context_type: "generic", submitted_by_user_id: x.admin });
  const clip = await x.media({ kind: "video", video_submission_id: video, offline_allowed: true });
  const t = await two("row1", { def: definition([clip]), media: [clip] });
  t.a.store.position(t.here, { video: { [clip]: 40 } });
  t.b.store.position(t.here, { video: { [clip]: 90 } });
  await synced(t.b, t.a, t.b);
  assert.equal((await t.server.progress())!.resume.video![clip], 90);
  assert.deepEqual([t.a.store.resume(t.here).video![clip], t.b.store.resume(t.here).video![clip]], [90, 90]);
  assert.deepEqual([t.a.store.copies(), held(t.a), held(t.b)], [[], [], []]);
});

/** Nothing is handed in, so it asks nothing. */
const readingOnly = () => {
  const d = definition();
  d.parts[1]!.blocks = d.parts[1]!.blocks.filter((b) => b.type === "note");
  return d;
};
const read = (f: Phone, t: Two) => (f.store.tick(t.here, "start", "seen", "think"), f.store.finish(t.here));

test("F8 row 2, reading confirmed: from either phone, and once confirmed it stays; nothing after the release has stopped", { skip }, async () => {
  const t = await two("row2", { policy: "confirm", def: readingOnly() });
  read(t.a, t);
  await synced(t.a);
  const first = (await t.server.progress())!.done_at;
  assert.ok(first);
  t.b.store.position(t.here, { part: "start" });
  t.b.store.finish(t.here);
  await synced(t.b, t.a);
  assert.deepEqual((await t.server.progress())!.done_at, first);
  assert.deepEqual([t.a.store.done(t.here), t.b.store.done(t.here)].map((d) => d.includes("seen")), [true, true]);

  const late = await two("row2-stopped", { policy: "confirm", def: readingOnly() });
  read(late.a, late);
  const { stopRelease } = await lib<typeof import("../../apps/web/src/lib/workbook/release.ts")>("release");
  await stopRelease(web(), { id: x.admin, role: "programme_admin" }, { releaseId: late.release });
  await synced(late.a);
  assert.equal((await late.server.progress())?.done_at ?? null, null);
});

test("F8 row 3, activity progress: the finished parts of both are added together; a closed release takes none", { skip }, async () => {
  const t = await two("row3");
  t.a.store.tick(t.here, "start");
  t.b.store.tick(t.here, "think");
  await synced(t.a, t.b, t.a);
  assert.deepEqual([...(await t.server.progress())!.parts].sort(), ["start", "think"]);
  for (const f of [t.a, t.b]) assert.deepEqual(["start", "think"].filter((part) => f.store.done(t.here).includes(part)), ["start", "think"]);

  const { stopRelease } = await lib<typeof import("../../apps/web/src/lib/workbook/release.ts")>("release");
  await stopRelease(web(), { id: x.admin, role: "programme_admin" }, { releaseId: t.release });
  t.a.store.tick(t.here, "seen");
  await synced(t.a);
  assert.deepEqual([...(await t.server.progress())!.parts].sort(), ["start", "think"]);
});

test("F8 row 4, private notes: the first accepted stays, the other becomes a saved copy, and she picks", { skip }, async () => {
  const t = await two("row4");
  t.a.store.note(t.here, "own-note", "invented note of phone a");
  t.b.store.note(t.here, "own-note", "invented note of phone b");
  await synced(t.a, t.b);
  assert.deepEqual(await t.server.notes(), ["invented note of phone a"]);
  assert.equal(t.b.store.shownNote(t.here, "own-note")!.body, "invented note of phone a");
  const [copy] = t.b.store.copies();
  assert.ok(JSON.stringify(copy!.payload).includes("phone b"));
  assert.deepEqual(held(t.b), []);
  t.b.store.useCopy(copy!, "instead");
  await synced(t.b, t.a);
  assert.deepEqual(await t.server.notes(), ["invented note of phone b"]);
  assert.equal(t.a.store.shownNote(t.here, "own-note")!.body, "invented note of phone b");
  assert.deepEqual(t.a.store.copies(), []);
});

test("F8 row 5, written draft: different questions merge; the same question shows both, to choose or join", { skip }, async () => {
  const t = await two("row5");
  t.a.store.type(t.here, "why", "invented words of phone a");
  t.b.store.type(t.here, "pick", ["yes"]);
  await synced(t.a, t.b, t.a);
  assert.deepEqual((await t.server.attempts())[0]!.answers, { why: "invented words of phone a", pick: ["yes"] });

  t.a.store.type(t.here, "why", "second words of phone a");
  t.b.store.type(t.here, "why", "second words of phone b");
  await synced(t.a, t.b);
  assert.equal((await t.server.attempts())[0]!.answers.why, "second words of phone a");
  assert.equal(t.b.store.shown(t.here, "why"), "second words of phone a");
  const [copy] = t.b.store.copies();
  assert.deepEqual(copy!.payload, { why: "second words of phone b" });
  // What the conflict screen shows (F8 case 5): both texts, and which of them this phone wrote.
  assert.deepEqual(besideCopy(t.b.store, copy!), { mine: true, lines: [{ key: "why", now: "second words of phone a", other: "second words of phone b" }] });
  await synced(t.a);
  assert.deepEqual(besideCopy(t.a.store, t.a.store.copies()[0]!), { mine: false, lines: [{ key: "why", now: "second words of phone a", other: "second words of phone b" }] });
  t.b.store.useCopy(copy!, "both");
  await synced(t.b, t.a);
  const joined = (await t.server.attempts())[0]!.answers.why as string;
  assert.ok(joined.includes("second words of phone a") && joined.includes("second words of phone b"), joined);
  assert.equal(t.a.store.shown(t.here, "why"), joined);
  assert.deepEqual(t.a.store.copies(), []);
});

test("F8 case 5 on the screen: keep the one from this phone, or keep the other one; a note is told apart the same way", { skip }, async () => {
  const t = await two("case5");
  const both = async (question: "why" | "own-note", n: number) => {
    const write = (f: Phone, words: string) => (question === "why" ? f.store.type(t.here, question, words) : f.store.note(t.here, question, words));
    write(t.a, `invented ${n} of phone a`);
    write(t.b, `invented ${n} of phone b`);
    await synced(t.a, t.b);
    const [copy] = t.b.store.copies();
    assert.equal(besideCopy(t.b.store, copy!).mine, true);
    assert.deepEqual(besideCopy(t.b.store, copy!).lines.map((l) => [l.now, l.other]), [[`invented ${n} of phone a`, `invented ${n} of phone b`]]);
    return copy!;
  };
  t.b.store.useCopy(await both("why", 1), "instead");
  await synced(t.b, t.a);
  assert.deepEqual([(await t.server.attempts())[0]!.answers.why, t.a.store.copies(), t.b.store.copies()], ["invented 1 of phone b", [], []]);

  t.b.store.settle(await both("why", 2));
  await synced(t.b, t.a);
  assert.deepEqual([(await t.server.attempts())[0]!.answers.why, t.a.store.copies(), t.b.store.copies()], ["invented 2 of phone a", [], []]);

  t.b.store.settle(await both("own-note", 3));
  await synced(t.b, t.a);
  assert.deepEqual([await t.server.notes(), t.b.store.copies()], [["invented 3 of phone a"], []]);
});

test("F8 row 6, tables: different rows merge; the same row is kept twice", { skip }, async () => {
  const def = definition();
  def.parts[1]!.blocks.push({ id: "table", type: "rows", label: { en: "Invented table" }, columns: [{ id: "c1", label: { en: "What" } }], rows: [{ id: "r1", label: { en: "One" } }, { id: "r2", label: { en: "Two" } }], minRows: 0 } as never);
  const t = await two("row6", { def });
  t.a.store.type(t.here, "table.r1.c1", "invented first row");
  t.b.store.type(t.here, "table.r2.c1", "invented second row");
  await synced(t.a, t.b, t.a);
  assert.deepEqual((await t.server.attempts())[0]!.answers, { "table.r1.c1": "invented first row", "table.r2.c1": "invented second row" });

  t.a.store.type(t.here, "table.r1.c1", "row one by phone a");
  t.b.store.type(t.here, "table.r1.c1", "row one by phone b");
  await synced(t.a, t.b);
  assert.equal((await t.server.attempts())[0]!.answers["table.r1.c1"], "row one by phone a");
  assert.deepEqual(t.b.store.copies().map((c) => c.payload), [{ "table.r1.c1": "row one by phone b" }]);
});

test("F8 row 7, practice answers: the latest try stands, and she is never asked", { skip }, async () => {
  const def = definition();
  const options = [{ id: "aa", label: { en: "A" } }, { id: "bb", label: { en: "B" } }];
  def.parts[1]!.blocks.push({ id: "quiz", type: "practice", label: { en: "Invented practice" }, items: [{ id: "one", prompt: { en: "One?" }, options, correct: ["aa"] }] } as never);
  const t = await two("row7", { def });
  t.a.store.position(t.here, { practice: { quiz: { one: "aa" } } });
  t.b.store.position(t.here, { practice: { quiz: { one: "bb" } } });
  await synced(t.a, t.b, t.a);
  assert.equal((await t.server.progress())!.resume.practice!.quiz!.one, "bb");
  assert.deepEqual([t.a, t.b].map((f) => f.store.resume(t.here).practice!.quiz!.one), ["bb", "bb"]);
  assert.deepEqual([await t.server.attempts(), t.a.store.copies(), held(t.a)], [[], [], []]);
});

test("F8 row 8, final submission: the first the server accepted, once; the other phone's words are saved copies", { skip }, async () => {
  const t = await two("row8");
  t.a.store.type(t.here, "why", "invented final words");
  t.a.store.type(t.here, "pick", ["yes"]);
  await synced(t.a, t.b);
  t.b.store.type(t.here, "why", "invented other words");
  t.a.store.submit(t.here, t.a.store.screen(t.here));
  t.a.lose();
  assert.equal(await t.a.sync(), "offline");
  await synced(t.a);
  assert.deepEqual([(await t.server.attempts()).map((a) => [a.attempt, a.status, a.answers.why]), held(t.a)], [[[1, "submitted", "invented final words"]], []]);

  t.b.store.submit(t.here, t.b.store.screen(t.here));
  await synced(t.b);
  assert.equal((await t.server.attempts()).length, 1);
  assert.equal((await t.server.attempts())[0]!.answers.why, "invented final words");
  assert.ok(inHand(t.b).includes("invented other words"), "her other words are not lost");
  assert.equal(t.b.store.shown(t.here, "why"), "invented final words");
  assert.ok((await t.server.copies()).some((c) => c.payload.why === "invented other words"));
});

test("F8 row 10, changed content: the version she started stays, and nothing moves by itself", { skip }, async () => {
  const t = await two("row10");
  t.a.store.type(t.here, "why", "invented words on the first version");
  await synced(t.a, t.b);
  const next = definition([], "Invented activity, changed");
  const version = await x.version(t.activity, { definition: next });
  const { useVersion } = await lib<typeof import("../../apps/web/src/lib/workbook/release.ts")>("release");
  await useVersion(web(), { id: x.admin, role: "programme_admin" }, { releaseId: t.release, versionId: version, apply: true });
  t.b.store.type(t.here, "why", "invented words written while it changed");
  await synced(t.b, t.a);
  for (const f of [t.a, t.b]) assert.equal(f.store.activity(t.here)!.version!.id, t.version);
  assert.equal((await t.server.attempts())[0]!.answers.why, "invented words written while it changed");
  assert.deepEqual(await t.server.copies(), []);
});

// Row 11 as the server has it: the material leaves the phone; the questions and her own answers stay.
test("F8 row 11, enrolment: the server is right; nothing new is taken, the material goes, her unsent words stay to copy", { skip }, async () => {
  const t = await two("row11");
  const material = () => JSON.stringify(t.a.store.content(t.here)).includes("Invented introduction.");
  assert.equal(material(), true);
  t.a.store.type(t.here, "why", "invented words that arrived");
  await synced(t.a);
  t.a.store.type(t.here, "why", "invented words written too late");
  await x.setStatus(t.me, "withdrawn");
  await synced(t.a);
  assert.equal((await t.server.attempts())[0]!.answers.why, "invented words that arrived");
  assert.ok(inHand(t.a).includes("invented words written too late"));
  assert.equal(material(), false, "the material is gone from the phone; the questions of her own work stay");
});

test("F8 row 12, consent withdrawn: drafts and notes still arrive, a submission is refused", { skip }, async () => {
  const t = await two("row12");
  await p.pg.query("UPDATE consent_documents SET status = 'withdrawn', withdrawn_at = now() WHERE id = $1", [t.paper]);
  t.a.store.type(t.here, "why", "invented words without consent");
  t.a.store.type(t.here, "pick", ["no"]);
  t.a.store.note(t.here, "own-note", "invented note without consent");
  t.a.store.submit(t.here, t.a.store.screen(t.here));
  await synced(t.a);
  assert.deepEqual((await t.server.attempts()).map((a) => [a.status, a.answers.why]), [["draft", "invented words without consent"]]);
  assert.deepEqual(await t.server.notes(), ["invented note without consent"]);
  assert.deepEqual(held(t.a), ["submit no_consent"]);
});

// Row 13: feedback cannot change after a decision (the database refuses it), so a new comment comes with a new round.
test("F8 row 13, feedback: the reviewer's, as the server has it now", { skip }, async () => {
  const t = await two("row13", { policy: "approve" });
  t.a.store.type(t.here, "why", "invented words to review");
  t.a.store.type(t.here, "pick", ["yes"]);
  await synced(t.a);
  t.a.store.submit(t.here, t.a.store.screen(t.here));
  await synced(t.a);
  const sendBack = (feedback: string) =>
    p.pg.query("UPDATE assignment_submissions SET status = 'changes_requested', feedback = $2, decided_at = now(), updated_at = now() WHERE enrolment_id = $1 AND status = 'submitted'", [t.me.enrolment, feedback]);
  await sendBack("Invented first comment");
  await synced(t.a, t.b);
  assert.equal(t.b.store.activity(t.here)!.work!.feedback, "Invented first comment");
  t.a.store.type(t.here, "why", "invented words, changed as asked");
  t.a.store.submit(t.here, t.a.store.screen(t.here));
  await synced(t.a);
  await sendBack("Invented second comment");
  await synced(t.a, t.b);
  for (const f of [t.a, t.b]) assert.equal(f.store.activity(t.here)!.work!.feedback, "Invented second comment");
});
