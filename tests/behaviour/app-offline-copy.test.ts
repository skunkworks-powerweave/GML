// The one MP4 a phone keeps (spec 174, F3 and plan F11): the worker makes it
// from the original with a real ffmpeg, when the video's rights record says it
// may be kept offline, and the phone's API gives it out only while that holds.
//
// Needs a database AND ffmpeg/ffprobe on PATH; skips, saying so, without them.
// Storage is the in-process fake in _storage.ts, Auth the fake in
// _fake_gotrue.ts; one small proxy puts both at one address, as Supabase does.
// The media here is invented: a test card and a tone.

import { appProvider, closeAppDb, phone, type AppProvider } from "./_app-api.ts";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { needsDatabase, connect } from "./_harness.js";
import { definition, workbookWorld, type Person } from "./_workbook-world.js";
import { startFakeStorage, type FakeStorage } from "./_storage.js";
import { waitFor, withWorkerWorld } from "./_worker.js";
import { makeOfflineCopy, queueOfflineCopies } from "../../apps/worker/src/transcode.ts";

const tools = ["ffmpeg", "ffprobe"].every((bin) => spawnSync(bin, ["-version"]).status === 0);
if (!tools && process.env.GML_REQUIRE_FFMPEG === "1") {
  throw new Error("GML_REQUIRE_FFMPEG=1 but ffmpeg/ffprobe are not on PATH");
}
const skip = needsDatabase() || (tools ? false : "ffmpeg/ffprobe not on PATH -- this encodes a real video");

let p: AppProvider;
let x: Awaited<ReturnType<typeof workbookWorld>>;
let pg: AppProvider["pg"];
let storage: FakeStorage;
let proxy: Server;
let providerUrl: string;
const dir = tools ? mkdtempSync(join(tmpdir(), "gml-offline-")) : "";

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

before(async () => {
  if (skip) return;
  p = await appProvider();
  pg = p.pg;
  x = await workbookWorld(pg, "offcopy");
  storage = await startFakeStorage();
  providerUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  proxy = await startProxy(providerUrl, storage.url);
  process.env.NEXT_PUBLIC_SUPABASE_URL = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
});

const made: string[] = [];
after(async () => {
  if (skip) return;
  process.env.NEXT_PUBLIC_SUPABASE_URL = providerUrl;
  await pg.query("DELETE FROM jobs WHERE queue = 'transcode' AND name = 'offline_copy'");
  // A withdrawn record refuses every change, so as the fixtures do: with the triggers off, on this connection.
  await pg.query("SET session_replication_role = replica");
  await pg.query("UPDATE learning_media SET offline_file_id = NULL WHERE id = ANY($1)", [made]);
  await pg.query("DELETE FROM files WHERE kind = 'video_offline' AND split_part(object_key, '/', 2) = ANY($1)", [made]);
  await pg.query("SET session_replication_role = DEFAULT");
  await x.finish();
  await p.close();
  await closeAppDb();
  proxy.closeAllConnections();
  proxy.close();
  await storage.close();
  rmSync(dir, { recursive: true, force: true });
});

/** A short synthetic clip: a test card, `seconds` long, with a tone unless `silent`. */
function clip(name: string, { size = "640x480", silent = false, audioOnly = false, extra = [] as string[] } = {}): Buffer {
  const out = join(dir, name);
  const r = spawnSync("ffmpeg", [
    "-hide_banner", "-loglevel", "error", "-y",
    ...(audioOnly ? [] : ["-f", "lavfi", "-i", `testsrc2=size=${size}:rate=25`]),
    ...(silent ? [] : ["-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100"]),
    "-t", "1", ...(audioOnly ? [] : ["-pix_fmt", "yuv420p", "-c:v", "libx264"]), ...(silent ? [] : ["-c:a", "aac"]),
    ...extra, out,
  ]);
  if (r.status !== 0) throw new Error(`could not make a source: ${r.stderr}`);
  return readFileSync(out);
}

function probe(body: Buffer) {
  const file = join(dir, `probe-${made.length}-${body.length}.mp4`);
  writeFileSync(file, body);
  const r = spawnSync("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", file], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout) as {
    streams: { codec_type: string; codec_name: string; profile?: string; pix_fmt?: string; width?: number; height?: number }[];
    format: { tags?: Record<string, string> };
  };
}

/** A video of the library with its original in Storage, and its rights record. */
let n = 0;
async function video(source: Buffer | null, values: Record<string, unknown> = {}) {
  const key = `test/${x.t}/${++n}.mp4`;
  if (source) storage.put("videos-original", key, source, "video/mp4");
  const file = await x.f.row("files", { bucket: "videos-original", object_key: key, mime_type: "video/mp4", kind: "video_original", status: "stored" });
  const submission = await x.f.row("video_submissions", { file_id: file, source: "direct", status: "ready", hls_master_key: `${x.t}/${n}/master.m3u8`, verified_at: new Date(), context_type: "generic", submitted_by_user_id: x.admin });
  const id = await x.media({ kind: "video", video_submission_id: submission, title: `Clip ${made.length} ${x.t}`, offline_allowed: true, ...values });
  made.push(id);
  return { id, file, submission };
}

type Copy = { offline_file_id: string | null; bucket: string; object_key: string; mime_type: string; kind: string; status: string; size_bytes: number; checksum_sha256: string };
const copyOf = async (mediaId: string) =>
  (await pg.query<Copy>(
    "SELECT m.offline_file_id, f.bucket, f.object_key, f.mime_type, f.kind, f.status, f.size_bytes, f.checksum_sha256 FROM learning_media m LEFT JOIN files f ON f.id = m.offline_file_id WHERE m.id = $1",
    [mediaId],
  )).rows[0]!;
const sha = (body: Buffer) => createHash("sha256").update(body).digest("hex");
const copies = (mediaId: string) => storage.keys("videos-original", `offline/${mediaId}`);

test("the copy: a 360p MP4 that plays everywhere, starts before it is all read, and says nothing about where it was filmed", { skip, timeout: 120_000 }, async () => {
  const clipWithPlace = clip("place.mp4", { extra: ["-metadata", "location=+34.1526+077.5771/", "-metadata", "title=Invented place"] });
  assert.ok(probe(clipWithPlace).format.tags?.location, "the source says where it was filmed, or this test proves nothing");
  const v = await video(clipWithPlace);

  await makeOfflineCopy({ mediaId: v.id });

  const c = await copyOf(v.id);
  assert.ok(c.offline_file_id, "the record names its file");
  assert.deepEqual([c.bucket, c.kind, c.mime_type, c.status], ["videos-original", "video_offline", "video/mp4", "stored"]);
  const stored = storage.get(c.bucket, c.object_key)!;
  assert.ok(stored, "the object is there");
  assert.equal(c.size_bytes, stored.body.length);
  assert.equal(c.checksum_sha256, sha(stored.body));
  assert.match(c.object_key, new RegExp(`^offline/${v.id}/`));

  const out = probe(stored.body);
  const picture = out.streams.find((s) => s.codec_type === "video")!;
  assert.deepEqual([picture.codec_name, picture.profile, picture.pix_fmt, picture.width, picture.height], ["h264", "High", "yuv420p", 480, 360]);
  assert.equal(out.streams.find((s) => s.codec_type === "audio")?.codec_name, "aac");
  assert.equal(out.format.tags?.location, undefined);
  assert.equal(out.format.tags?.title, undefined);
  assert.ok(stored.body.indexOf("moov") < stored.body.indexOf("mdat"), "the index comes first");

  await makeOfflineCopy({ mediaId: v.id });
  assert.equal((await copyOf(v.id)).offline_file_id, c.offline_file_id, "once it has its file it is left alone");
  assert.equal(copies(v.id).length, 1);
});

test("a silent video is copied without sound; a file with no picture is refused for good", { skip, timeout: 120_000 }, async () => {
  const silent = await video(clip("silent.mp4", { size: "320x240", silent: true }));
  await makeOfflineCopy({ mediaId: silent.id });
  const c = await copyOf(silent.id);
  const out = probe(storage.get(c.bucket, c.object_key)!.body);
  assert.deepEqual(out.streams.map((s) => [s.codec_type, s.height]), [["video", 240]], "no sound, and never scaled up");

  const tone = await video(clip("tone.m4a", { audioOnly: true }));
  await assert.rejects(makeOfflineCopy({ mediaId: tone.id }), (err: Error) => err.name === "PermanentJobError");
  assert.equal((await copyOf(tone.id)).offline_file_id, null);
  assert.equal(copies(tone.id).length, 0);
});

test("nothing is made for a record that may not be kept: not approved, online only, or withdrawn", { skip }, async () => {
  const source = clip("kept.mp4");
  const pending = await video(source, { rights_status: "pending", offline_allowed: false });
  const online = await video(source, { offline_allowed: false });
  const gone = await video(source, { offline_allowed: false, rights_status: "withdrawn", withdrawn_at: new Date(), withdrawn_reason: "Invented" });
  for (const v of [pending, online, gone]) {
    await makeOfflineCopy({ mediaId: v.id });
    assert.equal((await copyOf(v.id)).offline_file_id, null);
    assert.equal(copies(v.id).length, 0);
  }
});

test("rights withdrawn while the copy is made: nothing is attached", { skip, timeout: 120_000 }, async () => {
  const v = await video(clip("race.mp4"));
  const other = await connect();
  try {
    // Withdrawn but not yet committed: the worker's first look still sees "approved", and its last one has to wait.
    await other.query("BEGIN");
    await other.query("UPDATE learning_media SET rights_status = 'withdrawn', withdrawn_at = now(), withdrawn_reason = 'Invented', offline_allowed = false WHERE id = $1", [v.id]);
    let settled = false;
    const run = makeOfflineCopy({ mediaId: v.id }).finally(() => (settled = true));
    assert.ok(await waitFor(async () => copies(v.id).length > 0, 90_000, 100), "it got as far as the upload");
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(settled, false, "it waits for the record, not for its own picture of it");
    await other.query("COMMIT");
    await run;
  } finally {
    await other.end();
  }
  assert.equal((await copyOf(v.id)).offline_file_id, null);
  const { rows } = await pg.query("SELECT 1 FROM files WHERE kind = 'video_offline' AND split_part(object_key, '/', 2) = $1", [v.id]);
  assert.equal(rows.length, 0);
  assert.equal(copies(v.id).length, 0, "what was made is not left in Storage");
});

test("two runs for one video at once: the copy the record names is still there", { skip, timeout: 120_000 }, async () => {
  const v = await video(clip("twice.mp4"));
  await Promise.all([makeOfflineCopy({ mediaId: v.id }), makeOfflineCopy({ mediaId: v.id })]);
  const c = await copyOf(v.id);
  assert.ok(storage.get(c.bucket, c.object_key), "the run that came second did not take it away");
  assert.deepEqual(copies(v.id), [c.object_key]);
});

test("the sweep asks once for each state of a record", { skip }, async () => {
  const wanted = await video(null);
  const online = await video(null, { offline_allowed: false });
  const jobs = async (id: string) =>
    (await pg.query<{ status: string }>("SELECT status FROM jobs WHERE queue = 'transcode' AND name = 'offline_copy' AND payload->>'mediaId' = $1", [id])).rows.map((r) => r.status);

  await queueOfflineCopies();
  await queueOfflineCopies();
  assert.deepEqual(await jobs(wanted.id), ["queued"]);
  assert.deepEqual(await jobs(online.id), []);

  await pg.query("UPDATE jobs SET status = 'dead', completed_at = now() WHERE name = 'offline_copy' AND payload->>'mediaId' = $1", [wanted.id]);
  await queueOfflineCopies();
  assert.deepEqual(await jobs(wanted.id), ["dead"], "a video that cannot be copied is not tried every minute");

  await pg.query("UPDATE learning_media SET updated_at = clock_timestamp() WHERE id = $1", [wanted.id]);
  await queueOfflineCopies();
  assert.deepEqual((await jobs(wanted.id)).sort(), ["dead", "queued"], "a change of the record asks again");
});

test("the real worker process finds the video, makes its copy and attaches it", { skip, timeout: 120_000 }, async () => {
  await withWorkerWorld(async (w) => {
    await w.q(`CREATE TABLE ${w.schema}.learning_media (LIKE public.learning_media INCLUDING ALL)`);
    const [submission] = await w.q<{ id: string; file_id: string }>(
      `INSERT INTO ${w.schema}.video_submissions (file_id, source, status, context_type, hls_master_key, verified_at) VALUES (gen_random_uuid(), 'direct', 'ready', 'generic', 'invented/master.m3u8', now()) RETURNING id, file_id`,
    );
    await w.q(
      `INSERT INTO ${w.schema}.files (id, bucket, object_key, mime_type, kind, status) VALUES ($1, 'videos-original', $2, 'video/mp4', 'video_original', 'stored')`,
      [submission!.file_id, `direct/${submission!.id}`],
    );
    storage.put("videos-original", `direct/${submission!.id}`, clip("worker.mp4"), "video/mp4");
    const [media] = await w.q<{ id: string }>(
      `INSERT INTO ${w.schema}.learning_media (kind, title, rights_status, offline_allowed, video_submission_id) VALUES ('video', 'Invented', 'approved', true, $1) RETURNING id`,
      [submission!.id],
    );

    const worker = w.spawnWorker({ NEXT_PUBLIC_SUPABASE_URL: storage.url });
    const done = await waitFor(async () => (await w.q<{ offline_file_id: string | null }>(`SELECT offline_file_id FROM ${w.schema}.learning_media WHERE id = $1`, [media!.id]))[0]!.offline_file_id, 90_000, 500);
    assert.ok(done, `no copy was attached\n${worker.output()}`);
    assert.equal((await w.q(`SELECT 1 FROM ${w.schema}.files WHERE id = $1 AND kind = 'video_offline' AND status = 'stored'`, [done])).length, 1);
    assert.equal(copies(media!.id).length, 1);
  });
});

test("the phone's API: the link, size and checksum while it may be kept, and not otherwise", { skip, timeout: 120_000 }, async () => {
  const v = await video(clip("api.mp4"));
  const w = await x.workbook("submit", { media: [v.id] });
  const me: Person = await x.person("offline");
  const token = (await p.signedIn(me.user)).accessToken;
  const seen = async () => {
    const b = (await phone.bootstrap(token)).body;
    const activity = b.enrolments.flatMap((e) => e.workbook?.modules ?? []).flatMap((m) => m.activities).find((a) => a.id === w.activity)!;
    return { media: b.media.find((m) => m.id === v.id)!, hash: activity.version!.hash };
  };
  const ask = async () => {
    const r = await phone.download(token, v.id);
    return r.status === 200 ? r : `${r.status} ${r.error}`;
  };

  const before = await seen();
  assert.equal(before.media.download, null);
  assert.equal(await ask(), "409 not_ready");

  await makeOfflineCopy({ mediaId: v.id });
  const c = await copyOf(v.id);
  const after = await seen();
  assert.deepEqual(after.media.download, { bytes: c.size_bytes, sha256: c.checksum_sha256 });
  assert.notEqual(after.hash, before.hash, "a phone reads the version again");

  const answer = await phone.download(token, v.id);
  assert.equal(answer.status, 200, answer.raw);
  const link = answer.body as unknown as { url: string; expiresAt: string; bytes: number; sha256: string };
  assert.equal(link.bytes, c.size_bytes);
  assert.equal(link.sha256, c.checksum_sha256);
  const left = Date.parse(link.expiresAt) - Date.now();
  assert.ok(left > 50 * 60_000 && left <= 60 * 60_000, `one hour: ${left}`);
  assert.equal(answer.headers.get("cache-control"), "private, no-store");
  const whole = Buffer.from(await (await fetch(link.url)).arrayBuffer());
  assert.equal(sha(whole), link.sha256);
  const rest = await fetch(link.url, { headers: { range: `bytes=100-${link.bytes - 1}` } });
  assert.equal(rest.status, 206, "a download goes on from where it stopped");

  // The object is gone from Storage: no link to nothing.
  const held = storage.get(c.bucket, c.object_key)!;
  await fetch(`${storage.url}/storage/v1/object/${c.bucket}`, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ prefixes: [c.object_key] }) });
  assert.equal(await ask(), "409 not_ready");
  storage.put(c.bucket, c.object_key, held.body, held.contentType);

  // The file's row says it is deleted: its status is looked at again each time.
  await pg.query("UPDATE files SET deleted_at = now() WHERE id = $1", [c.offline_file_id]);
  assert.equal(await ask(), "409 not_ready");
  assert.equal((await seen()).media.download, null);
  await pg.query("UPDATE files SET deleted_at = NULL WHERE id = $1", [c.offline_file_id]);

  await pg.query("UPDATE learning_media SET offline_allowed = false, updated_at = clock_timestamp() WHERE id = $1", [v.id]);
  assert.equal(await ask(), "403 offline_not_allowed");
  assert.equal((await seen()).media.download, null);

  const withdraw = "UPDATE learning_media SET rights_status = 'withdrawn', withdrawn_at = now(), withdrawn_reason = 'Invented', offline_allowed = false, updated_at = clock_timestamp()";
  await assert.rejects(pg.query(`${withdraw} WHERE id = $1`, [v.id]), { constraint: "learning_media_offline_file_check" }, "a withdrawn record names no file");
  await pg.query(`${withdraw}, offline_file_id = NULL WHERE id = $1`, [v.id]);
  assert.equal(await ask(), "403 withdrawn");
});

test("the picture of an activity for the phone: with her token, of her version only, each opening on record", { skip: needsDatabase() }, async () => {
  const bytes = Buffer.from("\x89PNG\r\n\x1a\n invented picture", "latin1");
  const key = `test/${x.t}/${randomUUID()}.png`;
  storage.put("documents", key, bytes, "image/png");
  const file = await x.f.row("files", { bucket: "documents", object_key: key, mime_type: "image/png", kind: "attachment", status: "stored" });
  const picture = await x.media({ kind: "file", file_id: file, title: `Picture ${x.t}` });
  const withPicture = definition();
  withPicture.parts[0]!.blocks.push({ id: "picture", type: "image", mediaId: picture, alt: { en: "Invented picture" } } as never);
  const activity = await x.activity("submit");
  const version = await x.version(activity, { definition: withPicture, media: [picture] });
  await x.release(activity, version, "submit");
  const her = await x.person("picture");
  const elsewhere = await x.person("picture-other", { cohortId: await x.newCohort("picture-other") });
  const hers = (await p.signedIn(her.user)).accessToken;
  const theirs = (await p.signedIn(elsewhere.user)).accessToken;

  const { GET } = await import("../../apps/web/src/app/api/app/v1/media/[id]/file/route.ts");
  const res = await GET(new Request(`http://app.test/api/app/v1/media/${picture}/file`, { headers: { authorization: `Bearer ${hers}` } }), { params: Promise.resolve({ id: picture }) });
  assert.equal(res.status, 200);
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), bytes);
  assert.deepEqual(["content-type", "cache-control", "x-content-type-options"].map((h) => res.headers.get(h)), ["image/png", "private, no-store", "nosniff"]);
  const opened = () => pg.query<{ user_id: string }>("SELECT user_id FROM audit_log WHERE entity_id = $1 AND action = 'document.viewed'", [picture]);
  assert.deepEqual((await opened()).rows.map((r) => r.user_id), [her.user]);

  const said = async (token: string | null, id = picture) => {
    const r = await phone.file(token, id);
    return [r.status, r.error];
  };
  assert.deepEqual(await said(theirs), [404, "not_found"], "another cohort");
  assert.deepEqual(await said(hers, randomUUID()), [404, "not_found"]);
  assert.deepEqual(await said(hers, "not-an-id"), [404, "not_found"]);
  assert.deepEqual(await said(null), [401, "unauthenticated"]);
  await pg.query("UPDATE learning_media SET rights_status = 'withdrawn', withdrawn_at = now(), withdrawn_reason = 'Invented' WHERE id = $1", [picture]);
  assert.deepEqual(await said(hers), [404, "not_found"], "withdrawn is final");
  assert.deepEqual((await opened()).rows.length, 1, "a refusal is no opening");
});
