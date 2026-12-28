// ASCEND workbook media (spec 174; plan E4 "Rights withdrawn", E5, E6), against the
// real database: the rights record, captions, chapters and transcript, the
// offline permission, withdrawal, and what a player is given. All text is invented.

import { stubSupabaseServer } from "./_ui.js";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { connect, needsDatabase, withClient } from "./_harness.js";
import { closeAppDb, outcome, signIn } from "./_server-actions.js";
import { ASCEND, definition, workbookWorld, type Person } from "./_workbook-world.js";

stubSupabaseServer();
const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const media = () => import("../../apps/web/src/lib/workbook/media.ts");
const publishing = () => import("../../apps/web/src/lib/workbook/publish.ts");
const access = () => import("../../apps/web/src/lib/workbook/access.ts");
const authz = () => import("../../apps/web/src/lib/authz.ts");
const playlist = () => import("../../apps/web/src/app/api/media/playlist/[id]/route.ts");

type World = Awaited<ReturnType<typeof workbookWorld>>;
type Db = Parameters<Awaited<ReturnType<typeof media>>["addMedia"]>[0];
type Said = { ok: boolean; error?: string };
const said = (r: Said) => (r.ok ? "ok" : r.error!);
const adminOf = (x: World) => ({ id: x.admin, role: "programme_admin" });
const istToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

const inWorld = (label: string, body: (x: World, db: Db, c: Client) => Promise<void>) =>
  withClient(async (c) => {
    const x = await workbookWorld(c, label);
    // Records made through the library: removed after the versions that use them, before their videos and files.
    x.f.defer(`DELETE FROM learning_media WHERE title LIKE $1`, [`%${x.t}`]);
    try {
      await body(x, drizzle(c) as unknown as Db, c);
    } finally {
      signIn(null);
      await x.finish();
    }
  });

async function file(x: World, values: Record<string, unknown> = {}) {
  return x.f.row("files", { bucket: "pdfs", object_key: `test/${x.t}/${randomUUID()}.pdf`, mime_type: "application/pdf", kind: "pdf", status: "stored", owner_user_id: x.admin, ...values });
}
async function video(x: World, values: Record<string, unknown> = {}) {
  const original = await x.f.row("files", { bucket: "videos-original", object_key: `test/${x.t}/${randomUUID()}.mp4`, mime_type: "video/mp4", kind: "video_original", status: "stored" });
  const ready = { status: "ready", hls_master_key: `test/${x.t}/index.m3u8`, verified_at: new Date().toISOString() };
  return x.f.row("video_submissions", { file_id: original, source: "direct", ...ready, duration_sec: 90, context_type: "generic", submitted_by_user_id: x.admin, ...values });
}
const record = async (c: Client, id: string) =>
  (
    await c.query(
      `SELECT kind, rights_status AS rights, licence, attribution, offline_allowed AS offline, captions, chapters, transcript, withdrawn_reason AS reason, withdrawn_at IS NOT NULL AS withdrawn FROM learning_media WHERE id = $1`,
      [id],
    )
  ).rows[0];
const auditOf = async (c: Client, entityId: string) => (await c.query(`SELECT action, metadata FROM audit_log WHERE entity_id = $1 ORDER BY created_at, action`, [entityId])).rows;

/** The draft as an editor would have it: what `publishVersion` takes as `seen`. */
async function seenOf(db: Db, x: World, activityId: string): Promise<string> {
  const { readDraft } = await import("../../apps/web/src/lib/workbook/curriculum.ts");
  const r = await readDraft(db as never, adminOf(x), { activityId });
  assert.ok(r.ok);
  return r.hash!;
}

/** Resolves once the server says `client` is waiting for a lock. */
async function blocked(c: Client, client: Client) {
  const pid = (client as unknown as { processID: number }).processID;
  for (let n = 0; (await c.query("SELECT cardinality(pg_blocking_pids($1)) AS n", [pid])).rows[0].n === 0; n++) {
    assert.ok(n < 500, "it waits for the lock");
    await new Promise((r) => setTimeout(r, 20));
  }
}

const vtt = `WEBVTT

NOTE an invented note

intro
00:00.000 --> 00:02.500 align:start
Invented first line
and its second line

00:00:03.000 --> 00:00:05.000
Fish &amp; chips
`;
const cues = [
  { start: 0, end: 2.5, text: "Invented first line\nand its second line" },
  { start: 3, end: 5, text: "Fish & chips" },
];

test("only programme and super administrators: every media function refuses the rest and writes nothing", { skip }, async () => {
  await inWorld("wbm-roles", async (x, db, c) => {
    const k = await media();
    const id = await x.media({ kind: "video", video_submission_id: await video(x), rights_status: "pending" });
    const count = async () => (await c.query(`SELECT count(*)::int AS n FROM learning_media`)).rows[0].n;
    const [was, n] = [await record(c, id), await count()];
    for (const role of ["teacher", "mentor", "observer", "member", ""]) {
      const actor = { id: x.admin, role };
      const calls: Record<string, () => Promise<Said>> = {
        addMedia: () => k.addMedia(db, actor, { kind: "text", title: `Invented ${x.t}` }),
        approveMedia: () => k.approveMedia(db, actor, { mediaId: id, licence: "Invented", attribution: "Invented" }),
        setOffline: () => k.setOffline(db, actor, { mediaId: id, allowed: true }),
        setCaptions: () => k.setCaptions(db, actor, { mediaId: id, language: "en", vtt }),
        setChapters: () => k.setChapters(db, actor, { mediaId: id, chapters: [] }),
        setTranscript: () => k.setTranscript(db, actor, { mediaId: id, language: "en", text: "x" }),
        withdrawMedia: () => k.withdrawMedia(db, actor, { mediaId: id, reason: "Invented" }),
      };
      for (const [name, call] of Object.entries(calls)) assert.equal(said(await call()), "forbidden", `${role || "no role"}: ${name}`);
    }
    assert.deepEqual([await record(c, id), await count()], [was, n]);
  });
});

test("adding media: a processed video or a stored learning file, never somebody's private file; one record for each", { skip }, async () => {
  await inWorld("wbm-add", async (x, db, c) => {
    const k = await media();
    const admin = adminOf(x);
    const title = `Invented ${x.t}`;
    const add = (input: Record<string, unknown>) => k.addMedia(db, admin, { title, ...input } as never);

    const someone = await x.f.user("teacher", "uploader");
    const badVideos = {
      "still being processed": await video(x, { status: "transcoding" }),
      "a meeting recording": await video(x, { context_type: "mentor_meeting" }),
      "from WhatsApp": await video(x, { source: "whatsapp" }),
      "a teacher's own upload": await video(x, { submitted_by_user_id: someone }),
      "no such video": randomUUID(),
    };
    for (const [label, id] of Object.entries(badVideos)) assert.equal(said(await add({ kind: "video", videoSubmissionId: id })), "bad_source", label);
    const badFiles = {
      "a consent form or an attempt's file (documents bucket)": await file(x, { bucket: "documents", kind: "attachment" }),
      "a PDF in the documents bucket": await file(x, { bucket: "documents" }),
      "a video original": await file(x, { bucket: "videos-original", kind: "video_original" }),
      "not stored": await file(x, { status: "uploading" }),
      "deleted": await file(x, { deleted_at: new Date().toISOString() }),
      "not an administrator's": await file(x, { owner_user_id: someone }),
      "no such file": randomUUID(),
    };
    for (const [label, id] of Object.entries(badFiles)) assert.equal(said(await add({ kind: "file", fileId: id })), "bad_source", label);
    for (const input of [{ kind: "video" }, { kind: "file" }, { kind: "text", fileId: await file(x) }, { kind: "podcast" }, { kind: "text", title: "  " }, { kind: "text", title: "t".repeat(201) }]) {
      assert.equal(said(await add(input)), "invalid", JSON.stringify(input));
    }

    const [clip, pdf] = [await video(x), await file(x)];
    const v = await add({ kind: "video", videoSubmissionId: clip });
    const f = await add({ kind: "file", fileId: pdf });
    const t = await add({ kind: "text", licence: "Invented licence", attribution: "Invented source" });
    const l = await add({ kind: "link" });
    assert.ok(v.ok && f.ok && t.ok && l.ok);
    assert.deepEqual(await record(c, t.mediaId), { kind: "text", rights: "pending", licence: "Invented licence", attribution: "Invented source", offline: false, captions: null, chapters: null, transcript: null, reason: null, withdrawn: false });
    assert.deepEqual(await auditOf(c, v.mediaId), [{ action: "workbook.media_added", metadata: { kind: "video", videoSubmissionId: clip } }]);
    for (const [input, id] of [
      [{ kind: "video", videoSubmissionId: clip }, v.mediaId],
      [{ kind: "file", fileId: pdf }, f.mediaId],
    ] as const) {
      const again = await add(input);
      assert.deepEqual(!again.ok && [again.error, again.mediaId], ["already_recorded", id]);
    }
    // Two administrators at once: one record.
    const fresh = await video(x);
    const [a, b] = [await connect(), await connect()];
    try {
      const results = await Promise.all([a, b].map((on) => k.addMedia(drizzle(on) as unknown as Db, admin, { kind: "video", videoSubmissionId: fresh, title })));
      assert.deepEqual(results.map(said).sort(), ["already_recorded", "ok"]);
    } finally {
      await Promise.all([a.end(), b.end()]);
    }
  });
});

test("rights: licence and source to approve; offline only when approved", { skip }, async () => {
  await inWorld("wbm-rights", async (x, db, c) => {
    const k = await media();
    const admin = adminOf(x);
    const id = await x.media({ rights_status: "pending" });
    assert.equal(said(await k.setOffline(db, admin, { mediaId: id, allowed: true })), "not_approved");
    for (const input of [{ licence: "", attribution: "Invented" }, { licence: "Invented", attribution: "  " }, { licence: "l".repeat(201), attribution: "a" }]) {
      assert.equal(said(await k.approveMedia(db, admin, { mediaId: id, ...input })), "invalid", JSON.stringify(input));
    }
    assert.equal((await record(c, id)).rights, "pending");
    const approve = () => k.approveMedia(db, admin, { mediaId: id, licence: "Invented licence", attribution: "Invented source", rightsNote: "Invented note" });
    assert.deepEqual(await approve(), { ok: true, changed: true });
    assert.deepEqual(await approve(), { ok: true, changed: false });
    assert.deepEqual(await k.setOffline(db, admin, { mediaId: id, allowed: true }), { ok: true, changed: true });
    assert.deepEqual(await k.setOffline(db, admin, { mediaId: id, allowed: true }), { ok: true, changed: false });
    const row = await record(c, id);
    assert.deepEqual([row.rights, row.licence, row.attribution, row.offline], ["approved", "Invented licence", "Invented source", true]);
    assert.deepEqual((await auditOf(c, id)).map((r) => r.action), ["workbook.media_rights_approved", "workbook.media_offline_changed"]);
    // A change of an approved record says which fields changed, by name only.
    assert.deepEqual(await k.approveMedia(db, admin, { mediaId: id, licence: "Invented other", attribution: "Invented source" }), { ok: true, changed: true });
    assert.deepEqual(
      (await auditOf(c, id)).filter((r) => r.action === "workbook.media_rights_approved").map((r) => r.metadata),
      [{ kind: "text" }, { kind: "text", changed: ["licence"] }],
    );
    assert.equal(said(await k.setOffline(db, admin, { mediaId: randomUUID(), allowed: true })), "not_found");
    assert.equal(said(await k.setOffline(db, admin, { mediaId: id, allowed: "yes" as never })), "invalid");
  });
});

test("captions, chapters and transcript: times checked, HTML refused, nothing half saved", { skip }, async () => {
  await inWorld("wbm-captions", async (x, db, c) => {
    const k = await media();
    const admin = adminOf(x);
    const id = await x.media({ kind: "video", video_submission_id: await video(x) });
    assert.deepEqual(k.parseVtt(vtt), cues);
    assert.deepEqual(k.parseVtt("\uFEFFWEBVTT\r\n\r\n01:00:00.000 --> 01:00:01.000\r\nx\r\n"), [{ start: 3600, end: 3601, text: "x" }]);
    for (const bad of ["", "00:00.000 --> 00:01.000\nx", "WEBVTT\n\nnot a cue", "WEBVTT\n\n00:00 --> 00:01\nx", "WEBVTT\n\n00:61.000 --> 00:62.000\nx", "WEBVTTx"]) {
      assert.equal(k.parseVtt(bad), null, JSON.stringify(bad));
    }

    const set = (input: object) => k.setCaptions(db, admin, { mediaId: id, language: "en", ...input } as never);
    assert.deepEqual(await set({ vtt }), { ok: true, changed: true, cues: 2 });
    assert.deepEqual(await set({ cues }), { ok: true, changed: false, cues: 2 }, "the same, typed as cues");
    const cue = (values: object) => ({ cues: [{ start: 0, end: 1, text: "x", ...values }] });
    for (const [label, input, expected] of [
      ["not a WebVTT file", { vtt: "1\n00:00,000 --> 00:01,000\nx" }, "bad_captions"],
      ["neither", {}, "invalid"],
      ["both", { vtt, cues }, "invalid"],
      ["a language we do not have", { language: "fr", cues }, "invalid"],
      ["a tag", cue({ text: "<b>bold</b>" }), "html"],
      ["a script, spelled as entities", { vtt: "WEBVTT\n\n00:00.000 --> 00:01.000\n&lt;script&gt;x" }, "html"],
      ["a voice tag", { vtt: "WEBVTT\n\n00:00.000 --> 00:01.000\n<v Someone>x" }, "html"],
      ["an arrow", cue({ text: "a --> b" }), "bad_captions"],
      ["no words", cue({ text: "  " }), "bad_captions"],
      ["ends before it starts", cue({ start: 2, end: 1 }), "bad_times"],
      ["ends as it starts", cue({ start: 1, end: 1 }), "bad_times"],
      ["before the beginning", cue({ start: -1 }), "bad_times"],
      ["not a number", cue({ end: "2" }), "bad_times"],
      ["out of order", { cues: [cue({ start: 5, end: 6 }).cues[0], cue({}).cues[0]] }, "bad_times"],
      ["after the video ends", cue({ start: 120, end: 121 }), "bad_times"],
    ] as const) {
      assert.equal(said(await set(input)), expected, label);
    }
    assert.equal(said(await set(cue({ text: "5 < 6, and 7 > 2" }))), "ok", "a sign is not a tag");
    assert.equal(said(await set({ language: "hi", cues })), "ok");
    assert.deepEqual(Object.keys((await record(c, id)).captions).sort(), ["en", "hi"]);
    assert.equal(said(await set({ cues: [] })), "ok", "an empty list takes the language away");
    assert.deepEqual(Object.keys((await record(c, id)).captions), ["hi"]);

    const chapters = [
      { start: 0, title: { en: "Invented one" } },
      { start: 30, title: { en: "Invented two", hi: "x" } },
    ];
    assert.deepEqual(await k.setChapters(db, admin, { mediaId: id, chapters }), { ok: true, changed: true });
    for (const [label, bad, expected] of [
      ["not rising", [chapters[1], chapters[0]], "bad_times"],
      ["past the end", [{ start: 500, title: { en: "x" } }], "bad_times"],
      ["no English", [{ start: 0, title: { hi: "x" } }], "invalid"],
      ["a tag", [{ start: 0, title: { en: "<i>x</i>" } }], "html"],
      ["not a list", { start: 0 }, "invalid"],
    ] as const) {
      assert.equal(said(await k.setChapters(db, admin, { mediaId: id, chapters: bad as never })), expected, label);
    }
    assert.deepEqual((await record(c, id)).chapters, chapters);

    const transcript = (text: string, language = "en") => k.setTranscript(db, admin, { mediaId: id, language: language as never, text });
    assert.deepEqual(await transcript("Invented words.\n\nMore words."), { ok: true, changed: true });
    assert.equal(said(await transcript("<p>Invented</p>")), "html");
    assert.equal(said(await transcript("w".repeat(200_001))), "too_large");
    assert.equal(said(await transcript("a\u0000b")), "invalid");
    assert.deepEqual((await record(c, id)).transcript, { en: "Invented words.\n\nMore words." });
    assert.equal(said(await transcript("")), "ok");
    assert.equal((await record(c, id)).transcript, null);

    const text = await x.media();
    assert.equal(said(await k.setCaptions(db, admin, { mediaId: text, language: "en", cues })), "wrong_kind");
    assert.equal(said(await k.setChapters(db, admin, { mediaId: text, chapters })), "wrong_kind");
    assert.equal(said(await k.setTranscript(db, admin, { mediaId: text, language: "en", text: "x" })), "wrong_kind");
    assert.ok((await auditOf(c, id)).every((r) => !JSON.stringify(r.metadata).includes("Invented")), "no content in the audit log");
  });
});

test("withdrawal: final, with a reason; refused in old and new versions, on the page, at its address and at publishing", { skip }, async () => {
  await inWorld("wbm-withdraw", async (x, db, c) => {
    const k = await media();
    const admin = adminOf(x);
    const clip = await video(x);
    const made = await k.addMedia(db, admin, { kind: "video", videoSubmissionId: clip, title: `Invented clip ${x.t}` });
    assert.ok(made.ok);
    const id = made.mediaId;
    // So that an allowed request for the playlist answers "not ready" (409) and needs no storage.
    await c.query(`UPDATE video_submissions SET status = 'transcoding' WHERE id = $1`, [clip]);
    assert.equal(said(await k.approveMedia(db, admin, { mediaId: id, licence: "Invented licence", attribution: "Invented source" })), "ok");
    assert.equal(said(await k.setCaptions(db, admin, { mediaId: id, language: "en", cues })), "ok");
    assert.equal(said(await k.setOffline(db, admin, { mediaId: id, allowed: true })), "ok");
    const w = await x.workbook("submit", { media: [id] });
    const [old, fresh] = [await x.person("old"), await x.person("fresh")];
    await x.start(old, w);
    const v2 = await x.version(w.activity, { media: [id], definition: definition([id], "Invented two") });
    await c.query(`UPDATE workbook_releases SET version_id = $2 WHERE id = $1`, [w.release, v2]);

    const { workbookAccess } = await access();
    const { workbookVideoAccess } = await authz();
    const seen = async (p: Person) => k.mediaForPlayer(db, (await workbookAccess(db, p.user, w.activity))!);
    const statusOf = async (p: Person) => {
      signIn({ id: p.user, role: "member" });
      const o = await outcome(async () => (await (await playlist()).GET(new Request(`http://x/api/media/playlist/${clip}`), { params: Promise.resolve({ id: clip }) })).status);
      return o.kind === "notFound" ? 404 : (o as { value: number }).value;
    };

    const full = {
      id, kind: "video", title: `Invented clip ${x.t}`, attribution: "Invented source", available: true, licence: "Invented licence",
      videoSubmissionId: clip, fileId: null, offlineAllowed: true, captions: { en: cues }, chapters: null, transcript: null,
    };
    for (const p of [old, fresh]) {
      assert.deepEqual(await seen(p), [full]);
      assert.equal(await workbookVideoAccess(db, p.user, clip), true);
      assert.equal(await statusOf(p), 409, "allowed; not transcoded");
    }

    // The copy for phones, as the worker leaves it.
    const copy = await x.f.row("files", { bucket: "videos-original", object_key: `test/${x.t}/copy.mp4`, mime_type: "video/mp4", kind: "video_offline", status: "stored", size_bytes: 1000, checksum_sha256: "a".repeat(64) });
    await c.query("UPDATE learning_media SET offline_file_id = $2 WHERE id = $1", [id, copy]);
    for (const reason of ["", "  ", "r".repeat(241)]) assert.equal(said(await k.withdrawMedia(db, admin, { mediaId: id, reason })), "reason_required", reason);
    assert.deepEqual(await k.withdrawMedia(db, admin, { mediaId: id, reason: "Invented withdrawal" }), { ok: true, changed: true });
    assert.deepEqual(await k.withdrawMedia(db, admin, { mediaId: id, reason: "Invented again" }), { ok: true, changed: false });
    const row = await record(c, id);
    assert.deepEqual([row.rights, row.withdrawn, row.reason, row.offline], ["withdrawn", true, "Invented withdrawal", false]);
    assert.deepEqual((await c.query("SELECT offline_file_id AS copy FROM learning_media WHERE id = $1", [id])).rows, [{ copy: null }], "so its file can be removed from storage");
    assert.equal((await auditOf(c, id)).filter((r) => r.action === "workbook.media_withdrawn").length, 1);

    for (const p of [old, fresh]) {
      assert.deepEqual(await seen(p), [{ id, kind: "video", title: `Invented clip ${x.t}`, attribution: "Invented source", available: false, withdrawnOn: istToday() }]);
      assert.equal(await workbookVideoAccess(db, p.user, clip), false);
      assert.equal(await statusOf(p), 404);
    }

    // Final: nothing about it changes, and no new record for the same video, ready as it is.
    await c.query(`UPDATE video_submissions SET status = 'ready' WHERE id = $1`, [clip]);
    assert.equal(said(await k.approveMedia(db, admin, { mediaId: id, licence: "x", attribution: "x" })), "withdrawn");
    assert.equal(said(await k.setOffline(db, admin, { mediaId: id, allowed: false })), "withdrawn");
    assert.equal(said(await k.setCaptions(db, admin, { mediaId: id, language: "en", cues: [] })), "withdrawn");
    assert.equal(said(await k.setChapters(db, admin, { mediaId: id, chapters: [] })), "withdrawn");
    assert.equal(said(await k.setTranscript(db, admin, { mediaId: id, language: "en", text: "x" })), "withdrawn");
    assert.equal(said(await k.addMedia(db, admin, { kind: "video", videoSubmissionId: clip, title: `Invented again ${x.t}` })), "withdrawn");
    await assert.rejects(c.query(`UPDATE learning_media SET rights_status = 'approved', withdrawn_at = NULL, withdrawn_reason = NULL WHERE id = $1`, [id]), /withdrawn rights stay withdrawn/);

    // A new version with it cannot be published.
    const { publishVersion } = await publishing();
    await x.version(w.activity, { definition: definition([id], "Invented three"), publish: false });
    const r = await publishVersion(db, admin, { activityId: w.activity, seen: await seenOf(db, x, w.activity) });
    assert.ok(!r.ok && r.problems!.some((p) => p.code === "media_not_approved"), said(r));
  });
});

test("what a player is given: the media of her version; nothing of it for someone who may see only her own work", { skip }, async () => {
  await inWorld("wbm-player", async (x, db) => {
    const k = await media();
    const admin = adminOf(x);
    const [first, second] = [await x.media({ title: `Invented first ${x.t}` }), await x.media({ title: `Invented second ${x.t}` })];
    const w = await x.workbook("submit", { media: [first] });
    const her = await x.person("her");
    await x.start(her, w);
    await x.version(w.activity, { media: [second], definition: definitionWithReading(second) });
    const { workbookAccess } = await access();
    const list = async () => k.mediaForPlayer(db, (await workbookAccess(db, her.user, w.activity))!);
    assert.deepEqual((await list()).map((m) => m.id), [first], "her version, not the newest");
    await x.setStatus(her, "withdrawn");
    assert.deepEqual(await list(), []);
    assert.equal(said(await k.withdrawMedia(db, admin, { mediaId: first, reason: "Invented" })), "ok", "pending or approved may be withdrawn");
  });
});

test("a withdrawal and a publish at the same moment: whoever is second sees the first", { skip }, async () => {
  await inWorld("wbm-race", async (x, _db, c) => {
    const admin = adminOf(x);
    const { publishVersion } = await publishing();
    const id = await x.media();
    const activityId = await x.activity("submit");
    await x.version(activityId, { definition: definitionWithReading(id), publish: false });
    const seen = await seenOf(_db, x, activityId);
    const [blocker, a] = [await connect(), await connect()];
    try {
      // The withdrawal is made and not yet committed: the publish waits, then refuses.
      await blocker.query("BEGIN");
      await blocker.query(`UPDATE learning_media SET rights_status = 'withdrawn', withdrawn_at = now(), withdrawn_reason = 'Invented' WHERE id = $1`, [id]);
      const publish = publishVersion(drizzle(a) as never, admin, { activityId, seen });
      publish.catch(() => undefined);
      for (let n = 0; (await c.query("SELECT cardinality(pg_blocking_pids($1)) AS n", [(a as unknown as { processID: number }).processID])).rows[0].n === 0; n++) {
        assert.ok(n < 500, "the publish waits for the withdrawal");
        await new Promise((r) => setTimeout(r, 20));
      }
      await blocker.query("COMMIT");
      assert.equal(said(await publish), "problems");
    } finally {
      await Promise.all([blocker.end(), a.end()]);
    }
  });
});

/** The invented definition with one reading that names `mediaId`. */
function definitionWithReading(mediaId: string) {
  const d = definition();
  d.parts[0]!.blocks.push({ id: "read", type: "reading", title: { en: "Invented reading" }, sections: [], mediaId } as never);
  return d;
}

test("captions: a limit for one cue and for all of them, only storable text, and no header that swallowed a cue", { skip }, async () => {
  await inWorld("wbm-limits", async (x, db, c) => {
    const k = await media();
    const id = await x.media({ kind: "video", video_submission_id: await video(x) });
    const set = (input: { cues?: unknown; vtt?: string }) => k.setCaptions(db, adminOf(x), { mediaId: id, language: "en", ...input } as never);
    const many = (n: number, text: string) => Array.from({ length: n }, (_, i) => ({ start: i / 100, end: i / 100 + 0.005, text }));
    assert.equal(said(await set({ cues: many(1, "x".repeat(1000)) })), "ok");
    assert.equal(said(await set({ cues: many(1, "x".repeat(1001)) })), "too_large");
    assert.equal(said(await set({ cues: many(200, "x".repeat(1000)) })), "ok");
    assert.equal(said(await set({ cues: many(201, "x".repeat(1000)) })), "too_large");
    assert.equal(said(await set({ cues: many(5000, "y") })), "ok");
    assert.equal(said(await set({ cues: many(5001, "y") })), "too_large");
    assert.equal(said(await set({ cues: many(1, "a\u0000b") })), "invalid");
    const was = await record(c, id);
    assert.equal(said(await set({ vtt: "WEBVTT\n00:00.000 --> 00:01.000\nInvented" })), "bad_captions", "no blank line after the header");
    assert.deepEqual(await record(c, id), was);
  });
});

test("only a PDF is a learning file; pending rights are not played; two changes of one record take turns", { skip }, async () => {
  await inWorld("wbm-turns", async (x, db, c) => {
    const k = await media();
    const admin = adminOf(x);
    assert.equal(said(await k.addMedia(db, admin, { kind: "file", fileId: await file(x, { kind: "attachment" }), title: `Invented ${x.t}` })), "bad_source");

    const pending = await x.media({ rights_status: "pending" });
    const [shown] = await k.mediaForPlayer(db, { version: { id: randomUUID(), definition: definitionWithReading(pending) as never } });
    assert.deepEqual(shown && [shown.id, shown.available], [pending, false]);

    const clip = await x.media({ kind: "video", video_submission_id: await video(x) });
    const [holder, one, two] = [await connect(), await connect(), await connect()];
    try {
      await holder.query("BEGIN");
      await holder.query(`SELECT 1 FROM learning_media WHERE id = $1 FOR UPDATE`, [clip]);
      const calls = [one, two].map((on, i) => k.setCaptions(drizzle(on) as unknown as Db, admin, { mediaId: clip, language: i ? "hi" : "en", cues }));
      calls.forEach((call) => call.catch(() => undefined));
      await blocked(c, one);
      await blocked(c, two);
      await holder.query("COMMIT");
      assert.deepEqual((await Promise.all(calls)).map(said), ["ok", "ok"]);
      assert.deepEqual(Object.keys((await record(c, clip)).captions).sort(), ["en", "hi"], "neither is lost");
    } finally {
      await Promise.all([holder.end(), one.end(), two.end()]);
    }
  });
});

test("a reading whose rights are not approved is given without its text, to her and to a trainer; the block stays", { skip }, async () => {
  const setting = process.env.WORKBOOK_TRAINER_ACCESS;
  process.env.WORKBOOK_TRAINER_ACCESS = "on";
  try {
    await inWorld("wbm-reading", async (x, db) => {
      const k = await media();
      const { workbookAccess, trainerWorkbookAccess } = await access();
      const [kept, gone, pending] = [await x.media(), await x.media(), await x.media({ rights_status: "pending" })];
      const def = definition();
      for (const [i, mediaId] of [kept, gone, pending, undefined].entries()) {
        def.parts[0]!.blocks.push({ id: `read-${i}`, type: "reading", title: { en: "Invented" }, sections: [{ paragraphs: [{ en: `Invented paragraph ${i}` }] }], ...(mediaId ? { mediaId } : {}) } as never);
      }
      const activity = await x.activity("submit");
      const version = await x.version(activity, { definition: def, media: [kept, gone, pending] });
      await x.release(activity, version, "submit");
      const her = await x.person("her");
      const trainer = await x.f.user("member", "trainer");
      await x.f.row("programme_staff", { user_id: trainer, programme_id: ASCEND, cohort_id: x.cohort, staff_role: "trainer" });
      assert.equal(said(await k.withdrawMedia(db, adminOf(x), { mediaId: gone, reason: "Invented" })), "ok");

      const readings = (found: { version: { definition: { parts: { blocks: unknown[] }[] } } } | null) =>
        (found!.version.definition.parts[0]!.blocks as { id: string; type: string; sections?: unknown[] }[]).filter((b) => b.type === "reading").map((b) => [b.id, b.sections!.length]);
      const expected = [["read-0", 1], ["read-1", 0], ["read-2", 0], ["read-3", 1]];
      assert.deepEqual(readings(await workbookAccess(db, her.user, activity)), expected, "her page");
      assert.deepEqual(readings(await trainerWorkbookAccess(db, trainer, activity, x.cohort)), expected, "a trainer's page");
    });
  } finally {
    if (setting === undefined) delete process.env.WORKBOOK_TRAINER_ACCESS;
    else process.env.WORKBOOK_TRAINER_ACCESS = setting;
  }
});
