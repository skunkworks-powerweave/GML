// The workbook content loader (spec 174, WP 2.4): a folder outside the repository becomes DRAFTS, never a
// publication. Against Postgres, with invented files written to a temporary folder. All text is invented.

import { stubSupabaseServer } from "./_ui.js";
import { closeAppDb } from "./_server-actions.js";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Client } from "pg";
import { needsDatabase, withClient } from "./_harness.js";
import { appDb } from "./_review-world.js";
import { ASCEND, definition, workbookWorld } from "./_workbook-world.js";

stubSupabaseServer();
const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const lib = () => import("../../apps/web/src/lib/workbook/load.ts");
const WEB = fileURLToPath(new URL("../../apps/web/", import.meta.url));
const LABEL = "DEMO, invented for a test";

type World = Awaited<ReturnType<typeof workbookWorld>>;
type Json = Record<string, unknown>;

/** A content folder for one test, in this world's own module codes, and its cleanup. */
function content(x: World) {
  const dir = mkdtempSync(join(tmpdir(), "wb-load-"));
  const code = `L${x.t.slice(-8)}`;
  const modules = `(SELECT id FROM workbook_modules WHERE code = $1)`;
  const activities = `(SELECT id FROM workbook_activities WHERE module_id IN ${modules})`;
  // Last registered runs first.
  for (const sql of [
    `DELETE FROM workbook_modules WHERE code = $1`,
    `DELETE FROM workbook_activities WHERE module_id IN ${modules}`,
    `DELETE FROM workbook_activity_versions WHERE activity_id IN ${activities}`,
    `DELETE FROM workbook_version_media WHERE version_id IN (SELECT id FROM workbook_activity_versions WHERE activity_id IN ${activities})`,
  ]) {
    x.f.defer(sql, [code]);
  }
  x.f.defer(`DELETE FROM learning_media WHERE title LIKE $1`, [`Loaded ${x.t}%`]);

  const write = (name: string, value: unknown) => writeFileSync(join(dir, name), typeof value === "string" ? value : JSON.stringify(value));
  const moduleList = (more: Json = {}) =>
    write("modules.json", { source: "demo", programme: "ASCEND", modules: [{ code, position: 1, title: { en: "Invented module" }, outcomes: [{ en: "Invented outcome" }] }], ...more });
  const file = (activity: string, position: number, more: Json = {}): Json => {
    const value = { source: "demo", module: code, code: activity, position, phase: "in", minutes: 10, required: true, donePolicy: "submit", label: LABEL, definition: definition([], `Invented ${activity}`), ...more };
    write(`${activity}.json`, value);
    return value;
  };
  return { dir, code, write, modules: moduleList, file, gone: () => rmSync(dir, { recursive: true, force: true }) };
}

const world = (label: string, body: (x: World, k: ReturnType<typeof content>, c: Client) => Promise<void>) =>
  withClient(async (c) => {
    const x = await workbookWorld(c, label);
    const k = content(x);
    try {
      k.modules();
      await body(x, k, c);
    } finally {
      k.gone();
      await x.finish();
    }
  });

const load = async (x: World, dir: string, opts: { only?: string[]; media?: Record<string, string> } = {}) =>
  (await lib()).loadWorkbook(appDb(), { id: x.admin, role: "programme_admin" }, dir, opts);

/** The activities of this folder's module as stored, in their order, with every version of each. */
async function stored(c: Client, code: string) {
  const { rows } = await c.query(
    `SELECT a.id, a.code, a.position, a.done_policy, a.required, a.session_phase, a.minutes, v.id AS version_id, v.version_no, v.definition, v.published_at
       FROM workbook_modules m JOIN workbook_activities a ON a.module_id = m.id LEFT JOIN workbook_activity_versions v ON v.activity_id = a.id
      WHERE m.code = $1 AND m.programme_id = $2 ORDER BY a.position, v.version_no`,
    [code, ASCEND],
  );
  return rows as { id: string; code: string; position: number; done_policy: string; required: boolean; session_phase: string | null; minutes: number | null; version_id: string; version_no: number; definition: ReturnType<typeof definition>; published_at: Date | null }[];
}
const blocks = (d: ReturnType<typeof definition>) => d.parts.flatMap((p) => p.blocks.map((b) => b.id));
const codes = (r: { problems: { file: string; code: string }[] }) => r.problems.map((p) => `${p.file} ${p.code}`);
const publish = async (x: World, c: Client, activityId: string) =>
  c.query(`UPDATE workbook_activity_versions SET published_at = now(), published_by_user_id = $2, content_sha256 = repeat('a', 64) WHERE activity_id = $1 AND published_at IS NULL`, [activityId, x.admin]);

test("files become drafts, in file order, with the demo label in every language of the title; a second run changes nothing", { skip }, async () => {
  await world("load1", async (x, k, c) => {
    const two = definition([], "Invented second") as Json;
    two.title = { en: "Invented second", hi: "आविष्कृत दूसरा" };
    k.file("A2", 2, { definition: two, donePolicy: "confirm", required: false, phase: "before", minutes: 5 });
    k.file("A1", 1);

    const first = await load(x, k.dir);
    assert.deepEqual(first.problems, []);
    assert.deepEqual(first.activities, { created: 2, updated: 0, unchanged: 0 });
    assert.equal(first.modules.created, 1);

    const rows = await stored(c, k.code);
    assert.deepEqual(rows.map((r) => [r.code, r.position, r.done_policy, r.required, r.session_phase, r.minutes]), [
      ["A1", 1, "submit", true, "in", 10],
      ["A2", 2, "confirm", false, "before", 5],
    ]);
    assert.ok(rows.every((r) => r.published_at === null && r.version_no === 1), "drafts only");
    assert.deepEqual(rows[1]!.definition.title, { en: `Invented second (${LABEL})`, hi: `आविष्कृत दूसरा (${LABEL})` });

    const audits = async () => (await c.query(`SELECT count(*)::int AS n FROM audit_log WHERE user_id = $1`, [x.admin])).rows[0].n as number;
    const before = await audits();
    assert.ok(before > 0, "the loader's changes are audited as the administrator's");
    const again = await load(x, k.dir);
    assert.deepEqual(again.problems, []);
    assert.deepEqual(again.activities, { created: 0, updated: 0, unchanged: 2 });
    assert.deepEqual(again.modules, { created: 0, updated: 0, unchanged: 1 });
    assert.equal(await audits(), before, "nothing written the second time");
    assert.deepEqual((await stored(c, k.code)).map((r) => [r.code, r.version_no]), [["A1", 1], ["A2", 1]]);
  });
});

test("a file with a problem is listed and skipped, the others are loaded; a later load puts them in their places; --only names the files wanted", { skip }, async () => {
  await world("load2", async (x, k, c) => {
    const bad = definition() as ReturnType<typeof definition> & { parts: { blocks: Json[] }[] };
    bad.parts[0]!.blocks.push({ id: "later", type: "matrix" });
    k.file("A1", 1, { definition: bad });
    k.file("A2", 2, { source: undefined });
    k.file("A3", 3, { label: undefined });
    k.file("A4", 4, { source: "gml-approved" });
    k.file("A5", 5, { module: "nowhere" });
    k.write("A6.json", "{ not json");
    k.file("A7", 7);
    k.file("A8", 8, { donePolicy: "whenever" });

    const r = await load(x, k.dir);
    assert.deepEqual(codes(r).sort(), [
      "A1.json unknown_type",
      "A2.json not_marked",
      "A3.json label_missing",
      "A4.json label_on_approved",
      "A5.json unknown_module",
      "A6.json bad_json",
      "A8.json bad_values",
    ]);
    assert.equal(r.problems.find((p) => p.file === "A1.json")!.where, "parts.0.blocks.2.type");
    assert.deepEqual((await stored(c, k.code)).map((a) => a.code), ["A7"]);

    k.file("A1", 1);
    const only = await load(x, k.dir, { only: ["A1"] });
    assert.deepEqual(only.problems, [], "files not named are not read for problems");
    assert.deepEqual(only.activities, { created: 1, updated: 0, unchanged: 0 });
    assert.deepEqual((await stored(c, k.code)).map((a) => [a.code, a.position]), [["A1", 1], ["A7", 2]], "the file's order, not the order of loading");

    assert.deepEqual(codes(await load(x, k.dir, { only: ["ZZ"] })), ["--only unknown_code"]);
  });
});

test("an approved file has no label, and modules.json must be marked too", { skip }, async () => {
  await world("load3", async (x, k, c) => {
    k.file("A1", 1, { source: "gml-approved", label: undefined });
    assert.deepEqual((await load(x, k.dir)).problems, []);
    assert.deepEqual((await stored(c, k.code))[0]!.definition.title, { en: "Invented A1" });

    k.modules({ source: "somebody" });
    k.file("A2", 2);
    assert.deepEqual(codes(await load(x, k.dir)), ["modules.json not_marked"]);
    assert.equal((await stored(c, k.code)).length, 1, "nothing was loaded");
  });
});

test("a published version is never changed: changed text becomes a draft of version 2, unchanged text nothing", { skip }, async () => {
  await world("load4", async (x, k, c) => {
    k.file("A1", 1);
    await load(x, k.dir);
    const [a] = await stored(c, k.code);
    await publish(x, c, a!.id);
    const published = (await stored(c, k.code))[0]!;

    assert.deepEqual((await load(x, k.dir)).activities, { created: 0, updated: 0, unchanged: 1 });
    assert.equal((await stored(c, k.code)).length, 1, "no new version for the same text");

    k.file("A1", 1, { definition: definition([], "Invented, reworded") });
    assert.deepEqual((await load(x, k.dir)).activities, { created: 0, updated: 1, unchanged: 0 });
    const after = await stored(c, k.code);
    assert.deepEqual(after.map((r) => [r.version_no, r.published_at === null]), [[1, false], [2, true]]);
    assert.deepEqual([after[0]!.definition, after[0]!.published_at], [published.definition, published.published_at]);
    assert.equal(after[1]!.definition.title.en, `Invented, reworded (${LABEL})`);

    // Minutes have no version: once released, people would see them change.
    k.file("A1", 1, { minutes: 20 });
    assert.deepEqual((await load(x, k.dir)).problems, []);
    await x.release(a!.id, a!.version_id, "submit");
    k.file("A1", 1, { minutes: 45 });
    const refused = await load(x, k.dir);
    assert.deepEqual([codes(refused), refused.problems[0]!.where], [["A1.json released"], "minutes"]);
    assert.equal((await stored(c, k.code))[0]!.minutes, 20);
  });
});

test("named media: the block is left out until --media gives its id, then appears; unknown names and ids stop everything", { skip }, async () => {
  await world("load5", async (x, k, c) => {
    k.file("A1", 1, { definition: definition(["@invented-film"], "Invented with a film") });
    const without = await load(x, k.dir);
    assert.deepEqual(without.problems, []);
    assert.deepEqual(without.leftOut, [{ file: "A1.json", block: "video-1", name: "invented-film" }]);
    const [a] = await stored(c, k.code);
    assert.ok(!blocks(a!.definition).includes("video-1"));
    await publish(x, c, a!.id);

    const film = await x.media({ title: `Loaded ${x.t} film` });
    const wrong = await load(x, k.dir, { media: { "invented-film": film, "invented-flim": film } });
    assert.deepEqual(codes(wrong), ["--media unknown_media_name"]);
    const gone = await load(x, k.dir, { media: { "invented-film": "00000000-0000-0000-0000-0000000000ff" } });
    assert.deepEqual(codes(gone), ["--media media_not_found"]);
    assert.deepEqual(codes(await load(x, k.dir, { media: { "invented-film": "not-an-id" } })), ["--media media_not_found"]);
    assert.equal((await stored(c, k.code)).length, 1, "nothing was written by the refused runs");

    const withIt = await load(x, k.dir, { media: { "invented-film": film } });
    assert.deepEqual([withIt.problems, withIt.leftOut, withIt.activities.updated], [[], [], 1]);
    const after = await stored(c, k.code);
    assert.deepEqual(after.map((r) => [r.version_no, r.published_at === null]), [[1, false], [2, true]], "version 2, version 1 as it was");
    assert.ok(!blocks(after[0]!.definition).includes("video-1"));
    const video = after[1]!.definition.parts[0]!.blocks.find((b) => b.id === "video-1") as { mediaId?: string };
    assert.equal(video.mediaId, film);
  });
});

test("named media: a part left empty, or a block that hangs on the one left out, is a problem and the file is skipped", { skip }, async () => {
  await world("load6", async (x, k, c) => {
    const alone = definition() as ReturnType<typeof definition> & { parts: { id: string; title: Json; blocks: Json[] }[] };
    alone.parts.push({ id: "watch", title: { en: "Watch" }, blocks: [{ id: "film", type: "video", mediaId: "@invented-film", title: { en: "Invented film" } }] });
    k.file("A1", 1, { definition: alone });
    const hangs = definition(["@invented-film"]) as ReturnType<typeof definition> & { parts: { blocks: Json[] }[] };
    hangs.parts[1]!.blocks.push({ id: "more", type: "text", body: { en: "Invented" }, showIf: { block: "video-1", is: ["yes"] } });
    k.file("A2", 2, { definition: hangs });

    // A task that is only a film and a sentence about it: without the film there is nothing to do.
    const filmPage = { ...definition(), parts: [{ id: "watch", title: { en: "Watch" }, blocks: [{ id: "film", type: "video", mediaId: "@invented-film", title: { en: "Invented film" } }, { id: "info", type: "text", body: { en: "Invented" } }] }] };
    k.file("A3", 3, { definition: filmPage });

    const r = await load(x, k.dir);
    assert.deepEqual(codes(r).sort(), ["A1.json part_empty_without_media", "A2.json bad_show_if", "A3.json part_empty_without_media"]);
    assert.equal((await stored(c, k.code)).length, 0);
  });
});

test("media.json makes pending records once, never approved; videos are refused", { skip }, async () => {
  await world("load7", async (x, k, c) => {
    k.write("media.json", {
      source: "demo",
      media: [
        { kind: "link", title: `Loaded ${x.t} link`, attribution: "Invented author" },
        { kind: "video", title: `Loaded ${x.t} video` },
      ],
    });
    const r = await load(x, k.dir);
    assert.deepEqual(codes(r), ["media.json wrong_kind"]);
    assert.equal(r.media.created.length, 1);
    const again = await load(x, k.dir);
    assert.deepEqual([again.media.created.length, again.media.unchanged], [0, 1]);
    const { rows } = await c.query(`SELECT id, kind, rights_status, attribution FROM learning_media WHERE title LIKE $1`, [`Loaded ${x.t}%`]);
    assert.deepEqual(rows, [{ id: r.media.created[0]!.id, kind: "link", rights_status: "pending", attribution: "Invented author" }]);
  });
});

test("the command refuses a remote database and a folder inside the repository, and exits non-zero when a file was skipped", { skip }, async () => {
  await world("load8", async (x, k, c) => {
    const email = (await c.query(`SELECT email FROM users WHERE id = $1`, [x.admin])).rows[0].email as string;
    const tsx = createRequire(join(WEB, "package.json")).resolve("tsx/cli");
    const run = (args: string[], url = process.env.DATABASE_URL!) =>
      spawnSync(process.execPath, [tsx, join(WEB, "scripts", "load-workbook.ts"), ...args], { cwd: WEB, encoding: "utf8", env: { ...process.env, DATABASE_URL: url }, timeout: 120_000 });
    k.file("A1", 1);

    for (const url of ["postgres://u:secret-word@db.example.invalid:5432/asc_x", "postgres://u:secret-word@localhost:5432/asc_x?host=db.example.invalid"]) {
      for (const args of [[k.dir, "--as", email], [k.dir, "--as", email, "--allow-host", "other.example.invalid"]]) {
        const r = run(args, url);
        assert.equal(r.status, 2, r.stdout + r.stderr);
        assert.match(r.stderr, /^refused: .*db\.example\.invalid/m);
        assert.ok(!(r.stdout + r.stderr).includes("secret-word"), "no password in the output");
      }
    }
    const inside = run([join(WEB, "src"), "--as", email]);
    assert.equal(inside.status, 2, inside.stdout + inside.stderr);
    assert.match(inside.stderr, /inside the repository/);
    const nobody = run([k.dir, "--as", "nobody@example.invalid"]);
    assert.equal(nobody.status, 2, nobody.stdout + nobody.stderr);
    const off = await x.f.user("programme_admin", "off");
    await c.query(`UPDATE users SET active = false WHERE id = $1`, [off]);
    const switchedOff = run([k.dir, "--as", (await c.query(`SELECT email FROM users WHERE id = $1`, [off])).rows[0].email as string]);
    assert.equal(switchedOff.status, 2, switchedOff.stdout + switchedOff.stderr);
    assert.match(switchedOff.stderr, /^refused: --as names no active/m);
    assert.equal((await stored(c, k.code)).length, 0, "nothing written by any refusal");

    const ok = run([k.dir, "--as", email]);
    assert.equal(ok.status, 0, ok.stdout + ok.stderr);
    assert.match(ok.stdout, new RegExp(`^database: ${new URL(process.env.DATABASE_URL!).pathname.slice(1)} on `, "m"));
    assert.match(ok.stdout, /activities: 1 created, 0 updated, 0 unchanged/);

    k.file("A2", 2, { definition: definition(["@invented-film"]) });
    k.file("A3", 3, { source: undefined });
    const some = run([k.dir, "--as", email]);
    assert.equal(some.status, 1, some.stdout + some.stderr);
    assert.match(some.stdout, /activities: 1 created, 0 updated, 1 unchanged/);
    assert.match(some.stdout, /left out: A2\.json video-1, no media for @invented-film/);
    assert.match(some.stdout, /problem: A3\.json not_marked/);
  });
});
