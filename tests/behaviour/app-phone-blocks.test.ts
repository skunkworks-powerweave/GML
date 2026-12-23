// What each block of an activity shows and asks on the phone (apps/mobile/src/core/blocks.ts), without a server: the
// tables, the practice picks, the check page, links, private pictures. All text is invented. The last test fills in
// and submits every workbook definition kept beside the repository, where there is one (ASC_CONTENT_DIR).

import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { sqlite } from "./_mobile.ts";
import { Api, type Net } from "../../apps/mobile/src/core/api.ts";
import { blockOfCopy, checkCards, forPhone, pickOf, siteOf, tableRows, verdict } from "../../apps/mobile/src/core/blocks.ts";
import { migrate } from "../../apps/mobile/src/core/sql.ts";
import { Store } from "../../apps/mobile/src/core/store.ts";
import { may } from "../../apps/mobile/src/core/words.ts";
import { answerLines, checkAnswers, fieldsOf, parseActivity, partsProgress, visibleParts, type Activity, type Block } from "../../packages/shared/src/workbook/index.ts";
import type { SyncResponse } from "../../packages/shared/src/api-contracts/app/sync.ts";

const P = { enrolment: "e1", activity: "a1" };
const AT = { wall: Date.parse("2026-12-23T00:00:00Z"), mono: 0, run: "one" };
const work = (over: object = {}) => ({ attempt: 0, status: null, revision: 0, answers: {}, submittedAt: null, feedback: null, progressRevision: 0, parts: [], resume: {}, startedAt: "2026-12-23T00:00:00.000Z", doneAt: null, files: [], ...over });
const record = (over: object = {}) =>
  ({ id: "a1", enrolmentId: "e1", title: { en: "Invented activity" }, mode: "work", state: "in_progress", donePolicy: "submit", version: { id: "v1", hash: "h1", media: [] }, work: work(), ...over }) as unknown as SyncResponse["activities"][number];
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
function store(activity = record()) {
  const db = sqlite();
  migrate(db);
  const s = new Store(db, randomUUID);
  s.take(answered({ activities: [activity] }), AT);
  return s;
}

const text = (en: string) => ({ en });
const options = [{ id: "aa", label: text("A") }, { id: "bb", label: text("B") }];
const columns = [{ id: "what", label: text("What") }, { id: "why", label: text("Why") }];
const named = { id: "named", type: "rows", label: text("Invented table"), columns: [columns[0]!], rows: [{ id: "home", label: text("At home") }, { id: "work", label: text("At work") }] } as const;
const slots = { id: "slots", type: "rows", label: text("Invented list"), columns, slots: 4, minRows: 2 } as const;
const definition = (...blocks: unknown[]): Activity => ({ schema: 1, title: text("Invented"), purpose: text("Invented purpose"), parts: [{ id: "one", title: text("One"), blocks: blocks as Block[] }] });
const fieldsOfBlock = (d: Activity, id: string) => fieldsOf(d).filter((f) => f.block === id);

test("a kind of block the app does not know stops nothing: the rules see nothing in it, and it keeps its label", () => {
  const later = { id: "later", type: "hologram", label: text("Invented new thing") };
  const d = definition({ id: "why", type: "longText", label: text("Why"), required: true }, later);
  assert.throws(() => new Map(fieldsOf(d).map((f) => [f.key, f])), TypeError, "as it came it would break the screen");
  const safe = forPhone(d);
  assert.deepEqual([...safe.unknown], [["later", text("Invented new thing")]]);
  assert.deepEqual(fieldsOf(safe.definition).map((f) => f.key), ["why"]);
  assert.equal(checkAnswers(safe.definition, { why: "Invented answer" }, "submit").ok, true);
  assert.deepEqual(answerLines(safe.definition.parts[0]!.blocks, {}).map((l) => l.key), ["why"]);
  assert.deepEqual(safe.definition.parts[0]!.blocks.map((b) => b.id), ["why", "later"], "it stays where it was");
  const known = definition({ id: "why", type: "longText", label: text("Why"), required: true });
  assert.equal(forPhone(known).definition.parts[0]!.blocks[0], known.parts[0]!.blocks[0]);
  assert.equal(forPhone(known).unknown.size, 0);
});

test("a table: the named rows are all there; of the numbered ones the used ones and one empty one", () => {
  const d = definition(named, slots);
  const none = () => false;
  const all = tableRows(named as never, fieldsOfBlock(d, "named"), none, true, 1);
  assert.deepEqual(all.rows.map((r) => [r.id, r.name?.en, r.number, r.cells.map((c) => c.key)]), [
    ["home", "At home", undefined, ["named.home.what"]],
    ["work", "At work", undefined, ["named.work.what"]],
  ]);
  assert.equal(all.more, null);
  const numbered = (used: string[], answering = true, opened = 1) => {
    const t = tableRows(slots as never, fieldsOfBlock(d, "slots"), (key) => used.includes(key), answering, opened);
    return [t.rows.map((r) => r.number), t.more];
  };
  assert.deepEqual(numbered([]), [[1], 2]);
  assert.deepEqual(numbered([], true, 2), [[1, 2], 3], "Add a row");
  assert.deepEqual(numbered(["slots.r2.why"]), [[1, 2, 3], 4], "a row with something in it, those before it, and one more");
  assert.deepEqual(numbered(["slots.r4.what"]), [[1, 2, 3, 4], null], "never more than the table has");
  assert.deepEqual(numbered([], false), [[1], null], "to read: no empty row is offered");
  assert.deepEqual(numbered(["slots.r2.why"], false, 4), [[1, 2], null]);
});

test("the check page: a table of one column once with its rows; anything else one card for each answer", () => {
  const one = { id: "one", type: "rows", label: text("Numbered"), columns: [columns[0]!], slots: 3 } as const;
  const d = definition(named, one, slots, { id: "why", type: "longText", label: text("Why"), required: true });
  const blocks = d.parts[0]!.blocks;
  const cards = checkCards(blocks, { "named.work.what": "x", "one.r1.what": "y", "one.r3.what": "z", "slots.r1.what": "s", why: "w" });
  assert.deepEqual(cards.map((c) => [c.title.en, c.lines.map((l) => [l.key, l.name?.en, l.number])]), [
    ["Invented table", [["named.work.what", "At work", undefined]]],
    ["Numbered", [["one.r1.what", undefined, 1], ["one.r3.what", undefined, 3]]],
    ["Invented list – 1 – What", [["slots.r1.what", undefined, undefined]]],
    ["Why", [["why", undefined, undefined]]],
  ]);
  assert.deepEqual(checkCards(blocks, {}).map((c) => [c.title.en, c.lines.map((l) => [l.key, l.name, l.number])]), [
    ["Invented table", [["named", undefined, undefined]]],
    ["Numbered", [["one", undefined, undefined]]],
    ["Invented list", [["slots", undefined, undefined]]],
    ["Why", [["why", undefined, undefined]]],
  ]);
});

test("a saved copy stands by the block it belongs to, also a cell of a table", () => {
  const d = definition(slots, { id: "own-note", type: "note", label: text("Mine") });
  const copy = (over: object) => ({ id: "c", enrolmentId: "e1", activityId: "a1", kind: "answers", blockId: null, payload: {}, ...over }) as never;
  assert.equal(blockOfCopy(copy({ payload: { "slots.r2.why": "x" } }), d), "slots");
  assert.equal(blockOfCopy(copy({ kind: "note", blockId: "own-note", payload: { body: "x" } }), d), "own-note");
  assert.equal(blockOfCopy(copy({ payload: { gone: "x" } }), d), undefined);
});

test("practice: her last pick of each item is kept with her place, and nothing else of hers is lost by it", () => {
  const s = store(record({ work: work({ resume: { part: "start", video: { v1: 4 }, practice: { quiz: { one: "aa", two: "bb" } } } }) }));
  assert.equal(pickOf(s.resume(P), "quiz", "one"), "aa");
  s.position(P, { practice: { quiz: { one: "bb" } } });
  assert.deepEqual(s.resume(P), { part: "start", video: { v1: 4 }, practice: { quiz: { one: "bb", two: "bb" } } });
  s.position(P, { practice: { quiz: { two: "aa" }, other: { x1: "aa" } } });
  s.position(P, { video: { v1: 9 } });
  const changes = s.waiting().map((r) => r.change);
  assert.deepEqual(changes.map((c) => c.kind === "resume" && c.resume), [{ practice: { quiz: { one: "bb", two: "aa" }, other: { x1: "aa" } }, video: { v1: 9 } }], "one change, not one for each tap");
  assert.deepEqual(s.resume(P).practice, { quiz: { one: "bb", two: "aa" }, other: { x1: "aa" } });
  s.message(new Date());
  s.position(P, { practice: { quiz: { two: "aa" } } });
  assert.equal(s.waiting().length, 1, "the same pick again is nothing new");
  s.position(P, { practice: { quiz: { two: "bb" } } });
  assert.equal(s.waiting().length, 2);
  assert.equal(pickOf(s.resume(P), "quiz", "two"), "bb");
  assert.equal(pickOf(s.resume(P), "constructor", "name"), undefined, "an id may be any word");
  assert.equal(pickOf({}, "quiz", "one"), undefined);
});

test("practice is checked only where there is a key, and there is no score", () => {
  assert.equal(verdict({ correct: ["aa"] }, "aa"), "matches");
  assert.equal(verdict({ correct: ["aa"] }, "bb"), "noMatch");
  assert.equal(verdict({}, "bb"), null);
});

test("a link goes to the site it says, and only over https", () => {
  assert.equal(siteOf("https://example.test/a?b#c"), "example.test");
  assert.equal(siteOf("HTTPS://example.test:8443"), "example.test:8443");
  for (const url of ["http://example.test", "javascript:alert(1)", "https://a@evil.test/", "https://a.test\\@evil.test", "https://", "file:///etc/x", "intent://x", "https://a.test/ b"]) assert.equal(siteOf(url), null, url);
});

test("a private picture is fetched with her token into memory, and a token that ran out is renewed once", async () => {
  const bytes = Uint8Array.from({ length: 100_000 }, (_, i) => i % 251);
  const calls: [string, string | undefined][] = [];
  let tokens = 0;
  const json = (status: number, body: unknown) => ({ status, text: async () => JSON.stringify(body) });
  const net: Net = async (url, init) => {
    if (url.endsWith("/session")) return json(200, { accessToken: `access-${++tokens}`, refreshToken: "refresh", user: { id: "u" } });
    calls.push([url, init.headers.authorization]);
    if (url.endsWith("/gone/file")) return json(404, { error: "not_found" });
    if (init.headers.authorization === "Bearer access-1") return json(401, { error: "unauthenticated" });
    return { status: 200, text: async () => "not read", headers: { get: () => "image/png" }, arrayBuffer: async () => bytes.slice().buffer };
  };
  const api = new Api("http://app.test", net, { read: () => "refresh", keep: () => {} });
  assert.equal(await api.picture("media/m1/file"), `data:image/png;base64,${Buffer.from(bytes).toString("base64")}`);
  assert.deepEqual(calls.map(([, a]) => a), ["Bearer access-1", "Bearer access-2"]);
  assert.equal(calls[0]![0], "http://app.test/api/app/v1/media/m1/file");
  assert.equal(await api.picture("media/gone/file"), null);
});

// ── every definition of the workbook ──────────────────────────────────────

const CONTENT = process.env.ASC_CONTENT_DIR ?? fileURLToPath(new URL("../../../content/workbook/", import.meta.url));

test("every workbook definition can be filled in and submitted on the phone, with nothing sent to the website", { skip: !existsSync(CONTENT) && "the workbook content is not on this computer" }, () => {
  const names = readdirSync(CONTENT).filter((f) => f.endsWith(".json") && f !== "modules.json");
  assert.ok(names.length > 0);
  for (const name of names) {
    // "@name" stands for a media record that the loader of the content puts in.
    const file = readFileSync(join(CONTENT, name), "utf8").replace(/"@[a-z0-9-]+"/g, '"00000000-0000-4000-8000-000000000001"');
    const raw = JSON.parse(file) as { donePolicy: string; definition: unknown };
    const parsed = parseActivity(raw.definition);
    assert.ok(parsed.ok, name);
    const safe = forPhone(parsed.activity);
    assert.equal(safe.unknown.size, 0, name);
    // A PDF has no viewer in the app yet: one in the workbook would send her to the website.
    assert.ok(!parsed.activity.parts.some((p) => p.blocks.some((b) => b.type === "file")), `${name}: a file block`);
    const d = safe.definition;
    const mediaIds = d.parts.flatMap((p) => p.blocks).flatMap((b) => ("mediaId" in b && b.mediaId ? [b.mediaId] : []));
    const s = store(record({ donePolicy: raw.donePolicy, version: { id: "v1", hash: "h1", media: mediaIds } }));
    const media = mediaIds.map((id) => ({ id, kind: "video", title: "Invented", attribution: null, available: true as const, licence: null, offlineAllowed: false, captions: null, chapters: null, transcript: null }));
    s.putContent({ id: "v1", hash: "h1", definition: d, media });
    assert.ok(s.content(P), name);
    const { answering } = may(s, P);
    assert.equal(answering, raw.donePolicy !== "confirm", name);

    const fill = (b: Block) => {
      if (b.type === "choice" && answering) s.type(P, b.id, [b.options[0]!.id]);
      if ((b.type === "shortText" || b.type === "longText") && answering) s.type(P, b.id, "Invented");
      if (b.type === "acknowledge") s.tick(P, b.id);
      if (b.type === "note") s.note(P, b.id, "Invented note");
      if (b.type === "practice")
        for (const item of b.items) {
          s.position(P, { practice: { [b.id]: { [item.id]: item.options[0]!.id } } });
          assert.equal(pickOf(s.resume(P), b.id, item.id), item.options[0]!.id, name);
        }
      if (b.type === "rows" && answering) {
        // Only into rows the screen shows, adding one when more are asked for.
        for (let opened = 1; ; ) {
          const t = tableRows(b, fieldsOfBlock(d, b.id), (key) => s.screen(P)[key] !== undefined, true, opened);
          for (const row of t.rows) s.type(P, row.cells[0]!.key, "Invented");
          const filled = new Set(Object.keys(s.screen(P)).filter((k) => k.startsWith(`${b.id}.`)).map((k) => k.split(".")[1])).size;
          if (filled >= (b.minRows ?? 1) || t.more === null) break;
          opened = t.more;
        }
      }
    };
    const done = new Set<string>();
    for (;;) {
      const next = visibleParts(d, s.screen(P)).flatMap((p) => p.blocks).find((b) => !done.has(b.id));
      if (!next) break;
      done.add(next.id);
      fill(next);
    }
    const shown = visibleParts(d, s.screen(P));
    for (const { part } of shown) s.tick(P, part.id);

    if (answering) {
      const check = checkAnswers(d, s.screen(P), "submit");
      assert.deepEqual(check.ok ? [] : check.problems, [], name);
      const listed = checkCards(shown.flatMap((p) => p.blocks), s.screen(P)).flatMap((c) => c.lines.map((l) => l.key));
      for (const key of Object.keys(s.screen(P))) assert.ok(listed.includes(key), `${name}: ${key} is on the check page`);
      assert.ok(s.submit(P, s.screen(P), []), name);
    } else {
      assert.deepEqual(partsProgress(d, {}, s.done(P)).parts.filter((p) => !p.finished), [], name);
      s.finish(P);
      assert.ok(s.waiting().some((r) => r.change.kind === "finish"), name);
    }
  }
  console.log(`# ${names.length} definitions filled in`);
});
