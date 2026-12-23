// RTT's material on the phone (plan F6, F11): a reading's PDF, a lesson's video and what may be kept. The real routes
// with a bearer token, the rights record made by the functions and the action the media page calls, Storage in process
// (./_storage.ts). All words and bytes are invented.

import { appProvider, closeAppDb, freshIp, phone, request, resetRequest, type Answer, type AppProvider } from "./_app-api.ts";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createServer, request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { needsDatabase } from "./_harness.js";
import { rttWorld, type RttWorld } from "./_rtt-world.js";
import { decodeEntities, render, withAppRouter } from "./_ui.js";
import { clockNow, fakePhone } from "./_mobile.ts";
import { startFakeStorage, type FakeStorage } from "./_storage.js";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Accounts } from "../../apps/mobile/src/core/account.ts";
import type { Net } from "../../apps/mobile/src/core/api.ts";
import { Downloads, PIECE_BYTES, readPdf, RESERVE_BYTES, type Files } from "../../apps/mobile/src/core/downloads.ts";
import { fromHere } from "../../apps/mobile/src/core/store.ts";
import { stamp } from "../../apps/mobile/src/core/words.ts";
import type { RttDownloadResponse, RttMedia, RttMediaResponse, RttPlayResponse } from "../../packages/shared/src/api-contracts/app/rtt-media.ts";

const skip = needsDatabase();

const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n", "latin1");
const MP4 = Buffer.from("invented bytes of a small video, not a video".repeat(20), "latin1");
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

let p: AppProvider;
let w: RttWorld;
let storage: FakeStorage;
let proxy: Server;
let providerUrl: string;

/** Supabase answers Auth and Storage at one address; so does this. */
function startProxy(auth: string, files: string): Promise<Server> {
  const server = createServer((req, res) => {
    const to = new URL(req.url ?? "/", req.url?.startsWith("/storage/") ? files : auth);
    const up = httpRequest(to, { method: req.method, headers: req.headers }, (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers);
      r.pipe(res);
    });
    up.on("error", () => res.destroy());
    req.pipe(up);
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok(server)));
}

// ── the material ────────────────────────────────────────────────────────────

type Subject = { id: string; module: string };
const mine: { media: string[]; keys: string[]; videos: string[]; users: string[] } = { media: [], keys: [], videos: [], users: [] };
let order = 0;

async function subject(name: string, opts: Parameters<RttWorld["subject"]>[0] = {}): Promise<Subject> {
  const id = await w.subject({ ...opts, name: `${name} ${w.T}` });
  return { id, module: await w.module(id, 1, "Invented module") };
}

/** A reading with an uploaded PDF, as the readings form leaves it. */
async function pdfReading(s: Subject, title = `Reading ${++order} ${w.T}`, object: Buffer | null = PDF) {
  const id = await w.reading(s.id, ++order, title);
  const key = `rtt-readings/${randomUUID()}.pdf`;
  mine.keys.push(key);
  if (object) storage.put("pdfs", key, object, "application/pdf");
  await w.c.query(`UPDATE rtt_readings SET file_key = $2, external_url = NULL WHERE id = $1`, [id, key]);
  return { id, key, title };
}

/** A lesson with a ready video of an administrator, its playlist and one piece in Storage. */
async function videoLesson(s: Subject, title = `Lesson ${++order} ${w.T}`) {
  const lesson = await w.lesson(s.module, ++order, title);
  const file = (
    await w.c.query(`INSERT INTO files (bucket, object_key, mime_type, kind, status, original_filename) VALUES ('videos-original', $1, 'video/mp4', 'video_original', 'stored', $2) RETURNING id`, [
      `test/${w.T}/${randomUUID()}.mp4`,
      `${title}.mp4`,
    ])
  ).rows[0].id as string;
  const video = randomUUID();
  mine.videos.push(video);
  await w.c.query(
    `INSERT INTO video_submissions (id, file_id, source, status, context_type, submitted_by_user_id, hls_master_key, duration_sec, verified_at)
     VALUES ($1, $2, 'direct', 'ready', 'generic', $3, $4, 90, now())`,
    [video, file, w.admin.id, `hls/${video}/index.m3u8`],
  );
  storage.put("videos-hls", `hls/${video}/index.m3u8`, Buffer.from("#EXTM3U\n#EXTINF:90,\nseg_000.ts\n#EXT-X-ENDLIST\n"), "application/vnd.apple.mpegurl");
  storage.put("videos-hls", `hls/${video}/seg_000.ts`, Buffer.from("invented"), "video/mp2t");
  await w.c.query(`UPDATE rtt_lessons SET video_id = $2 WHERE id = $1`, [lesson, video]);
  return { id: lesson, video, file, title };
}

const admin = () => ({ id: w.admin.id, role: "programme_admin" });
const lib = () => import("../../apps/web/src/lib/workbook/media.ts");
const appDb = async () => (await import("@gml/db" as string)).db as never;

/** The rights record of a reading's PDF or a lesson's video, made as the media page makes it, and left in `state`. */
type State = "pending" | "online" | "kept" | "withdrawn";
async function record(source: { reading: { id: string; title: string } } | { lesson: { video: string; title: string } }, state: State) {
  const m = await lib();
  const db = await appDb();
  let input: { kind: string; title: string; fileId?: string; videoSubmissionId?: string };
  if ("reading" in source) {
    const file = await m.readingFile(db, admin(), source.reading.id);
    assert.ok(file.ok, JSON.stringify(file));
    input = { kind: "file", title: `${source.reading.title} rights`, fileId: file.fileId };
  } else input = { kind: "video", title: `${source.lesson.title} rights`, videoSubmissionId: source.lesson.video };
  const added = await m.addMedia(db, admin(), input);
  assert.ok(added.ok, JSON.stringify(added));
  const id = added.mediaId;
  mine.media.push(id);
  const ok = (r: { ok: boolean }) => assert.ok(r.ok, JSON.stringify(r));
  if (state !== "pending") ok(await m.approveMedia(db, admin(), { mediaId: id, licence: "Invented licence", attribution: "Invented author" }));
  if (state === "kept" || state === "withdrawn") ok(await m.setOffline(db, admin(), { mediaId: id, allowed: true }));
  if (state === "withdrawn") ok(await withdraw(id));
  return id;
}
const withdraw = async (mediaId: string) => (await lib()).withdrawMedia(await appDb(), admin(), { mediaId, reason: "Invented reason" });

/** What the worker makes for a video that may be kept: the phone's copy. */
async function copy(mediaId: string, body = MP4) {
  const key = `offline/${mediaId}/${randomUUID()}.mp4`;
  storage.put("videos-original", key, body, "video/mp4");
  const file = (
    await w.c.query(`INSERT INTO files (bucket, object_key, mime_type, kind, status, size_bytes, checksum_sha256) VALUES ('videos-original', $1, 'video/mp4', 'video_offline', 'stored', $2, $3) RETURNING id`, [
      key,
      body.length,
      sha(body),
    ])
  ).rows[0].id as string;
  await w.c.query(`UPDATE learning_media SET offline_file_id = $2 WHERE id = $1`, [mediaId, file]);
}

// ── the people ──────────────────────────────────────────────────────────────

type Person = { id: string; token: string; cookies: Record<string, string> };
/** Signed in on a phone, and (for the administrator's pages) in a browser. */
async function signedIn(userId: string, browser = false): Promise<Person> {
  const account = await p.account(userId);
  const r = await phone.signIn(account.email, account.password);
  assert.equal(r.status, 200, r.error);
  let cookies: Record<string, string> = {};
  if (browser) {
    resetRequest({ "x-real-ip": freshIp() });
    const { signInWithPassword } = await import("../../apps/web/src/auth.ts");
    assert.equal((await signInWithPassword(account.email, account.password)).error, null);
    cookies = { ...request.cookies };
  }
  mine.users.push(userId);
  return { id: userId, token: r.body.accessToken, cookies };
}

let wide: Subject, near: Subject, far: Subject, retired: Subject;
type Reading = Awaited<ReturnType<typeof pdfReading>>;
type Lesson = Awaited<ReturnType<typeof videoLesson>>;
const R = {} as Record<"wide" | "near" | "far" | "old" | "plain" | "pending" | "online" | "gone", Reading>;
const L = {} as Record<"wide" | "far" | "plain" | "pending" | "online" | "gone" | "nocopy", Lesson>;
const M = {} as Record<string, string>;
let teacher: Person, teacherFar: Person, staffAdmin: Person, mentor: Person, observer: Person, member: Person;
let linkReading: string;

before(async () => {
  if (skip) return;
  p = await appProvider();
  w = await rttWorld("rttmed");
  storage = await startFakeStorage();
  providerUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  proxy = await startProxy(providerUrl, storage.url);
  process.env.NEXT_PUBLIC_SUPABASE_URL = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;

  wide = await subject("Wide");
  near = await subject("Near", { zoneId: w.zoneId });
  far = await subject("Far", { zoneId: w.zoneYId });
  retired = await subject("Retired", { active: false });

  R.wide = await pdfReading(wide);
  R.near = await pdfReading(near);
  R.far = await pdfReading(far);
  R.old = await pdfReading(retired);
  R.plain = await pdfReading(wide);
  R.pending = await pdfReading(wide);
  R.online = await pdfReading(wide);
  R.gone = await pdfReading(wide);
  linkReading = await w.reading(wide.id, ++order, `Link ${w.T}`);
  L.wide = await videoLesson(wide);
  L.far = await videoLesson(far);
  L.plain = await videoLesson(wide);
  L.pending = await videoLesson(wide);
  L.online = await videoLesson(wide);
  L.gone = await videoLesson(wide);
  L.nocopy = await videoLesson(wide);

  for (const [name, state] of [["wide", "kept"], ["near", "kept"], ["far", "kept"], ["old", "kept"], ["pending", "pending"], ["online", "online"], ["gone", "withdrawn"]] as const) {
    M[`R.${name}`] = await record({ reading: R[name] }, state);
  }
  for (const [name, state] of [["wide", "kept"], ["far", "kept"], ["pending", "pending"], ["online", "online"], ["gone", "withdrawn"], ["nocopy", "kept"]] as const) {
    M[`L.${name}`] = await record({ lesson: L[name] }, state);
  }
  await copy(M["L.wide"]!);
  await copy(M["L.far"]!);
  const m = await lib();
  for (const name of ["wide", "online"] as const) {
    const set = await m.setCaptions(await appDb(), admin(), { mediaId: M[`L.${name}`]!, language: "en", vtt: "WEBVTT\n\n00:00:01.000 --> 00:00:04.000\nInvented caption" });
    assert.ok(set.ok, JSON.stringify(set));
    const text = await m.setTranscript(await appDb(), admin(), { mediaId: M[`L.${name}`]!, language: "en", text: "Invented transcript" });
    assert.ok(text.ok, JSON.stringify(text));
  }

  teacher = await signedIn(w.teacher.id);
  teacherFar = await signedIn((await w.addTeacher("Faraway", w.zoneYId)).user.id);
  staffAdmin = await signedIn(w.admin.id, true);
  mentor = await signedIn(w.mentor.id);
  observer = await signedIn(w.observer.id);
  member = await signedIn((await w.user("Outsider", "member")).id);
});

after(async () => {
  if (skip) return;
  process.env.NEXT_PUBLIC_SUPABASE_URL = providerUrl;
  // A withdrawn record refuses every change, so as the fixtures do: with the triggers off, on this connection.
  await w.c.query("SET session_replication_role = replica");
  const { rows } = await w.c.query(`DELETE FROM learning_media WHERE title LIKE $1 RETURNING offline_file_id`, [`%${w.T}%`]);
  await w.c.query(`DELETE FROM files WHERE kind = 'video_offline' AND split_part(object_key, '/', 2) = ANY($1::text[])`, [mine.media]);
  await w.c.query("SET session_replication_role = DEFAULT");
  void rows;
  await w.c.query(`DELETE FROM files WHERE bucket = 'pdfs' AND object_key = ANY($1::text[])`, [mine.keys]);
  await w.c.query(`DELETE FROM learning_resume WHERE user_id = ANY($1::uuid[])`, [mine.users]);
  await w.c.query(`DELETE FROM rtt_progress WHERE user_id = ANY($1::uuid[])`, [mine.users]);
  await w.c.query(`UPDATE rtt_lessons SET video_id = NULL WHERE video_id = ANY($1::uuid[])`, [mine.videos]);
  const files = await w.c.query(`DELETE FROM video_submissions WHERE id = ANY($1::uuid[]) RETURNING file_id`, [mine.videos]);
  await w.c.query(`DELETE FROM files WHERE id = ANY($1::uuid[])`, [files.rows.map((r) => r.file_id)]);
  await w.cleanup();
  await p.close();
  await closeAppDb();
  proxy.closeAllConnections();
  proxy.close();
  await storage.close();
});

// ── helpers ─────────────────────────────────────────────────────────────────

const said = (r: Answer<unknown>) => (r.error ? `${r.status} ${r.error}` : String(r.status));
const read = async (who: Person | null, id: string) => said(await phone.rttReading(who?.token ?? null, id));
const keep = async (who: Person | null, id: string) => said(await phone.rttReading(who?.token ?? null, id, { query: "?keep=1" }));
const play = async (who: Person | null, id: string) => said(await phone.rttPlay(who?.token ?? null, id));
const link = async (who: Person | null, id: string) => said(await phone.rttDownload(who?.token ?? null, id));
const list = async (who: Person): Promise<RttMedia[]> => {
  const r = await phone.rttMedia(who.token);
  assert.equal(r.status, 200, r.error);
  assert.equal(r.headers.get("cache-control"), "private, no-store");
  return (r.body as RttMediaResponse).items.filter((i) => [wide, near, far, retired].some((s) => s.id === i.subjectId));
};
const listed = async (who: Person) => (await list(who)).map((i) => i.itemId).sort();
const ids = (...items: { id: string }[]) => items.map((i) => i.id).sort();

// ── tests ───────────────────────────────────────────────────────────────────

test("every kind of person against every route: her subjects only, and the same 404 for one that is not hers", { skip }, async () => {
  const four = async (who: Person | null, reading: Reading, lesson: Lesson | null) => [
    await read(who, reading.id),
    await keep(who, reading.id),
    ...(lesson ? [await play(who, lesson.id), await link(who, lesson.id)] : []),
  ];
  const all = (answer: string, n = 4) => Array<string>(n).fill(answer);
  const HERS = all("200");
  const NOT = all("404 not_found");

  assert.deepEqual(await four(null, R.wide, L.wide), all("401 unauthenticated"), "signed out");
  assert.equal(said(await phone.rttMedia(null)), "401 unauthenticated");
  // A login without RTT: refused before anything is looked up.
  assert.deepEqual(await four(member, R.wide, L.wide), all("403 forbidden"));
  assert.deepEqual(await four(member, { id: randomUUID(), key: "", title: "" }, { ...L.wide, id: randomUUID() }), all("403 forbidden"));
  assert.equal(said(await phone.rttMedia(member.token)), "403 forbidden");

  const cases: [string, Person, { wide: string[]; near: string[]; far: string[]; old: string[] }, string[]][] = [
    ["teacher of the zone", teacher, { wide: HERS, near: all("200", 2), far: NOT, old: all("404 not_found", 2) }, ids(R.wide, L.wide, L.nocopy, R.near)],
    ["teacher of another district", teacherFar, { wide: HERS, near: all("404 not_found", 2), far: HERS, old: all("404 not_found", 2) }, ids(R.wide, L.wide, L.nocopy, R.far, L.far)],
    ["administrator", staffAdmin, { wide: HERS, near: all("200", 2), far: HERS, old: all("200", 2) }, ids(R.wide, L.wide, L.nocopy, R.near, R.far, L.far, R.old)],
    ["mentor", mentor, { wide: HERS, near: all("200", 2), far: HERS, old: all("404 not_found", 2) }, ids(R.wide, L.wide, L.nocopy, R.near, R.far, L.far)],
    ["observer", observer, { wide: HERS, near: all("200", 2), far: HERS, old: all("404 not_found", 2) }, ids(R.wide, L.wide, L.nocopy, R.near, R.far, L.far)],
  ];
  for (const [who, person, want, items] of cases) {
    assert.deepEqual(await four(person, R.wide, L.wide), want.wide, `${who}: everywhere`);
    assert.deepEqual(await four(person, R.near, null), want.near, `${who}: the zone's`);
    assert.deepEqual(await four(person, R.far, L.far), want.far, `${who}: the other district's`);
    assert.deepEqual(await four(person, R.old, null), want.old, `${who}: retired`);
    assert.deepEqual(await listed(person), items, `${who}: what may be kept`);
  }
  // Not an id, and an id of nothing: the same answer.
  for (const id of ["nope", randomUUID()]) assert.deepEqual([await read(teacher, id), await play(teacher, id), await link(teacher, id)], all("404 not_found", 3), id);
  assert.equal(await read(teacher, linkReading), "404 not_found", "a reading that is only a link");
  // ASCEND's routes give nothing of RTT, also to an id that exists.
  assert.equal(said(await phone.download(teacher.token, M["L.wide"]!)), "404 not_found");
  assert.equal(said(await phone.file(teacher.token, M["R.wide"]!)), "404 not_found");
});

test("the rights record decides, also when the phone asks directly: nothing unapproved is kept, nothing withdrawn is shown", { skip }, async () => {
  const reading = async (r: Reading) => [await read(teacher, r.id), await keep(teacher, r.id)];
  assert.deepEqual(await reading(R.plain), ["200", "403 not_approved"], "no record");
  assert.deepEqual(await reading(R.pending), ["200", "403 not_approved"]);
  assert.deepEqual(await reading(R.online), ["200", "403 offline_not_allowed"]);
  assert.deepEqual(await reading(R.wide), ["200", "200"]);
  assert.deepEqual(await reading(R.gone), ["403 withdrawn", "403 withdrawn"]);

  const lesson = async (l: Lesson) => [await play(teacher, l.id), await link(teacher, l.id)];
  assert.deepEqual(await lesson(L.plain), ["200", "403 not_approved"]);
  assert.deepEqual(await lesson(L.pending), ["200", "403 not_approved"]);
  assert.deepEqual(await lesson(L.online), ["200", "403 offline_not_allowed"]);
  assert.deepEqual(await lesson(L.wide), ["200", "200"]);
  assert.deepEqual(await lesson(L.nocopy), ["200", "409 not_ready"]);
  assert.deepEqual(await lesson(L.gone), ["403 withdrawn", "403 withdrawn"]);

  // Captions and transcript only from an approved record.
  const played = async (l: Lesson) => (await phone.rttPlay(teacher.token, l.id)).body as RttPlayResponse;
  assert.deepEqual((await played(L.online)).captions, { en: [{ start: 1, end: 4, text: "Invented caption" }] });
  assert.deepEqual((await played(L.online)).transcript, { en: "Invented transcript" });
  assert.deepEqual([(await played(L.pending)).captions, (await played(L.plain)).captions, (await played(L.plain)).transcript], [null, null, null]);

  // The list names only what may be kept.
  const all = await listed(teacher);
  for (const no of [R.plain, R.pending, R.online, R.gone, L.plain, L.pending, L.online, L.gone]) assert.ok(!all.includes(no.id), no.title);

  // Rights withdrawn after she was given them: the next answer says so, everywhere.
  const r = await pdfReading(near);
  const l = await videoLesson(near);
  const records = [await record({ reading: r }, "kept"), await record({ lesson: l }, "kept")];
  await copy(records[1]!);
  assert.deepEqual([await read(teacher, r.id), await keep(teacher, r.id), await play(teacher, l.id), await link(teacher, l.id)], ["200", "200", "200", "200"]);
  for (const id of records) assert.ok((await withdraw(id)).ok);
  assert.deepEqual([await read(teacher, r.id), await keep(teacher, r.id), await play(teacher, l.id), await link(teacher, l.id)], Array(4).fill("403 withdrawn"));
  assert.ok(!(await listed(teacher)).some((id) => id === r.id || id === l.id));
});

test("an item deleted, a video taken off, a subject retired or moved away from: gone at once; what she started stays", { skip }, async () => {
  const mover = await signedIn((await w.addTeacher("Mover", w.zoneId)).user.id);
  const s = await subject("Leaving", { zoneId: w.zoneId });
  const r = await pdfReading(s);
  const l = await videoLesson(s);
  await record({ reading: r }, "kept");
  await copy(await record({ lesson: l }, "kept"));
  const of = async (who: Person) => ((await phone.rttMedia(who.token)).body as RttMediaResponse).items.filter((i) => i.subjectId === s.id).map((i) => i.itemId).sort();
  const four = async (who: Person) => [await read(who, r.id), await keep(who, r.id), await play(who, l.id), await link(who, l.id)];
  const OK = ["200", "200", "200", "200"];
  const NONE = Array(4).fill("404 not_found");
  assert.deepEqual([await four(mover), await of(mover)], [OK, ids(r, l)]);

  await w.c.query(`UPDATE rtt_subjects SET active = false WHERE id = $1`, [s.id]);
  assert.deepEqual([await four(mover), await of(mover)], [NONE, []], "retired");
  await w.c.query(`UPDATE rtt_subjects SET active = true, zone_id = $2 WHERE id = $1`, [s.id, w.zone2Id]);
  assert.deepEqual([await four(mover), await of(mover)], [NONE, []], "taught elsewhere, and she had not started it");
  // Started before the move: hers still (AP-B), by the website's rule.
  await w.c.query(`INSERT INTO rtt_progress (user_id, rtt_reading_id) VALUES ($1, $2)`, [mover.id, r.id]);
  assert.deepEqual([await four(mover), await of(mover)], [OK, ids(r, l)]);
  await w.c.query(`DELETE FROM rtt_progress WHERE user_id = $1`, [mover.id]);

  await w.c.query(`UPDATE rtt_subjects SET zone_id = $2 WHERE id = $1`, [s.id, w.zoneId]);
  await w.c.query(`UPDATE rtt_lessons SET video_id = NULL WHERE id = $1`, [l.id]);
  await w.c.query(`DELETE FROM rtt_readings WHERE id = $1`, [r.id]);
  assert.deepEqual([await four(mover), await of(mover)], [NONE, []], "deleted and taken off");
});

test("a PDF read writes the website's audit row and nothing with a title; a refusal writes none", { skip }, async () => {
  const s = await subject("ZQXSUBJECT");
  const r = await pdfReading(s, `ZQXTITLE ${w.T}`);
  const gone = await pdfReading(s, `ZQXGONE ${w.T}`);
  await record({ reading: gone }, "withdrawn");
  const rows = async () => (await w.c.query(`SELECT action, entity_type, entity_id, metadata FROM audit_log WHERE user_id = $1 ORDER BY created_at`, [teacher.id])).rows;
  const before = (await rows()).length;

  assert.equal(await read(teacher, gone.id), "403 withdrawn");
  assert.equal(await keep(teacher, r.id), "403 not_approved");
  assert.equal(await read(teacher, R.far.id), "404 not_found");
  assert.equal((await rows()).length, before, "refusals write nothing");

  assert.equal(await read(teacher, r.id), "200");
  const now = (await rows()).slice(before);
  assert.deepEqual(now, [{ action: "reading.pdf.view", entity_type: "rtt_reading", entity_id: r.id, metadata: { subjectId: s.id } }]);
  assert.doesNotMatch(JSON.stringify(await rows()), /ZQX/);
});

test("what comes: the PDF's own bytes, the playlist whole, her place, and the link to the phone's copy", { skip }, async () => {
  const file = await phone.rttReading(teacher.token, R.wide.id);
  assert.equal(file.raw, PDF.toString("latin1"));
  assert.deepEqual(
    [file.headers.get("content-type"), file.headers.get("content-length"), file.headers.get("cache-control"), file.headers.get("x-content-type-options")],
    ["application/pdf", String(PDF.length), "private, no-store", "nosniff"],
  );
  const lost = await pdfReading(wide, `Lost ${w.T}`, null);
  assert.equal(await read(teacher, lost.id), "502 object_unavailable");

  const got = (await phone.rttDownload(teacher.token, L.wide.id)).body as RttDownloadResponse;
  assert.deepEqual([got.bytes, got.sha256, got.captions?.en?.[0]?.text, got.transcript?.en], [MP4.length, sha(MP4), "Invented caption", "Invented transcript"]);
  assert.equal(sha(new Uint8Array(await (await fetch(got.url)).arrayBuffer())), sha(MP4));

  await w.c.query(`INSERT INTO learning_resume (user_id, rtt_lesson_id, seconds) VALUES ($1, $2, 42)`, [teacher.id, L.wide.id]);
  const played = (await phone.rttPlay(teacher.token, L.wide.id)).body as RttPlayResponse;
  const playlist = Buffer.from(played.url.split(",")[1]!, "base64").toString();
  assert.match(playlist, /\/storage\/v1\/object\/sign\/videos-hls\/hls\/[0-9a-f-]+\/seg_000\.ts\?token=/);
  assert.deepEqual([played.seconds, played.duration], [42, 90]);

  const items = await list(teacher);
  const video = items.find((i) => i.itemId === L.wide.id)!;
  const reading = items.find((i) => i.itemId === R.wide.id)!;
  assert.deepEqual(
    { ...video, revision: "" },
    { id: M["L.wide"], kind: "video", offlineAllowed: true, download: { bytes: MP4.length, sha256: sha(MP4) }, item: "lesson", itemId: L.wide.id, title: L.wide.title, subjectId: wide.id, subjectName: `Wide ${w.T}`, seconds: 42, duration: 90, revision: "" },
  );
  assert.deepEqual(
    { ...reading, revision: "" },
    { id: M["R.wide"], kind: "file", offlineAllowed: true, download: { bytes: PDF.length, sha256: sha(PDF) }, item: "reading", itemId: R.wide.id, title: R.wide.title, subjectId: wide.id, subjectName: `Wide ${w.T}`, seconds: null, duration: null, revision: "" },
  );
  assert.equal(items.find((i) => i.itemId === L.nocopy.id)!.download, null, "the copy is not made yet");
});

// ── the media page ──────────────────────────────────────────────────────────

const BASE = "../../apps/web/src/app/(authenticated)/admin/programmes/workbook";

/** A server action of the media page, as this person's browser sends it: where it sends her. */
async function submit(who: Person, fields: Record<string, string>): Promise<URL> {
  resetRequest({ "x-real-ip": freshIp() });
  request.cookies = { ...who.cookies };
  const { addMediaAction } = await import(`${BASE}/actions.ts`);
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  try {
    await addMediaAction(fd);
  } catch (e) {
    const to = String((e as { digest?: unknown }).digest).split(";")[2];
    if (to) return new URL(to, "http://x");
    throw e;
  }
  throw new Error("the action did not redirect");
}

test("the media page offers readings and lesson videos; a record begins not allowed offline, once, for administrators only", { skip }, async () => {
  const s = await subject("Admin");
  const r = await pdfReading(s);
  const l = await videoLesson(s);
  const { mediaSources } = await import("../../apps/web/src/lib/workbook/admin-view.ts");
  const offered = async () => mediaSources(await appDb());
  const before = await offered();
  assert.ok(before.readings.some((x) => x.id === r.id && x.name.includes(r.title) && x.name.includes(`Admin ${w.T}`)));
  assert.ok(!before.readings.some((x) => [linkReading, R.wide.id, R.gone.id, R.pending.id].includes(x.id)), "links and what has a record are not offered");
  assert.ok(before.videos.some((x) => x.id === l.video), "a lesson video is offered");

  const page = async () => {
    resetRequest({ "x-real-ip": freshIp() });
    request.cookies = { ...staffAdmin.cookies };
    const { default: Page } = await import(`${BASE}/media/page.tsx`);
    return decodeEntities(await render(withAppRouter(await Page({ searchParams: Promise.resolve({}) }))));
  };
  assert.ok((await page()).includes(`value="reading:${r.id}"`));

  const fields = { kind: "file", fileId: `reading:${r.id}`, title: `Handbook ${w.T}` };
  const to = await submit(staffAdmin, fields);
  assert.equal(to.searchParams.get("notice"), "saved", to.search);
  const rows = async () =>
    (
      await w.c.query(
        `SELECT m.id, m.rights_status AS rights, m.offline_allowed AS offline, f.bucket, f.kind, f.status, f.size_bytes::int AS bytes, f.checksum_sha256 AS sum, f.owner_user_id AS owner
         FROM files f LEFT JOIN learning_media m ON m.file_id = f.id WHERE f.object_key = $1`,
        [r.key],
      )
    ).rows;
  const [made] = await rows();
  mine.media.push(made.id);
  assert.deepEqual({ ...made, id: "" }, { id: "", rights: "pending", offline: false, bucket: "pdfs", kind: "pdf", status: "stored", bytes: PDF.length, sum: sha(PDF), owner: w.admin.id });
  assert.equal(await keep(teacher, r.id), "403 not_approved", "not available offline until somebody says so");

  // Sent again: the same record, one file row.
  assert.equal((await submit(staffAdmin, fields)).searchParams.get("error"), "already_recorded");
  assert.equal((await rows()).length, 1);
  assert.ok(!(await offered()).readings.some((x) => x.id === r.id));

  // Two at the same moment: one record.
  const two = await pdfReading(s);
  const both = await Promise.all([1, 2].map((n) => record({ reading: { ...two, title: `${two.title} ${n}` } }, "pending").catch(() => null)));
  assert.equal(both.filter(Boolean).length, 1);
  assert.equal((await w.c.query(`SELECT count(*)::int AS n FROM files f JOIN learning_media m ON m.file_id = f.id WHERE f.object_key = $1`, [two.key])).rows[0].n, 1);

  // What cannot be recorded leaves nothing behind.
  const m = await lib();
  const lost = await pdfReading(s, `Lost ${w.T}`, null);
  for (const [label, who, id] of [["a link", admin(), linkReading], ["no object", admin(), lost.id], ["nothing", admin(), randomUUID()], ["not an id", admin(), "nope"]] as const) {
    assert.deepEqual(await m.readingFile(await appDb(), who, id), { ok: false, error: "bad_source" }, label);
  }
  const three = await pdfReading(s);
  for (const role of ["teacher", "mentor", "observer", "member"]) assert.deepEqual(await m.readingFile(await appDb(), { id: w.teacher.id, role }, three.id), { ok: false, error: "forbidden" }, role);
  const files = await w.c.query(`SELECT count(*)::int AS n FROM files WHERE object_key = ANY($1::text[])`, [[lost.key, three.key]]);
  assert.equal(files.rows[0].n, 0);
});

// ── the phone's own rules (apps/mobile/src/core), against these routes ──────

/** A phone with its database, and its folder, cache and line to the server, which the test can cut or hook. */
async function handset(userId: string) {
  const device = fakePhone();
  const asked: string[] = [];
  const line = { online: true, piece: undefined as undefined | ((from: number) => Promise<void>) };
  const net: Net = async (url, init) => {
    if (!line.online) throw new Error("no network");
    const u = new URL(url);
    const path = u.pathname.replace("/api/app/v1/", "");
    const token = init.headers.authorization?.slice("Bearer ".length) ?? null;
    const [first, kind, id, what] = path.split("/");
    await w.c.query("DELETE FROM rate_limits WHERE key LIKE $1", [`app-%:${userId}`]);
    asked.push(`${path}${u.search}`);
    const json = () => JSON.parse(init.body as string);
    const r =
      path === "session" ? await phone.post(json())
      : path === "sync" ? await phone.sync(token, json())
      : first !== "rtt" ? null
      : !kind ? await phone.rtt(token)
      : kind === "media" ? await phone.rttMedia(token)
      : kind === "subjects" ? await phone.rttSubject(token, id!)
      : kind === "readings" ? await phone.rttReading(token, id!, { query: u.search })
      : what === "play" ? await phone.rttPlay(token, id!)
      : what === "download" ? await phone.rttDownload(token, id!)
      : await phone.rttLesson(token, id!);
    if (!r) throw new Error(`the test has no road to ${init.method} ${path}`);
    // The files here are plain ASCII, so their text is their bytes.
    return { status: r.status, text: async () => r.raw, arrayBuffer: async () => new Uint8Array(Buffer.from(r.raw, "latin1")).buffer };
  };
  const accounts = new Accounts({ base: "http://app.test", net, secrets: device.store, local: device.local, moment: clockNow, newId: randomUUID });
  const login = await p.account(userId);
  assert.deepEqual(await accounts.signIn(login.email, login.password), { ok: true });
  mine.users.push(userId);
  const a = accounts.current()!;

  const disk = new Map<string, Buffer>();
  const files: Files = {
    free: () => 10 * RESERVE_BYTES,
    size: (name) => disk.get(name)?.length ?? 0,
    append: (name, b) => void disk.set(name, Buffer.concat([disk.get(name) ?? Buffer.alloc(0), b])),
    sha256: async (name) => sha(disk.get(name)!),
    rename: (from, to) => void (disk.set(to, disk.get(from)!), disk.delete(from)),
    remove: (name) => void disk.delete(name),
  };
  const fetchRange = async (url: string, from: number, to: number) => {
    const r = await fetch(url, { headers: { range: `bytes=${from}-${to}` } });
    const bytes = new Uint8Array(await r.arrayBuffer());
    await line.piece?.(from);
    return { status: r.status, bytes };
  };
  const d = new Downloads(a.store, a.api, files, fetchRange, async () => true);
  const cache = new Map<string, Buffer>();
  const readCache = { write: (name: string, b: Uint8Array) => (cache.set(name, Buffer.from(b)), `file:///cache/${name}`), clear: () => cache.clear() };
  /** Signing in reads nothing of RTT by itself: the app asks its list at each contact. */
  const contact = async () => {
    await a.rtt.refresh();
    await d.learn();
  };
  const of = (s: Subject) => a.store.rttMedia().filter((m) => m.subjectId === s.id);
  return { ...a, d, disk, cache, readCache, asked, line, contact, of };
}

/** A subject of her zone with one reading and one lesson that may be kept, and one reading that is online only. */
async function kit(video = MP4) {
  const s = await subject(`Kit ${++order}`, { zoneId: w.zoneId });
  const r = await pdfReading(s);
  const online = await pdfReading(s);
  const l = await videoLesson(s);
  const reading = await record({ reading: r }, "kept");
  await record({ reading: online }, "online");
  const lesson = await record({ lesson: l }, "kept");
  await copy(lesson, video);
  return { s, r, online, l, ids: { reading, lesson } };
}
const newTeacher = async () => (await w.addTeacher(`Phone${++order}`, w.zoneId)).user.id;

test("the phone: the list comes with the contact, and the download manager keeps a PDF and a video, checked, with their captions", { skip }, async () => {
  const k = await kit();
  const m = await lib();
  assert.ok((await m.setCaptions(await appDb(), admin(), { mediaId: k.ids.lesson, language: "en", vtt: "WEBVTT\n\n00:00:01.000 --> 00:00:04.000\nFirst words" })).ok);
  const h = await handset(await newTeacher());
  await h.contact();
  assert.deepEqual(h.of(k.s).map((x) => [x.item, x.itemId, x.id, x.download?.bytes]), [
    ["reading", k.r.id, k.ids.reading, PDF.length],
    ["lesson", k.l.id, k.ids.lesson, MP4.length],
  ]);
  assert.deepEqual(h.d.missing([k.ids.reading, k.ids.lesson]), { ids: [k.ids.reading, k.ids.lesson], bytes: PDF.length + MP4.length });
  h.asked.length = 0;
  await h.d.all([k.ids.reading, k.ids.lesson]);
  assert.deepEqual([h.d.state(k.ids.reading), h.d.state(k.ids.lesson)], [{ is: "done" }, { is: "done" }]);
  assert.deepEqual([h.d.ready(k.ids.reading), h.d.ready(k.ids.lesson)], [`${k.ids.reading}.pdf`, `${k.ids.lesson}.mp4`]);
  assert.ok(h.disk.get(`${k.ids.reading}.pdf`)!.equals(PDF) && h.disk.get(`${k.ids.lesson}.mp4`)!.equals(MP4));
  assert.ok(h.asked.includes(`rtt/readings/${k.r.id}/file?keep=1`) && h.asked.includes(`rtt/lessons/${k.l.id}/download`));
  assert.equal(h.d.words(k.ids.lesson)!.captions?.en?.[0]?.text, "First words");

  // Captions changed after she fetched the video: fetched again at the next contact, the video not.
  assert.ok((await m.setCaptions(await appDb(), admin(), { mediaId: k.ids.lesson, language: "en", vtt: "WEBVTT\n\n00:00:01.000 --> 00:00:04.000\nBetter words" })).ok);
  h.asked.length = 0;
  await h.contact();
  assert.equal(h.d.words(k.ids.lesson)!.captions?.en?.[0]?.text, "Better words");
  await h.contact();
  assert.equal(h.asked.filter((x) => x.endsWith("/download")).length, 1);
});

test("the phone: withdrawn rights and a subject that is not hers any more leave it at the next contact; her ticks stay", { skip }, async () => {
  const k = await kit();
  const h = await handset(await newTeacher());
  await h.contact();
  await h.d.all([k.ids.reading, k.ids.lesson]);
  h.line.online = false;
  h.store.tickRtt("reading", k.r.id, true, "Invented reading");
  assert.ok((await withdraw(k.ids.lesson)).ok);
  await h.contact();
  assert.equal(h.d.ready(k.ids.lesson), `${k.ids.lesson}.mp4`, "without a network nothing is taken away");

  h.line.online = true;
  await h.contact();
  assert.deepEqual([h.d.state(k.ids.lesson), h.d.words(k.ids.lesson), h.d.state(k.ids.reading)], [{ is: "none" }, null, { is: "done" }]);
  assert.deepEqual([...h.disk.keys()], [`${k.ids.reading}.pdf`]);

  await w.c.query(`UPDATE rtt_subjects SET active = false WHERE id = $1`, [k.s.id]);
  await h.contact();
  assert.deepEqual([h.of(k.s), h.disk.size, h.d.state(k.ids.reading)], [[], 0, { is: "none" }]);
  assert.deepEqual([...h.store.rttTicks()], [[k.r.id, true]], "what she ticked is still to be sent");
});

test("the phone: withdrawn while it is downloading: the run stops, nothing is left, and a direct question is refused", { skip }, async () => {
  const k = await kit(Buffer.alloc(PIECE_BYTES + 100, 3));
  const h = await handset(await newTeacher());
  await h.contact();
  let pieces = 0;
  h.line.piece = async () => {
    if (++pieces > 1) return;
    assert.ok((await withdraw(k.ids.lesson)).ok);
    await h.contact();
  };
  await h.d.all([k.ids.lesson]);
  assert.deepEqual([pieces, h.d.state(k.ids.lesson), h.disk.size], [1, { is: "none" }, 0]);

  // Withdrawn between the list and the download: the server says so, and the row goes.
  const two = await kit();
  await h.contact();
  assert.ok((await withdraw(two.ids.reading)).ok);
  await h.d.all([two.ids.reading]);
  assert.deepEqual([h.d.state(two.ids.reading), h.disk.size], [{ is: "none" }, 0]);
});

test("the phone: a PDF that is online only is written to the cache alone; an answer after the screen has gone writes nothing", { skip }, async () => {
  const k = await kit();
  const h = await handset(await newTeacher());
  await h.contact();
  assert.deepEqual(await readPdf(h.api, `rtt/readings/${k.online.id}/file`, h.readCache, () => true), { uri: `file:///cache/${k.online.id}.pdf` });
  assert.ok(h.cache.get(`${k.online.id}.pdf`)!.equals(PDF));
  assert.deepEqual([h.disk.size, h.store.files()], [0, []], "nothing among her files");
  assert.ok(!h.of(k.s).some((x) => x.itemId === k.online.id), "nor offered to keep");

  h.readCache.clear();
  assert.deepEqual(await readPdf(h.api, `rtt/readings/${k.online.id}/file`, h.readCache, () => false), { why: "later" });
  assert.deepEqual(await readPdf(h.api, `rtt/readings/${R.gone.id}/file`, h.readCache, () => true), { why: "gone" }, "withdrawn");
  assert.deepEqual(await readPdf(h.api, `rtt/readings/${R.far.id}/file`, h.readCache, () => true), { why: "gone" }, "not hers");
  h.line.online = false;
  assert.deepEqual(await readPdf(h.api, `rtt/readings/${k.online.id}/file`, h.readCache, () => true), { why: "offline" });
  assert.equal(h.cache.size, 0);
});

test("the phone: her place in a lesson video is kept without a network, sent with the next sync, and the furthest counts", { skip }, async () => {
  const k = await kit();
  const h = await handset(await newTeacher());
  await h.contact();
  h.line.online = false;
  const places = () => h.store.waiting().flatMap((r) => (r.change.kind === "rttPlace" ? [r.change.seconds] : []));
  for (const bad of [Number.NaN, -1, 100_000]) h.store.placeRtt(k.l.id, bad);
  assert.deepEqual(places(), []);
  h.store.placeRtt(k.l.id, 30.9);
  h.store.placeRtt(k.l.id, 20);
  h.store.placeRtt(k.l.id, 50);
  assert.deepEqual(places(), [50]);
  assert.equal(h.store.unsent(), 0, "a place in a video is not her writing");
  assert.deepEqual([h.store.placeOf(k.l.id, 10, 90), h.store.placeOf(k.l.id, 70, 90), h.store.placeOf(k.l.id, 87, 90), h.store.placeOf(randomUUID(), null, 90)], [50, 70, 0, 0]);

  h.line.online = true;
  assert.equal(await h.engine.sync(), "done");
  const server = async () => (await w.c.query(`SELECT seconds FROM learning_resume WHERE user_id = $1 AND rtt_lesson_id = $2`, [h.user.id, k.l.id])).rows[0].seconds;
  assert.deepEqual([await server(), places(), h.of(k.s).find((x) => x.item === "lesson")!.seconds], [50, [], 50]);
  h.store.placeRtt(k.l.id, 5);
  assert.equal(await h.engine.sync(), "done");
  assert.equal(await server(), 50);
});

test("the phone: its list is asked at each contact of somebody with RTT, and of nobody else", { skip }, async () => {
  const k = await kit();
  const h = await handset(await newTeacher());
  await h.rtt.refresh();
  h.asked.length = 0;
  await h.d.resume();
  await h.d.learn();
  assert.deepEqual(h.asked, ["rtt/media"]);
  assert.equal(h.of(k.s).length, 2);

  const other = await handset((await w.user("Nortt", "member")).id);
  await other.rtt.refresh();
  other.asked.length = 0;
  await other.d.resume();
  await other.d.learn();
  assert.deepEqual(other.asked, []);

  // One record that the workbook names without a file of its own: RTT's entry is the one with something to fetch.
  const own = { id: k.ids.reading, kind: "file", offlineAllowed: true, download: null };
  h.store.set("media", [own]);
  assert.equal(h.store.media().find((m) => m.id === k.ids.reading)!.item, "reading");
  h.store.set("media", [{ ...own, download: { bytes: 1, sha256: "a".repeat(64) } }]);
  assert.equal(h.store.media().find((m) => m.id === k.ids.reading)!.item, undefined);
  // The workbook's list already says no: RTT's older one does not bring it back.
  h.store.set("media", [{ ...own, offlineAllowed: false }]);
  assert.equal(h.store.media().find((m) => m.id === k.ids.reading)!.offlineAllowed, false);
});

test("the phone's screens: who and when over a PDF; no share, no other app, no print; the cache emptied at the start; locked when the period is over", () => {
  assert.equal(stamp({ name: "Invented Name", email: "a@example.invalid" }, new Date(2030, 0, 5), ["Jan"]), "Invented Name · 5 Jan 2030 · OBS-CONFIDENTIAL");
  assert.equal(stamp({ name: null, email: "a@example.invalid" }, new Date(2030, 0, 5), ["Jan"]), "a@example.invalid · 5 Jan 2030 · OBS-CONFIDENTIAL");
  const read = (f: string) => readFileSync(join(resolve(__dirname, "../../apps/mobile/src"), f), "utf8");
  const reading = read("ui/Pdf.tsx");
  assert.match(reading, /PdfRendererView/);
  assert.match(reading, /const mark = stamp\(/);
  assert.match(reading, /<Text [^>]*style=\{own\.mark\}>\s*\{mark\}\s*<\/Text>/, "and it is drawn");
  assert.match(reading, /app\.lock/);
  assert.match(reading, /readCache\.clear\(\)/, "gone when the screen closes");
  assert.doesNotMatch(reading, /Linking|openURL|Sharing|shareAsync|Share\.|expo-print|printAsync|WebView/);
  assert.match(read("native/files.ts"), /^try \{\r?\n\s*readCache\.clear\(\);/m, "and at the next start");
  assert.match(read("app/lesson/[subject]/[lesson].tsx"), /app\.lock/);
  // On a shared phone: what the person before had open is not under the screens of the next.
  assert.match(read("app/_layout.tsx"), /was\.current !== user[^}]*router\.dismissAll\(\)/);
});

test("a video that was watched to its end begins again", () => {
  assert.deepEqual([fromHere(0, 66), fromHere(60, 66), fromHere(61, 66), fromHere(66, 66), fromHere(61, null)], [0, 60, 0, 0, 61]);
  const player = readFileSync(join(resolve(__dirname, "../../apps/mobile/src"), "ui/Video.tsx"), "utf8");
  assert.match(player, /"playToEnd", \(\) => onSeen\(Math\.floor\(player\.duration\)\)/, "its end is a place, whatever the quarter minute");
});
