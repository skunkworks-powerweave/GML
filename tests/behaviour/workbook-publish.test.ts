// ASCEND workbook curriculum and publishing (spec 174; plan D8, E4), against the
// real database: who may, drafts two administrators share, every problem that
// stops a publish, and that publishing changes no cohort. All text is invented.

import { stubSupabaseServer } from "./_ui.js";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import type { Client } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { connect, needsDatabase, withClient } from "./_harness.js";
import { closeAppDb } from "./_server-actions.js";
import { answersOf, ASCEND, definition, workbookWorld } from "./_workbook-world.js";

stubSupabaseServer();
const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const curriculum = () => import("../../apps/web/src/lib/workbook/curriculum.ts");
const publishing = () => import("../../apps/web/src/lib/workbook/publish.ts");
const shared = () => import("../../packages/shared/src/workbook/index.ts");

type World = Awaited<ReturnType<typeof workbookWorld>>;
type Db = Parameters<Awaited<ReturnType<typeof publishing>>["publishVersion"]>[0];
type Said = { ok: boolean; error?: string };
const said = (r: Said) => (r.ok ? "ok" : r.error!);
const adminOf = (x: World) => ({ id: x.admin, role: "programme_admin" });

/** A world whose modules made through the library are removed too. */
const inWorld = (label: string, body: (x: World, db: Db, c: Client) => Promise<void>) =>
  withClient(async (c) => {
    const x = await workbookWorld(c, label);
    // Registered first, so it runs after the world's own rows are gone.
    const made = `SELECT id FROM workbook_modules WHERE code LIKE $1`;
    const like = [`%${x.t.slice(-6)}`];
    x.f.defer(`DELETE FROM workbook_modules WHERE code LIKE $1`, like);
    x.f.defer(`DELETE FROM workbook_activities WHERE module_id IN (${made})`, like);
    x.f.defer(`DELETE FROM workbook_activity_versions WHERE activity_id IN (SELECT id FROM workbook_activities WHERE module_id IN (${made}))`, like);
    x.f.defer(
      `DELETE FROM workbook_version_media WHERE version_id IN (SELECT v.id FROM workbook_activity_versions v JOIN workbook_activities a ON a.id = v.activity_id WHERE a.module_id IN (${made}))`,
      like,
    );
    try {
      await body(x, drizzle(c) as unknown as Db, c);
    } finally {
      await x.finish();
    }
  });

const code = (x: World, n: string) => `${n}-${x.t.slice(-6)}`;
const sha = async (value: unknown) => createHash("sha256").update((await shared()).canonicalJson(value)).digest("hex");

const versionsOf = async (c: Client, activity: string) =>
  (await c.query(`SELECT id, version_no AS no, published_at IS NOT NULL AS published, content_sha256 AS sha, note, published_by_user_id AS by FROM workbook_activity_versions WHERE activity_id = $1 ORDER BY version_no`, [activity])).rows;
const auditOf = async (c: Client, entityId: string) => (await c.query(`SELECT action, metadata, user_id FROM audit_log WHERE entity_id = $1 ORDER BY created_at, action`, [entityId])).rows;

/** Resolves once the server says `client` is waiting for a lock. */
async function waiting(c: Client, client: Client) {
  const pid = (client as unknown as { processID: number }).processID;
  for (const until = Date.now() + 10_000; ; ) {
    if ((await c.query("SELECT cardinality(pg_blocking_pids($1)) AS n", [pid])).rows[0].n > 0) return;
    assert.ok(Date.now() < until, "it waits for the lock");
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** `hold` takes a lock in an open transaction; `first` and `second` queue behind it, each on its own connection. */
async function queued<A, B>(c: Client, hold: (blocker: Client) => Promise<unknown>, first: (db: Db) => Promise<A>, second: (db: Db) => Promise<B>) {
  const [blocker, a, b] = [await connect(), await connect(), await connect()];
  try {
    await blocker.query("BEGIN");
    await hold(blocker);
    const one = first(drizzle(a) as unknown as Db);
    one.catch(() => undefined);
    await waiting(c, a);
    const two = second(drizzle(b) as unknown as Db);
    two.catch(() => undefined);
    await waiting(c, b);
    await blocker.query("COMMIT");
    return [await one, await two] as const;
  } finally {
    await Promise.all([blocker.end(), a.end(), b.end()]);
  }
}

test("only programme and super administrators: every curriculum and publishing function refuses the rest and writes nothing", { skip }, async () => {
  await inWorld("wbp-roles", async (x, db, c) => {
    const k = await curriculum();
    const p = await publishing();
    const activityId = await x.activity("submit");
    await x.version(activityId, { publish: false });
    const before = async () =>
      (await c.query(`SELECT (SELECT count(*) FROM workbook_modules)::int AS m, (SELECT count(*) FROM workbook_activities)::int AS a, (SELECT count(*) FROM workbook_activity_versions WHERE published_at IS NOT NULL)::int AS v, (SELECT count(*) FROM audit_log)::int AS log`)).rows[0];
    const was = await before();
    const content = { title: { en: "Invented" }, outcomes: [] };
    for (const role of ["teacher", "mentor", "observer", "member", "", "admin"]) {
      const actor = { id: x.admin, role };
      const calls: Record<string, () => Promise<Said>> = {
        createModule: () => k.createModule(db, actor, { code: code(x, "no"), content }),
        updateModule: () => k.updateModule(db, actor, { moduleId: x.module, content }),
        correctModule: () => k.correctModule(db, actor, { moduleId: x.module, content }),
        orderModules: () => k.orderModules(db, actor, { moduleIds: [x.module] }),
        archiveModule: () => k.archiveModule(db, actor, { moduleId: x.module, archived: true }),
        createActivity: () => k.createActivity(db, actor, { moduleId: x.module, code: "no", donePolicy: "submit" }),
        updateActivity: () => k.updateActivity(db, actor, { activityId, minutes: 5 }),
        orderActivities: () => k.orderActivities(db, actor, { moduleId: x.module, activityIds: [activityId] }),
        archiveActivity: () => k.archiveActivity(db, actor, { activityId, archived: true }),
        readDraft: () => k.readDraft(db, actor, { activityId }),
        saveDraft: () => k.saveDraft(db, actor, { activityId, definition: definition(), base: null }),
        publishVersion: () => p.publishVersion(db, actor, { activityId }),
        draftProblems: () => p.draftProblems(db, actor, { activityId }),
      };
      for (const [name, call] of Object.entries(calls)) assert.equal(said(await call()), "forbidden", `${role || "no role"}: ${name}`);
    }
    assert.deepEqual(await before(), was);
    // A super administrator may.
    assert.equal(said(await k.updateActivity(db, { id: x.admin, role: "super_admin" }, { activityId, minutes: 5 })), "ok");
  });
});

test("modules and activities: create, edit, order, archive; released wording changes only by a correction that keeps the old text", { skip }, async () => {
  await inWorld("wbp-content", async (x, db, c) => {
    const k = await curriculum();
    const admin = adminOf(x);
    const first = { title: { en: "Invented first title" }, outcomes: [{ en: "Invented outcome" }] };
    const made = await k.createModule(db, admin, { code: code(x, "one"), content: first });
    assert.ok(made.ok, said(made));
    const moduleId = made.moduleId;
    assert.equal(said(await k.createModule(db, admin, { code: code(x, "one"), content: first })), "code_taken");
    for (const bad of [{ title: { en: "  " }, outcomes: [] }, { title: { en: "A" } }, { title: { en: "A\u0000B" }, outcomes: [] }, { title: { en: "A" }, outcomes: [], extra: 1 }]) {
      assert.equal(said(await k.createModule(db, admin, { code: code(x, "bad"), content: bad as never })), "invalid", JSON.stringify(bad));
    }
    assert.equal(said(await k.createModule(db, admin, { code: "", content: first })), "invalid");

    // Before anything is released, the wording is simply edited.
    const second = { title: { en: "Invented second title" }, outcomes: [] };
    assert.equal(said(await k.updateModule(db, admin, { moduleId, content: second })), "ok");

    const a1 = await k.createActivity(db, admin, { moduleId, code: "1", donePolicy: "submit", minutes: 10, sessionPhase: "before" });
    const a2 = await k.createActivity(db, admin, { moduleId, code: "2", donePolicy: "confirm", required: false });
    assert.ok(a1.ok && a2.ok);
    assert.equal(said(await k.createActivity(db, admin, { moduleId, code: "1", donePolicy: "submit" })), "code_taken");
    assert.equal(said(await k.createActivity(db, admin, { moduleId, code: "3", donePolicy: "maybe" as never })), "invalid");
    assert.equal(said(await k.createActivity(db, admin, { moduleId: randomUUID(), code: "3", donePolicy: "submit" })), "not_found");
    const rows = async () => (await c.query(`SELECT code, position, required, done_policy AS policy, minutes, session_phase AS phase FROM workbook_activities WHERE module_id = $1 ORDER BY position`, [moduleId])).rows;
    assert.deepEqual(await rows(), [
      { code: "1", position: 1, required: true, policy: "submit", minutes: 10, phase: "before" },
      { code: "2", position: 2, required: false, policy: "confirm", minutes: null, phase: null },
    ]);

    // Order: the whole list, so that a repeat and a stale page cannot shuffle it.
    assert.equal(said(await k.orderActivities(db, admin, { moduleId, activityIds: [a2.activityId, a1.activityId] })), "ok");
    assert.equal(said(await k.orderActivities(db, admin, { moduleId, activityIds: [a2.activityId, a1.activityId] })), "ok", "repeated");
    assert.deepEqual((await rows()).map((r) => r.code), ["2", "1"]);
    assert.equal(said(await k.orderActivities(db, admin, { moduleId, activityIds: [a1.activityId] })), "conflict", "one is missing from the list");
    assert.equal(said(await k.orderActivities(db, admin, { moduleId, activityIds: [a1.activityId, a1.activityId] })), "conflict");

    const other = await k.createModule(db, admin, { code: code(x, "two"), content: first });
    assert.ok(other.ok);
    const live = (await c.query(`SELECT id FROM workbook_modules WHERE programme_id = $1 AND archived_at IS NULL ORDER BY position, code`, [ASCEND])).rows.map((r) => r.id as string);
    assert.equal(said(await k.orderModules(db, admin, { moduleIds: [...live].reverse() })), "ok");
    assert.equal(said(await k.orderModules(db, admin, { moduleIds: live.slice(1) })), "conflict");

    assert.equal(said(await k.updateActivity(db, admin, { activityId: a1.activityId, code: "1b", minutes: null, required: false, sessionPhase: null, donePolicy: "approve" })), "ok");
    assert.deepEqual((await rows()).find((r) => r.code === "1b"), { code: "1b", position: 2, required: false, policy: "approve", minutes: null, phase: null });

    // Released: the module's wording and both codes are fixed; a correction records what was there.
    const version = await x.version(a1.activityId);
    await x.release(a1.activityId, version, "submit");
    const third = { title: { en: "Invented third title" }, outcomes: [] };
    assert.equal(said(await k.updateModule(db, admin, { moduleId, content: third })), "released");
    assert.equal(said(await k.updateModule(db, admin, { moduleId, code: code(x, "six") })), "released");
    assert.equal(said(await k.updateModule(db, admin, { moduleId, content: second })), "ok", "the same wording again changes nothing");
    assert.equal(said(await k.updateActivity(db, admin, { activityId: a1.activityId, code: "9" })), "released");
    assert.equal(said(await k.updateActivity(db, admin, { activityId: a1.activityId, minutes: 20 })), "ok");
    assert.equal(said(await k.correctModule(db, admin, { moduleId, content: third })), "ok");
    assert.equal(said(await k.correctModule(db, admin, { moduleId, content: third })), "ok", "repeated");
    const corrections = (await auditOf(c, moduleId)).filter((r) => r.action === "workbook.module_corrected");
    assert.equal(corrections.length, 1);
    assert.deepEqual(corrections[0].metadata.old, second, "the old text is kept");
    assert.ok(!JSON.stringify(corrections[0].metadata).includes("third title"));
    assert.ok(
      (await auditOf(c, moduleId)).filter((r) => r.action !== "workbook.module_corrected").every((r) => !JSON.stringify(r.metadata).includes("Invented")),
      "no other audit row carries content",
    );

    assert.equal(said(await k.archiveActivity(db, admin, { activityId: a2.activityId, archived: true })), "ok");
    assert.equal(said(await k.archiveActivity(db, admin, { activityId: a2.activityId, archived: true })), "ok", "repeated");
    assert.equal(said(await k.archiveModule(db, admin, { moduleId, archived: true })), "ok");
    assert.equal(said(await k.archiveModule(db, admin, { moduleId: randomUUID(), archived: true })), "not_found");
    const archived = (await c.query(`SELECT (SELECT archived_at IS NOT NULL FROM workbook_modules WHERE id = $1) AS m, (SELECT archived_at IS NOT NULL FROM workbook_activities WHERE id = $2) AS a`, [moduleId, a2.activityId])).rows[0];
    assert.deepEqual(archived, { m: true, a: true });
    assert.equal((await auditOf(c, a2.activityId)).filter((r) => r.action === "workbook.activity_archived").length, 1);
  });
});

test("drafts: one for each activity; two administrators cannot overwrite each other and a repeat changes nothing", { skip }, async () => {
  await inWorld("wbp-draft", async (x, db, c) => {
    const k = await curriculum();
    const p = await publishing();
    const admin = adminOf(x);
    const activityId = await x.activity("submit");
    assert.deepEqual(await k.readDraft(db, admin, { activityId }), { ok: true, versionId: null, versionNo: 0, published: false, definition: null, hash: null });

    const d = (title: string) => definition([], title);
    const first = await k.saveDraft(db, admin, { activityId, definition: d("Invented A"), base: null });
    assert.ok(first.ok, said(first));
    assert.equal(first.hash, await sha(d("Invented A")));
    const read = await k.readDraft(db, admin, { activityId });
    assert.ok(read.ok);
    assert.deepEqual([read.versionId, read.versionNo, read.published, read.hash], [first.versionId, 1, false, first.hash]);
    assert.deepEqual(read.definition, d("Invented A"));

    const again = await k.saveDraft(db, admin, { activityId, definition: d("Invented A"), base: null });
    assert.deepEqual(again, { ok: true, versionId: first.versionId, versionNo: 1, hash: first.hash, changed: false }, "a repeat after a lost reply");
    const second = await k.saveDraft(db, admin, { activityId, definition: d("Invented B"), base: first.hash });
    assert.ok(second.ok && second.changed && second.versionId === first.versionId);
    assert.equal(said(await k.saveDraft(db, admin, { activityId, definition: d("Invented C"), base: first.hash })), "conflict", "made from the old draft");
    assert.equal(said(await k.saveDraft(db, admin, { activityId, definition: d("Invented C"), base: null })), "conflict");

    // At the same moment, from the same draft: one is taken.
    const results = await queued(
      c,
      (q) => q.query(`SELECT 1 FROM workbook_activities WHERE id = $1 FOR UPDATE`, [activityId]),
      (on) => k.saveDraft(on, admin, { activityId, definition: d("Invented mine"), base: second.hash }),
      (on) => k.saveDraft(on, admin, { activityId, definition: d("Invented yours"), base: second.hash }),
    );
    assert.deepEqual(results.map(said), ["ok", "conflict"]);
    assert.equal((await versionsOf(c, activityId)).length, 1);
    const kept = await k.readDraft(db, admin, { activityId });
    assert.equal(kept.ok && (kept.definition as { title: { en: string } }).title.en, "Invented mine");

    // A draft may be unfinished, but must be an object jsonb can hold.
    const unfinished = await k.saveDraft(db, admin, { activityId, definition: { schema: 1, parts: [] }, base: results[0].ok ? results[0].hash : null });
    assert.ok(unfinished.ok, said(unfinished));
    for (const bad of [null, "text", [1], { title: "a\u0000" }, { ["k\ud800"]: 1 }]) {
      assert.equal(said(await k.saveDraft(db, admin, { activityId, definition: bad as never, base: unfinished.hash })), "invalid", JSON.stringify(bad));
    }
    assert.equal(said(await k.saveDraft(db, admin, { activityId, definition: { big: "a".repeat(2_200_000) }, base: unfinished.hash })), "too_large");
    assert.equal(said(await k.saveDraft(db, admin, { activityId: randomUUID(), definition: d("x"), base: null })), "not_found");

    // After publishing, the next draft starts from the published version and no other.
    const finished = await k.saveDraft(db, admin, { activityId, definition: d("Invented done"), base: unfinished.hash });
    assert.ok(finished.ok);
    assert.equal(said(await p.publishVersion(db, admin, { activityId, seen: finished.hash })), "ok");
    assert.equal(said(await k.saveDraft(db, admin, { activityId, definition: d("Invented stale"), base: unfinished.hash })), "conflict");
    assert.equal(said(await k.saveDraft(db, admin, { activityId, definition: d("Invented stale"), base: null })), "conflict");
    const same = await k.saveDraft(db, admin, { activityId, definition: d("Invented done"), base: finished.hash });
    assert.ok(same.ok && !same.changed, "nothing to change: no new draft");
    const next = await k.saveDraft(db, admin, { activityId, definition: d("Invented next"), base: finished.hash });
    assert.ok(next.ok && next.versionNo === 2);
    assert.deepEqual((await versionsOf(c, activityId)).map((v) => [v.no, v.published]), [
      [1, true],
      [2, false],
    ]);
  });
});

test("publishing refuses each kind of problem, names it and publishes nothing", { skip }, async () => {
  await inWorld("wbp-problems", async (x, db, c) => {
    const p = await publishing();
    const admin = adminOf(x);
    const pending = await x.media({ kind: "text", rights_status: "pending" });
    const withdrawn = await x.media({ kind: "text", rights_status: "withdrawn", withdrawn_at: new Date().toISOString(), withdrawn_reason: "Invented" });
    const text = await x.media({ kind: "text" });

    type Def = ReturnType<typeof definition>;
    const changed = (edit: (d: Def) => void) => {
      const d = definition();
      edit(d);
      return d;
    };
    const reading = (mediaId: string) => changed((d) => void d.parts[0]!.blocks.push({ id: "read", type: "reading", title: { en: "Invented" }, sections: [], mediaId } as never));
    const cases: [string, unknown, string][] = [
      ["blank English", changed((d) => (d.title.en = "  ")), "empty"],
      ["missing English", changed((d) => (d.parts[0]!.title = { hi: "x" } as never)), "missing"],
      ["no parts", changed((d) => (d.parts = [])), "empty"],
      ["a type that does not exist", changed((d) => (d.parts[0]!.blocks[0]!.type = "poll")), "unknown_type"],
      ["a choice with nothing to choose", changed((d) => ((d.parts[1]!.blocks[0] as { options: unknown[] }).options = [])), "empty_choice"],
      ["media that is not there", reading(randomUUID()), "media_absent"],
      ["rights not approved", reading(pending), "media_not_approved"],
      ["rights withdrawn", reading(withdrawn), "media_not_approved"],
      ["a video block on a text record", changed((d) => void d.parts[0]!.blocks.push({ id: "clip", type: "video", mediaId: text, title: { en: "x" } } as never)), "media_wrong_kind"],
    ];
    for (const [label, def, expected] of cases) {
      const activityId = await x.activity("submit");
      await x.version(activityId, { definition: def, publish: false });
      const r = await p.publishVersion(db, admin, { activityId, seen: await sha(def) });
      assert.equal(said(r), "problems", label);
      assert.ok(!r.ok && r.problems!.some((q) => q.code === expected), `${label}: ${JSON.stringify(!r.ok && r.problems)}`);
      const listed = await p.draftProblems(db, admin, { activityId });
      assert.deepEqual(listed.ok && listed.problems, !r.ok && r.problems, `${label}: the page shows the same list`);
      assert.deepEqual((await versionsOf(c, activityId)).map((v) => [v.published, v.sha]), [[false, null]], label);
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM workbook_version_media m JOIN workbook_activity_versions v ON v.id = m.version_id WHERE v.activity_id = $1`, [activityId])).rows[0].n, 0, label);
    }
    const empty = await x.activity("submit");
    assert.equal(said(await p.publishVersion(db, admin, { activityId: empty })), "no_draft");
    assert.equal(said(await p.publishVersion(db, admin, { activityId: randomUUID() })), "not_found");
  });
});

test("publishing: a question keeps its id only with the same type and the same options", { skip }, async () => {
  await inWorld("wbp-ids", async (x, db) => {
    const k = await curriculum();
    const p = await publishing();
    const admin = adminOf(x);
    const activityId = await x.activity("submit");
    await x.version(activityId);
    type Def = ReturnType<typeof definition>;
    let base: string | null = await sha(definition());
    const attempt = async (edit: (d: Def) => void) => {
      const d = definition();
      edit(d);
      const saved = await k.saveDraft(db, admin, { activityId, definition: d, base });
      assert.ok(saved.ok, said(saved));
      base = saved.hash;
      return p.draftProblems(db, admin, { activityId });
    };
    const blocks = (d: Def) => d.parts[1]!.blocks as unknown as Record<string, unknown>[];
    const codes = async (edit: (d: Def) => void) => {
      const r = await attempt(edit);
      assert.ok(r.ok);
      return r.problems.map((q) => `${q.code} ${q.where}`);
    };
    // A private note's box under the same id as a shared question, and the other way round.
    assert.deepEqual(await codes((d) => Object.assign(blocks(d)[2]!, { type: "longText", required: false })), ["changed_question parts.1.blocks.2.id"]);
    assert.deepEqual(await codes((d) => void (blocks(d)[1] = { id: "why", type: "note", label: { en: "x" } })), ["changed_question parts.1.blocks.1.id"]);
    // One option more, one renamed: other options, so another question.
    assert.deepEqual(await codes((d) => void (blocks(d)[0]!.options as unknown[]).push({ id: "perhaps", label: { en: "x" } })), ["changed_question parts.1.blocks.0.id"]);
    // A tick box that takes the id of an old part would count as ticked already.
    assert.deepEqual(await codes((d) => void (d.parts[0]!.blocks[1] = { id: "think", type: "acknowledge", label: { en: "x" }, required: true } as never) || (d.parts[1]!.id = "think-2")), ["changed_question parts.0.blocks.1.id"]);
    // Wording, order of options and limits may change.
    assert.deepEqual(
      await codes((d) => {
        blocks(d)[1]!.label = { en: "Invented new wording" };
        (blocks(d)[0]!.options as unknown[]).reverse();
        blocks(d)[0]!.multiple = true;
      }),
      [],
    );
    assert.equal(said(await p.publishVersion(db, admin, { activityId, seen: base! })), "ok");
    // An id keeps its meaning across every published version, not only the last one.
    assert.deepEqual(await codes((d) => void blocks(d).splice(1, 1)), []);
    assert.equal(said(await p.publishVersion(db, admin, { activityId, seen: base! })), "ok");
    assert.deepEqual(await codes((d) => void (blocks(d)[1] = { id: "why", type: "note", label: { en: "x" } })), ["changed_question parts.1.blocks.1.id"]);
  });
});

test("publishing records the version, hash, media and person; ids only in the audit log; twice at once makes one version", { skip }, async () => {
  await inWorld("wbp-publish", async (x, db, c) => {
    const p = await publishing();
    const admin = adminOf(x);
    const activityId = await x.activity("submit");
    const [m1, m2] = [await x.media(), await x.media()];
    const def = definition([], "Invented MARKER title");
    def.parts[0]!.blocks.push(
      { id: "read-1", type: "reading", title: { en: "x" }, sections: [], mediaId: m1 } as never,
      { id: "read-2", type: "reading", title: { en: "x" }, sections: [], mediaId: m2 } as never,
      { id: "read-3", type: "reading", title: { en: "x" }, sections: [], mediaId: m1 } as never,
    );
    await x.version(activityId, { definition: def, publish: false });
    const draftId = (await versionsOf(c, activityId))[0].id;

    assert.equal(said(await p.publishVersion(db, admin, { activityId, seen: await sha(definition()) })), "conflict", "not the draft she previewed");
    assert.equal(said(await p.publishVersion(db, admin, { activityId, note: "n".repeat(501) })), "invalid");

    assert.equal(said(await p.publishVersion(db, admin, { activityId } as never)), "conflict", "a publish names the draft that was previewed");

    const results = await queued(
      c,
      (q) => q.query(`SELECT 1 FROM workbook_activities WHERE id = $1 FOR UPDATE`, [activityId]),
      async (on) => p.publishVersion(on, admin, { activityId, note: "Invented first", seen: await sha(def) }),
      async (on) => p.publishVersion(on, admin, { activityId, note: "Invented second", seen: await sha(def) }),
    );
    assert.deepEqual(results.map((r) => r.ok && [r.versionId, r.versionNo, r.changed]), [
      [draftId, 1, true],
      [draftId, 1, false],
    ]);
    assert.deepEqual(await versionsOf(c, activityId), [{ id: draftId, no: 1, published: true, sha: await sha(def), note: "Invented first", by: x.admin }]);
    const listed = (await c.query(`SELECT media_id FROM workbook_version_media WHERE version_id = $1 ORDER BY media_id`, [draftId])).rows.map((r) => r.media_id);
    assert.deepEqual(listed, [m1, m2].sort());
    const audit = await auditOf(c, draftId);
    assert.deepEqual(audit.map((r) => [r.action, r.user_id, r.metadata]), [["workbook.version_published", x.admin, { activityId, versionNo: 1, media: 2 }]]);

    // A published version never changes and is never deleted, whoever tries.
    await assert.rejects(c.query(`UPDATE workbook_activity_versions SET definition = '{}'::jsonb WHERE id = $1`, [draftId]), /published version never changes/);
    await assert.rejects(c.query(`UPDATE workbook_activity_versions SET note = 'x' WHERE id = $1`, [draftId]), /published version never changes/);
    await assert.rejects(c.query(`DELETE FROM workbook_activity_versions WHERE id = $1`, [draftId]), /published version never changes/);
    await assert.rejects(c.query(`DELETE FROM workbook_version_media WHERE version_id = $1`, [draftId]), /media list of a published version/);
  });
});

test("an audit row that cannot be written takes the change with it", { skip }, async () => {
  await inWorld("wbp-audit", async (x, db, c) => {
    const k = await curriculum();
    // Not an id: the audit row, the one place this function writes it, is refused.
    const ghost = { id: "not-an-id", role: "super_admin" };
    await assert.rejects(k.createModule(db, ghost, { code: code(x, "gho"), content: { title: { en: "Invented" }, outcomes: [] } }));
    assert.equal((await c.query(`SELECT count(*)::int AS n FROM workbook_modules WHERE code = $1`, [code(x, "gho")])).rows[0].n, 0);
  });
});

test("publishing changes no cohort: the same screens, the same counts, and a started person stays through three later versions", { skip }, async () => {
  await inWorld("wbp-nothing", async (x, db, c) => {
    const k = await curriculum();
    const p = await publishing();
    const admin = adminOf(x);
    const { workbookHome, activityState } = await import("../../apps/web/src/lib/workbook/state.ts");
    const { openActivity, saveAnswers } = await import("../../apps/web/src/lib/workbook/draft.ts");
    const w = await x.workbook("submit");
    const [started, fresh, done] = [await x.person("started"), await x.person("fresh"), await x.person("done")];
    assert.equal(said(await openActivity(db, started.user, w.activity, { versionId: w.version })), "ok");
    assert.equal(said(await saveAnswers(db, started.user, { activityId: w.activity, versionId: w.version, baseRevision: 0, base: {}, answers: answersOf("Invented mine") })), "ok");
    const handed = await x.draft(done, w, answersOf("Invented handed in"));
    await x.start(done, w);
    await x.submit(done, handed);

    const screens = async () =>
      JSON.stringify(
        await Promise.all(
          [started, fresh, done].map(async (person) => [await workbookHome(db, person.user), await activityState(db, person.user, w.activity)]),
        ),
      );
    // What was handed in: the answers and the exact wording they answered.
    const asSubmitted = async () => {
      const [row] = (await c.query(`SELECT s.answers, v.definition FROM assignment_submissions s JOIN workbook_activity_versions v ON v.id = s.activity_version_id WHERE s.id = $1`, [handed])).rows;
      return sha(row);
    };
    const [was, wasSubmitted] = [await screens(), await asSubmitted()];

    let base = await sha(definition());
    for (const n of [2, 3, 4]) {
      const saved = await k.saveDraft(db, admin, { activityId: w.activity, definition: definition([], `Invented version ${n}`), base });
      assert.ok(saved.ok, said(saved));
      base = saved.hash;
      assert.equal(said(await p.publishVersion(db, admin, { activityId: w.activity, seen: saved.hash })), "ok");
      assert.equal(await screens(), was, `after version ${n}: nobody's screen or count changes`);
    }
    assert.equal(await asSubmitted(), wasSubmitted);
    assert.deepEqual((await versionsOf(c, w.activity)).map((v) => v.published), [true, true, true, true]);
    assert.equal((await c.query(`SELECT version_id FROM workbook_releases WHERE id = $1`, [w.release])).rows[0].version_id, w.version);
  });
});

test("publishing waits for whoever is writing the draft row, and then refuses what it was not shown", { skip }, async () => {
  await inWorld("wbp-row", async (x, _db, c) => {
    const p = await publishing();
    const activityId = await x.activity("submit");
    const draftId = await x.version(activityId, { publish: false });
    const seen = await sha(definition());
    const [writer, publisher] = [await connect(), await connect()];
    try {
      await writer.query("BEGIN");
      await writer.query(`UPDATE workbook_activity_versions SET definition = $2::jsonb WHERE id = $1`, [draftId, JSON.stringify(definition([], "Invented other"))]);
      const answer = p.publishVersion(drizzle(publisher) as unknown as Db, adminOf(x), { activityId, seen });
      answer.catch(() => undefined);
      await waiting(c, publisher);
      await writer.query("COMMIT");
      assert.equal(said(await answer), "conflict");
      assert.deepEqual((await versionsOf(c, activityId)).map((v) => v.published), [false]);
    } finally {
      await Promise.all([writer.end(), publisher.end()]);
    }
  });
});

test("archived: closed for changes and publishing, with a way back; what a cohort has goes on", { skip }, async () => {
  await inWorld("wbp-archive", async (x, db, c) => {
    const k = await curriculum();
    const p = await publishing();
    const admin = adminOf(x);
    const { openActivity } = await import("../../apps/web/src/lib/workbook/draft.ts");
    const w = await x.workbook("submit");
    const her = await x.person("her");
    const saved = await k.saveDraft(db, admin, { activityId: w.activity, definition: definition([], "Invented two"), base: await sha(definition()) });
    assert.ok(saved.ok, said(saved));
    const content = { title: { en: "Invented other title" }, outcomes: [] };
    const publish = () => p.publishVersion(db, admin, { activityId: w.activity, seen: saved.hash });
    const save = () => k.saveDraft(db, admin, { activityId: w.activity, definition: definition([], "Invented three"), base: saved.hash });
    const update = () => k.updateActivity(db, admin, { activityId: w.activity, minutes: 7 });
    for (const [target, archive] of [
      ["activity", (archived: boolean) => k.archiveActivity(db, admin, { activityId: w.activity, archived })],
      ["module", (archived: boolean) => k.archiveModule(db, admin, { moduleId: x.module, archived })],
    ] as const) {
      assert.deepEqual(await archive(true), { ok: true, changed: true }, target);
      assert.deepEqual(await archive(true), { ok: true, changed: false }, target);
      assert.deepEqual([said(await publish()), said(await save()), said(await update())], ["archived", "archived", "archived"], target);
      if (target === "module") {
        assert.equal(said(await k.updateModule(db, admin, { moduleId: x.module, content })), "archived");
        assert.equal(said(await k.createActivity(db, admin, { moduleId: x.module, code: "new", donePolicy: "submit" })), "archived");
      }
      assert.equal(said(await openActivity(db, her.user, w.activity, { versionId: w.version })), "ok", "a running release goes on");
      assert.deepEqual(await archive(false), { ok: true, changed: true }, target);
      assert.deepEqual(await archive(false), { ok: true, changed: false }, target);
    }
    assert.deepEqual([said(await publish()), said(await save()), said(await update())], ["ok", "ok", "ok"]);
    assert.deepEqual((await auditOf(c, w.activity)).map((r) => r.action), ["workbook.activity_archived", "workbook.activity_unarchived", "workbook.activity_updated"]);
    assert.deepEqual((await auditOf(c, x.module)).map((r) => r.action), ["workbook.module_archived", "workbook.module_unarchived"]);
  });
});
