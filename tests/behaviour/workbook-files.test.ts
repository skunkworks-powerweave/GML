// Files in the ASCEND workbook (spec 174; plan E6, WP 4.1c): the pictures and
// PDFs an activity shows, and the photos and PDFs a participant adds to her
// answers -- the real routes against Postgres and an in-process Storage
// (./_storage.ts). All text, bytes and places are invented.
//
// Who opens a picture or PDF of an activity: a participant whose version shows
// it, an administrator, a trainer only behind the trainer switch. Every refusal
// is the same 404. Her own files are added and removed only while her draft is
// open; staff open them only once sent and while her consent stands. A photo
// that says where it was taken is refused.

import { stubSupabaseServer, request, resetRequest, render, mount, hostElements, textOf, withAppRouter, webRequire, decodeEntities, h } from "./_ui.js";
import { closeAppDb, signIn } from "./_server-actions.js";
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createHash, randomUUID } from "node:crypto";
import type { Client } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { connect, needsDatabase, withClient } from "./_harness.js";
import { startFakeStorage, type FakeStorage } from "./_storage.js";
import { withRowFault } from "./_fake_gotrue.js";
import { ASCEND, daysFromNow, definition, workbookWorld, type Person, type Workbook } from "./_workbook-world.js";

stubSupabaseServer();
const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});
beforeEach(() => {
  resetRequest();
  signIn(null);
});

const { createClient } = createRequire(new URL("../../apps/web/package.json", import.meta.url))("@supabase/supabase-js") as typeof import("@supabase/supabase-js");

const filesLib = () => import("../../apps/web/src/lib/workbook/files.ts");
const submitLib = () => import("../../apps/web/src/lib/workbook/submit.ts");
const releaseLib = () => import("../../apps/web/src/lib/workbook/release.ts");
const mediaLib = () => import("../../apps/web/src/lib/workbook/media.ts");

// ── invented bytes ──────────────────────────────────────────────────────────

const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n", "latin1");
const pdf = (n: number | string) => Buffer.concat([PDF, Buffer.from(`% invented ${n}\n%%EOF\n`, "latin1")]);
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_END = Buffer.from("\0\0\0\0IEND\xaeB`\x82", "latin1");
const png = (...chunks: Buffer[]) => Buffer.concat([PNG_SIGNATURE, ...chunks, Buffer.alloc(16), PNG_END]);
const chunk = (type: string, data: Buffer) => {
  const size = Buffer.alloc(4);
  size.writeUInt32BE(data.length);
  return Buffer.concat([size, Buffer.from(type, "latin1"), data, Buffer.alloc(4)]);
};

/** A TIFF block as EXIF holds it: one entry in the first directory, and for `gps` a GPS directory with that tag. */
function tiff(gps: number | null, little = true) {
  const u16 = (n: number) => (little ? Buffer.from([n & 255, n >> 8]) : Buffer.from([n >> 8, n & 255]));
  const u32 = (n: number) => {
    const b = Buffer.alloc(4);
    little ? b.writeUInt32LE(n) : b.writeUInt32BE(n);
    return b;
  };
  const directory = (tag: number, type: number, count: number, value: number) => Buffer.concat([u16(1), u16(tag), u16(type), u32(count), u32(value), u32(0)]);
  const head = Buffer.concat([Buffer.from(little ? "II" : "MM", "latin1"), u16(42), u32(8)]);
  return gps === null ? Buffer.concat([head, directory(0x0112, 3, 1, 1)]) : Buffer.concat([head, directory(0x8825, 4, 1, 26), directory(gps, 5, 3, 0)]);
}
const app1 = (data: Buffer) => Buffer.concat([Buffer.from([0xff, 0xe1, (data.length + 2) >> 8, (data.length + 2) & 255]), data]);
const jpeg = (...segments: Buffer[]) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x01, 0x02]), ...segments, Buffer.from([0xff, 0xd9])]);
const exifJpeg = (block: Buffer) => jpeg(app1(Buffer.concat([Buffer.from("Exif\0\0", "latin1"), block])));

const LOCATED: [string, Buffer][] = [
  ["a JPEG with a latitude", exifJpeg(tiff(2))],
  ["a JPEG, big endian, with a longitude", exifJpeg(tiff(4, false))],
  ["a PNG with a latitude", png(chunk("eXIf", tiff(2)))],
  ["a JPEG whose XMP names a latitude", jpeg(app1(Buffer.from('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta exif:GPSLatitude="12,34.5N"/>', "latin1")))],
];
const UNLOCATED: [string, Buffer][] = [
  ["a JPEG with an orientation only", exifJpeg(tiff(null))],
  // Cameras with location off write the GPS directory with its version alone.
  ["a JPEG with an empty GPS directory", exifJpeg(tiff(0))],
  ["a plain PNG", png()],
];

// ── the world ───────────────────────────────────────────────────────────────

type World = Awaited<ReturnType<typeof workbookWorld>>;
type Db = Parameters<Awaited<ReturnType<typeof filesLib>>["addUpload"]>[0];
type Ctx = { x: World; db: Db; c: Client; storage: FakeStorage; person: (name: string, opts?: Parameters<World["person"]>[1]) => Promise<Person>; own: (userId: string) => void };

const inWorld = (label: string, body: (ctx: Ctx) => Promise<void>) =>
  withClient(async (c) => {
    const x = await workbookWorld(c, label);
    const storage = await startFakeStorage();
    /** What a login uploads goes with the world: the records first, then the files. */
    const own = (userId: string) => {
      x.f.defer(`DELETE FROM files WHERE owner_user_id = $1`, [userId]);
      x.f.defer(`DELETE FROM learning_media WHERE file_id IN (SELECT id FROM files WHERE owner_user_id = $1)`, [userId]);
    };
    own(x.admin);
    const person: Ctx["person"] = async (name, opts) => {
      const p = await x.person(name, opts);
      own(p.user);
      await x.consent(p);
      return p;
    };
    try {
      request.supabaseAdmin = createClient(storage.url, "service-role-test-key", { auth: { persistSession: false, autoRefreshToken: false } });
      await body({ x, db: drizzle(c) as unknown as Db, c, storage, person, own });
    } finally {
      signIn(null);
      request.supabaseAdmin = undefined;
      await storage.close();
      await x.finish();
    }
  });

const PHOTO_BLOCK = { id: "photo", type: "upload", label: { en: "Invented photo of your work" } };
/** The world's two questions and an upload box; `media` adds a picture of each. */
const withUpload = (media: string[] = []) => {
  const d = definition();
  d.parts[1]!.blocks.push(PHOTO_BLOCK as never);
  d.parts[0]!.blocks.push(...(media.map((mediaId, i) => ({ id: `picture-${i + 1}`, type: "image", mediaId, alt: { en: "Invented picture" } })) as never[]));
  return d;
};

async function released(x: World, def: unknown = withUpload(), opts: Parameters<World["release"]>[3] & { media?: string[]; policy?: "submit" | "approve" } = {}): Promise<Workbook> {
  const policy = opts.policy ?? "submit";
  const activity = await x.activity(policy);
  const version = await x.version(activity, { definition: def, media: opts.media });
  return { activity, version, cohort: opts.cohort ?? x.cohort, policy, ...(await x.release(activity, version, policy, opts)) };
}

const as = (p: Person) => signIn({ id: p.user, role: "member" });
const asAdmin = (x: World) => signIn({ id: x.admin, role: "programme_admin" });

async function post(fields: Record<string, string>, file: Buffer | null, name = "invented.jpg") {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  if (file) fd.set("file", new Blob([file], { type: "image/jpeg" }), name);
  const { POST } = await import("../../apps/web/src/app/api/documents/route.ts");
  const res = await POST(new Request("http://app.test/api/documents", { method: "POST", body: fd, headers: { host: "app.test" } }));
  return { status: res.status, body: (await res.json()) as { error?: string; fileId?: string; mediaId?: string } };
}
const fieldsFor = (p: Person, w: Workbook, more: Record<string, string> = {}) => ({ purpose: "workbook", activityId: w.activity, enrolmentId: p.enrolment, versionId: w.version, ...more });
/** She adds a file through the route. */
const add = (p: Person, w: Workbook, file: Buffer, more: Record<string, string> = {}, name?: string) => (as(p), post(fieldsFor(p, w, more), file, name));
async function added(p: Person, w: Workbook, file: Buffer, name?: string) {
  const r = await add(p, w, file, {}, name);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.fileId!;
}
const remove = async (db: Db, p: Person, w: Workbook, fileId: string, more: { enrolmentId?: string } = {}) =>
  (await filesLib()).removeUpload(db, p.user, { activityId: w.activity, enrolmentId: p.enrolment, fileId, ...more });

async function openDoc(fileId: string) {
  const { GET } = await import("../../apps/web/src/app/api/documents/[id]/route.ts");
  return GET(new Request(`http://app.test/api/documents/${fileId}`), { params: Promise.resolve({ id: fileId }) });
}
async function openMedia(mediaId: string) {
  const { GET } = await import("../../apps/web/src/app/api/workbook/file/[mediaId]/route.ts");
  return GET(new Request(`http://app.test/api/workbook/file/${mediaId}`), { params: Promise.resolve({ mediaId }) });
}

const attempts = async (c: Client, p: Person, w: Workbook) =>
  (
    await c.query(
      `SELECT s.id, s.status, s.revision, s.answers, s.activity_version_id AS version,
              (SELECT coalesce(array_agg(f.file_id::text ORDER BY f.created_at, f.id), '{}') FROM assignment_submission_files f WHERE f.submission_id = s.id) AS files
         FROM assignment_submissions s WHERE s.enrolment_id = $1 AND s.assignment_id = $2 ORDER BY s.attempt`,
      [p.enrolment, w.assignment],
    )
  ).rows as { id: string; status: string; revision: number; answers: Record<string, unknown>; version: string; files: string[] }[];
const auditOf = async (c: Client, entityId: string, action: string) =>
  (await c.query(`SELECT entity_type, user_id, metadata FROM audit_log WHERE entity_id = $1 AND action = $2 ORDER BY created_at, id`, [entityId, action])).rows;
const stored = (s: FakeStorage) => s.keys("documents");
const said = (r: { ok: boolean; error?: string }) => (r.ok ? "ok" : r.error!);

/** Sends what is in her draft, from a screen that is up to date. */
async function send(db: Db, c: Client, p: Person, w: Workbook) {
  const [a] = (await attempts(c, p, w)).slice(-1);
  return (await submitLib()).submitWorkbookAttempt(db, { id: p.user, role: "member" }, { activityId: w.activity, submitKey: randomUUID(), versionId: w.version, attempt: 1, baseRevision: a?.revision ?? 0 });
}
const FILLED = { pick: ["no"], why: "Invented reason" };
async function filledDraft(x: World, p: Person, w: Workbook) {
  await x.start(p, w);
  return x.draft(p, w, FILLED);
}

async function waiting(c: Client, client: Client) {
  const pid = (client as unknown as { processID: number }).processID;
  for (const until = Date.now() + 10_000; ; ) {
    if ((await c.query("SELECT cardinality(pg_blocking_pids($1)) AS n", [pid])).rows[0].n > 0) return;
    assert.ok(Date.now() < until, "it waits for the lock");
    await new Promise((r) => setTimeout(r, 20));
  }
}
/** `hold` locks in an open transaction; `first` then `second` queue behind it on their own connections; then it commits. */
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

// ── the database ────────────────────────────────────────────────────────────

test("the database lets a file onto a workbook attempt only when its version asks for one, and only while it is a draft", { skip }, () =>
  inWorld("wbf-db", async ({ x, c, person }) => {
    const her = await person("her");
    const asks = await released(x);
    const not = await released(x, definition());
    const link = async (submission: string) => {
      const file = await x.f.row("files", { bucket: "documents", object_key: `t/${randomUUID()}`, mime_type: "application/pdf", kind: "attachment", status: "stored" });
      return c.query(`INSERT INTO assignment_submission_files (submission_id, file_id) VALUES ($1, $2)`, [submission, file]);
    };
    await x.start(her, asks);
    await x.start(her, not);
    const yes = await x.draft(her, asks, FILLED);
    await link(yes);
    await assert.rejects(link(await x.draft(her, not, FILLED)), { code: "23514", constraint: "workbook_attempt_without_files" });
    await x.submit(her, yes);
    await assert.rejects(link(yes), { code: "23514", constraint: "assignment_file_while_draft" });
  }));

// ── the administrators' pictures and PDFs ───────────────────────────────────

test("an administrator adds a picture or a PDF: typed from its bytes, filed, recorded as pending with one audit row; nothing is kept of a refused one", { skip }, () =>
  inWorld("wbf-admin", async ({ x, c, storage, person }) => {
    const upload = (bytes: Buffer, more: Record<string, string> = {}) =>
      post({ purpose: "workbook_media", title: `Invented picture ${x.t}`, attribution: "Invented artist", licence: "Invented licence", rightsNote: "", ...more }, bytes, "invented.bin");
    const her = await person("her");
    const before = stored(storage);
    const records = async () => (await c.query(`SELECT count(*)::int AS n FROM learning_media WHERE title LIKE $1`, [`%${x.t}`])).rows[0].n as number;

    signIn(null);
    assert.equal((await upload(png())).status, 401);
    as(her);
    assert.deepEqual(await upload(png()), { status: 403, body: { error: "forbidden" } });

    asAdmin(x);
    const refusals: [string, Buffer, Record<string, string>, number, string][] = [
      ["a page renamed", Buffer.from("<!doctype html><p>Invented</p>"), {}, 422, "unsupported"],
      ["cut short", png().subarray(0, 12), {}, 422, "truncated"],
      ["empty", Buffer.alloc(0), {}, 400, "no_file"],
      ["too large", Buffer.concat([PDF, Buffer.alloc(9 * 1024 * 1024)]), {}, 413, "too_large"],
      ["no title", png(), { title: " " }, 400, "invalid"],
      ...LOCATED.map(([label, bytes]): [string, Buffer, Record<string, string>, number, string] => [label, bytes, {}, 422, "location"]),
    ];
    for (const [label, bytes, more, status, error] of refusals) {
      const r = await upload(bytes, more);
      assert.deepEqual([r.status, r.body.error], [status, error], label);
    }
    assert.deepEqual([stored(storage), await records()], [before, 0]);

    let n = 0;
    for (const [label, bytes, type, ext] of [
      ...UNLOCATED.map(([label, bytes]) => [label, bytes, label.includes("PNG") ? "image/png" : "image/jpeg", label.includes("PNG") ? "png" : "jpg"] as const),
      ["a PDF", PDF, "application/pdf", "pdf"] as const,
    ]) {
      const r = await upload(bytes);
      assert.equal(r.status, 201, `${label}: ${JSON.stringify(r.body)}`);
      const row = (
        await c.query(
          `SELECT m.kind, m.title, m.rights_status, m.attribution, m.licence, m.rights_note, f.id AS file, f.bucket, f.object_key, f.mime_type, f.kind AS file_kind, f.status, f.owner_user_id, f.size_bytes::int AS size, f.checksum_sha256 AS sha
             FROM learning_media m JOIN files f ON f.id = m.file_id WHERE m.id = $1`,
          [r.body.mediaId],
        )
      ).rows[0];
      assert.deepEqual(
        { ...row, file: null, object_key: null },
        {
          kind: "file", title: `Invented picture ${x.t}`, rights_status: "pending", attribution: "Invented artist", licence: "Invented licence", rights_note: null,
          file: null, bucket: "documents", object_key: null, mime_type: type, file_kind: "attachment", status: "stored", owner_user_id: x.admin, size: bytes.length, sha: createHash("sha256").update(bytes).digest("hex"),
        },
        label,
      );
      assert.match(row.object_key, new RegExp(`^workbook/[0-9a-f-]{36}\\.${ext}$`));
      assert.deepEqual(storage.get("documents", row.object_key)?.body, bytes, label);
      assert.deepEqual(await auditOf(c, r.body.mediaId!, "workbook.media_added"), [
        { entity_type: "learning_media", user_id: x.admin, metadata: { kind: "file", fileId: row.file, type, bytes: bytes.length } },
      ]);
      n++;
    }
    assert.equal(await records(), n);

    // Approved, it can be put in an activity as a picture: the version publishes.
    const { approveMedia } = await mediaLib();
    const id = (await c.query(`SELECT id FROM learning_media WHERE title = $1 ORDER BY created_at LIMIT 1`, [`Invented picture ${x.t}`])).rows[0].id as string;
    assert.ok((await approveMedia(drizzle(c) as never, { id: x.admin, role: "programme_admin" }, { mediaId: id, licence: "Invented licence", attribution: "Invented artist" })).ok);
  }));

test("who opens a picture or PDF of an activity: her version of it, administrators, a trainer behind the switch; every refusal is the same 404", { skip }, () =>
  inWorld("wbf-open", async ({ x, c, storage, person }) => {
    const setting = process.env.WORKBOOK_TRAINER_ACCESS;
    delete process.env.WORKBOOK_TRAINER_ACCESS;
    try {
      const media = async (bytes: Buffer, values: Record<string, unknown> = {}, type = "image/png") => {
        const key = `workbook/${randomUUID()}.png`;
        storage.put("documents", key, bytes, type);
        const file = await x.f.row("files", { bucket: "documents", object_key: key, mime_type: type, kind: "attachment", status: "stored", owner_user_id: x.admin });
        return x.media({ kind: "file", file_id: file, ...values });
      };
      const picture = png(chunk("tEXt", Buffer.from("Invented")));
      const shown = await media(picture);
      const pending = await media(png(), { rights_status: "pending" });
      const gone = await media(png());
      const unused = await media(png());
      const later = await media(png());
      const notYet = await media(png());
      const stoppedOne = await media(png());
      const text = await x.media({ kind: "text" });
      const her = await person("her");
      const elsewhere = await x.newCohort("other");
      const w = await released(x, withUpload([shown, pending, gone]), { media: [shown, pending, gone] });
      const closed = await released(x, withUpload([notYet]), { media: [notYet], opensAt: daysFromNow(2) });
      const stopped = await released(x, withUpload([stoppedOne]), { media: [stoppedOne] });
      await x.stop(stopped);
      await x.start(her, w);
      // Her version stays; the release now gives a newer one with another picture.
      const newer = await x.version(w.activity, { definition: withUpload([later, pending, gone]), media: [later, pending, gone] });
      await c.query(`UPDATE workbook_releases SET version_id = $2 WHERE id = $1`, [w.release, newer]);
      await c.query(`UPDATE learning_media SET rights_status = 'withdrawn', withdrawn_at = now(), withdrawn_reason = 'Invented' WHERE id = $1`, [gone]);

      const other = await person("other", { cohortId: elsewhere });
      const fresh = await person("fresh");
      const left = await person("left");
      await x.start(left, w);
      await x.setStatus(left, "withdrawn");
      const finished = await person("finished");
      await x.start(finished, w);
      await x.setStatus(finished, "completed");
      const staff = async (name: string, role: string) => ({ id: await x.f.user(role, name), role });
      const trainer = await staff("trainer", "member");
      await x.f.row("programme_staff", { user_id: trainer.id, programme_id: ASCEND, cohort_id: x.cohort, staff_role: "trainer" });
      const otherTrainer = await staff("trainer2", "member");
      await x.f.row("programme_staff", { user_id: otherTrainer.id, programme_id: ASCEND, cohort_id: elsewhere, staff_role: "trainer" });
      const admin = { id: x.admin, role: "programme_admin" };
      const superAdmin = await staff("boss", "super_admin");
      const her_ = { id: her.user, role: "member" };
      const login = (p: Person) => ({ id: p.user, role: "member" });

      const get = async (who: { id: string; role: string } | null, id: string) => {
        signIn(who as never);
        const res = await openMedia(id);
        if (res.status !== 200) return [res.status, await res.json()];
        await res.arrayBuffer();
        return [200];
      };
      const NOT = [404, { error: "not_found" }];
      const rows: [string, { id: string; role: string } | null, string, unknown[]][] = [
        ["signed out", null, shown, [401, { error: "unauthenticated" }]],
        ["her", her_, shown, [200]],
        ["finished, reading it", login(finished), shown, [200]],
        ["a stopped activity, read", her_, stoppedOne, [200]],
        ["another cohort", login(other), shown, NOT],
        ["withdrawn from the programme", login(left), shown, NOT],
        ["a teacher", await staff("teacher", "teacher"), shown, NOT],
        ["a mentor", await staff("mentor", "mentor"), shown, NOT],
        ["an observer", await staff("observer", "observer"), shown, NOT],
        ["a member with no record", await staff("member", "member"), shown, NOT],
        ["a trainer, switch off", trainer, later, NOT],
        ["an administrator", admin, shown, [200]],
        ["a super administrator", superAdmin, shown, [200]],
        ["pending, her", her_, pending, NOT],
        ["pending, administrator", admin, pending, [200]],
        ["withdrawn item, her", her_, gone, NOT],
        ["withdrawn item, administrator", admin, gone, NOT],
        ["in no version, her", her_, unused, NOT],
        ["in no version, administrator", admin, unused, [200]],
        ["a newer version than hers", her_, later, NOT],
        ["the newer version, someone who has not started", login(fresh), later, [200]],
        ["not open yet", her_, notYet, NOT],
        ["not a file record", admin, text, NOT],
        ["no such item", admin, randomUUID(), NOT],
        ["not an id", admin, "x'; --", NOT],
      ];
      for (const [label, who, id, expected] of rows) assert.deepEqual(await get(who, id), expected, label);
      process.env.WORKBOOK_TRAINER_ACCESS = "on";
      // A trainer reads what her cohort is given now, which is the newer version.
      for (const [label, who, id, expected] of [
        ["a trainer, switch on", trainer, later, [200]],
        ["a trainer, an older version than the cohort's", trainer, shown, NOT],
        ["a trainer of another cohort", otherTrainer, later, NOT],
        ["a trainer, pending", trainer, pending, NOT],
        ["a trainer, withdrawn", trainer, gone, NOT],
      ] as [string, { id: string; role: string }, string, unknown[]][])
        assert.deepEqual(await get(who, id), expected, label);
      delete process.env.WORKBOOK_TRAINER_ACCESS;

      // The headers of the document route, and each opening on record.
      signIn(her_ as never);
      const res = await openMedia(shown);
      assert.equal(res.status, 200);
      assert.deepEqual(Buffer.from(await res.arrayBuffer()), picture);
      assert.deepEqual(
        ["content-type", "content-length", "content-disposition", "cache-control", "x-content-type-options"].map((k) => res.headers.get(k)),
        ["image/png", String(picture.length), 'inline; filename="item.png"', "private, no-store", "nosniff"],
      );
      const seen = await auditOf(c, shown, "document.viewed");
      assert.deepEqual(
        seen.filter((a) => a.user_id === her.user).map((a) => [a.entity_type, Object.keys(a.metadata)]),
        [["learning_media", ["fileId"]], ["learning_media", ["fileId"]]],
      );
      // Nothing moves when the opening cannot be recorded.
      await withRowFault(c, "audit_log", "INSERT", `NEW.entity_id = '${shown}'`, async () => {
        assert.equal((await openMedia(shown)).status, 503);
      });
    } finally {
      if (setting === undefined) delete process.env.WORKBOOK_TRAINER_ACCESS;
      else process.env.WORKBOOK_TRAINER_ACCESS = setting;
    }
  }));

// ── her own files ───────────────────────────────────────────────────────────

test("she adds photos and PDFs to her draft and removes them: the first one starts the draft, a repeat adds nothing, ten at most", { skip }, () =>
  inWorld("wbf-add", async ({ x, db, c, storage, person }) => {
    const her = await person("her");
    const w = await released(x);
    await x.start(her, w);

    const photo = exifJpeg(tiff(null));
    const first = await added(her, w, photo, "invented chart.jpg");
    let [a] = await attempts(c, her, w);
    assert.deepEqual([a!.status, a!.answers, a!.version, a!.files], ["draft", {}, w.version, [first]]);
    const row = (await c.query(`SELECT bucket, object_key, mime_type, kind, status, owner_user_id, original_filename FROM files WHERE id = $1`, [first])).rows[0];
    assert.deepEqual({ ...row, object_key: null }, { bucket: "documents", object_key: null, mime_type: "image/jpeg", kind: "attachment", status: "stored", owner_user_id: her.user, original_filename: "invented chart.jpg" });
    assert.match(row.object_key, /^assignment\/workbook\/[0-9a-f-]{36}\.jpg$/);
    assert.deepEqual(storage.get("documents", row.object_key)?.body, photo);
    assert.deepEqual(await auditOf(c, a!.id, "assignment.file_added"), [{ entity_type: "assignment_submission", user_id: her.user, metadata: { fileId: first, type: "image/jpeg", bytes: photo.length } }]);
    assert.deepEqual(await (await filesLib()).attemptFiles(db, a!.id), [{ id: first, name: "invented chart.jpg", type: "image/jpeg", size: photo.length }]);
    const mine = await openDoc(first);
    assert.equal(mine.status, 200);
    await mine.arrayBuffer();

    // The same file again, as after a lost reply: the one that is there, and nothing more.
    const kept = stored(storage);
    assert.equal(await added(her, w, photo), first);
    [a] = await attempts(c, her, w);
    assert.deepEqual([a!.files, stored(storage)], [[first], kept]);

    const revision = a!.revision;
    assert.deepEqual(await remove(db, her, w, first), { ok: true });
    [a] = await attempts(c, her, w);
    assert.deepEqual([a!.files, a!.revision], [[], revision + 1]);
    assert.ok((await c.query(`SELECT deleted_at FROM files WHERE id = $1`, [first])).rows[0].deleted_at);
    assert.equal(storage.get("documents", row.object_key), undefined);
    assert.equal((await openDoc(first)).status, 404);
    assert.deepEqual(await auditOf(c, a!.id, "assignment.file_removed"), [{ entity_type: "assignment_submission", user_id: her.user, metadata: { fileId: first } }]);
    // A removal sent twice answers as the first did and writes nothing.
    assert.deepEqual(await remove(db, her, w, first), { ok: true });
    assert.deepEqual([(await attempts(c, her, w))[0]!.revision, (await auditOf(c, a!.id, "assignment.file_removed")).length], [revision + 1, 1]);

    for (let i = 0; i < 10; i++) await added(her, w, pdf(i), `invented ${i}.pdf`);
    const full = stored(storage);
    assert.deepEqual(await add(her, w, pdf("eleventh")), { status: 409, body: { error: "too_many" } });
    assert.deepEqual([(await attempts(c, her, w))[0]!.files.length, stored(storage)], [10, full]);
  }));

test("adding and removing are refused for another person, another enrolment, a withdrawn or closed or sent activity, a stale page and one that asks for no file; nothing is stored", { skip }, () =>
  inWorld("wbf-refused", async ({ x, db, c, storage, person }) => {
    const her = await person("her");
    const w = await released(x);
    await x.start(her, w);
    const hers = await added(her, w, pdf("hers"));
    const [draft] = await attempts(c, her, w);
    const before = stored(storage);
    const held = async () => [(await attempts(c, her, w)).map((a) => [a.files, a.revision]), stored(storage)];
    const was = await held();

    signIn(null);
    assert.equal((await post(fieldsFor(her, w), pdf(1))).status, 401);
    // Somebody else, naming her enrolment or her own.
    const other = await person("other", { cohortId: await x.newCohort("other") });
    const peer = await person("peer");
    for (const [label, who, more] of [
      ["another cohort, her enrolment", other, { enrolmentId: her.enrolment }],
      ["another cohort, her own", other, {}],
      ["her cohort, her enrolment", peer, { enrolmentId: her.enrolment }],
    ] as [string, Person, Record<string, string>][]) {
      assert.deepEqual(await add(who, w, pdf(label), more), { status: 404, body: { error: "not_found" } }, label);
      assert.equal(said(await remove(db, who, w, hers, more.enrolmentId ? { enrolmentId: more.enrolmentId } : {})), "not_found", label);
    }
    // Her cohort, on her own draft: her file is not on it.
    await x.start(peer, w);
    await added(peer, w, pdf("peers"));
    assert.equal(said(await remove(db, peer, w, hers)), "not_found", "another's file on one's own draft");
    assert.deepEqual(await add(her, w, pdf("stale"), { versionId: randomUUID() }), { status: 409, body: { error: "version_unknown" } });
    assert.deepEqual(await add(her, w, LOCATED[0]![1]), { status: 422, body: { error: "location" } });
    assert.deepEqual(await add(her, w, Buffer.from("<p>Invented</p>")), { status: 422, body: { error: "unsupported" } });
    assert.deepEqual(await add(her, w, pdf(1), { activityId: "x'; --" }), { status: 404, body: { error: "not_found" } });
    const plain = await released(x, definition());
    await x.start(her, plain);
    assert.deepEqual(await add(her, plain, pdf(1)), { status: 403, body: { error: "forbidden" } });
    assert.deepEqual([(await held())[0], stored(storage).length], [was[0], before.length + 1], "only the peer's own file was stored");
    const settled = await held();

    // Withdrawn and completed are not open, and neither is a stopped release.
    for (const status of ["completed", "withdrawn"] as const) {
      await x.setStatus(her, status);
      assert.deepEqual(await add(her, w, pdf(status)), { status: 409, body: { error: "enrolment_closed" } }, status);
      assert.equal(said(await remove(db, her, w, hers)), "enrolment_closed", status);
      await x.setStatus(her, "active");
    }
    assert.deepEqual(await held(), settled);
    const ended = await released(x);
    await x.start(her, ended);
    const frozen = await added(her, ended, pdf("before the stop"));
    await x.stop(ended);
    const keys = stored(storage);
    assert.deepEqual(await add(her, ended, pdf("stopped")), { status: 409, body: { error: "closed" } });
    assert.equal(said(await remove(db, her, ended, frozen)), "closed");
    assert.deepEqual([(await attempts(c, her, ended))[0]!.files, stored(storage)], [[frozen], keys]);

    // Sent: her files are frozen.
    await x.saveDraft(draft!.id, FILLED);
    assert.ok((await send(db, c, her, w)).ok);
    assert.deepEqual(await add(her, w, pdf("late")), { status: 409, body: { error: "already_submitted" } });
    assert.equal(said(await remove(db, her, w, hers)), "already_submitted");
    const [sent] = await attempts(c, her, w);
    assert.deepEqual([sent!.status, sent!.files, stored(storage)], ["submitted", [hers], keys]);
  }));

test("two tabs adding the first file make one draft with both", { skip }, () =>
  inWorld("wbf-tabs", async ({ x, c, person }) => {
    const her = await person("her");
    const w = await released(x);
    await x.start(her, w);
    const { addUpload } = await filesLib();
    const tab = (n: number) => (db: Db) => addUpload(db, her.user, { activityId: w.activity, enrolmentId: her.enrolment, versionId: w.version, bytes: pdf(n), filename: `invented ${n}.pdf` });
    // The key her next attempt is made under (_post/022).
    const [one, two] = await queued(c, (b) => b.query(`SELECT pg_advisory_xact_lock(hashtext($1::text || $2::text))`, [w.assignment, her.enrolment]), tab(1), tab(2));
    assert.ok(one.ok && two.ok, JSON.stringify([one, two]));
    const all = await attempts(c, her, w);
    assert.equal(all.length, 1);
    assert.deepEqual([...all[0]!.files].sort(), [one.fileId, two.fileId].sort());
  }));

test("a file added while she sends: sent without it and refused, or added and the sending told the draft changed", { skip }, () =>
  inWorld("wbf-race", async ({ x, c, storage, person }) => {
    const her = await person("her");
    const { addUpload } = await filesLib();
    const { submitWorkbookAttempt } = await submitLib();
    const race = async () => {
      const w = await released(x);
      const draft = await filledDraft(x, her, w);
      const [a] = await attempts(c, her, w);
      return {
        w,
        hold: (b: Client) => b.query(`SELECT 1 FROM assignment_submissions WHERE id = $1 FOR UPDATE`, [draft]),
        add: (db: Db) => addUpload(db, her.user, { activityId: w.activity, enrolmentId: her.enrolment, versionId: w.version, bytes: pdf(w.activity), filename: "invented.pdf" }),
        send: (db: Db) => submitWorkbookAttempt(db as never, { id: her.user, role: "member" }, { activityId: w.activity, submitKey: randomUUID(), versionId: w.version, attempt: 1, baseRevision: a!.revision }),
        revision: a!.revision,
      };
    };

    const first = await race();
    const kept = stored(storage);
    const [sent, late] = await queued(c, first.hold, first.send, first.add);
    assert.equal(sent.ok, true, JSON.stringify(sent));
    assert.deepEqual(late, { ok: false, error: "already_submitted" });
    const [a] = await attempts(c, her, first.w);
    assert.deepEqual([a!.status, a!.files, stored(storage)], ["submitted", [], kept]);

    const second = await race();
    const [file, stale] = await queued(c, second.hold, second.add, second.send);
    assert.ok(file.ok, JSON.stringify(file));
    assert.deepEqual(stale, { ok: false, error: "revision_conflict", attempt: 1, revision: second.revision + 1 });
    const [b] = await attempts(c, her, second.w);
    assert.deepEqual([b!.status, b!.files], ["draft", [file.fileId]]);
  }));

test("a stop or a withdrawal that commits while a file is on its way refuses it, and nothing of it stays", { skip }, () =>
  inWorld("wbf-late", async ({ x, c, storage, person }) => {
    const { addUpload } = await filesLib();
    for (const [name, error] of [["stop", "closed"], ["withdrawal", "enrolment_closed"]] as const) {
      const her = await person(name);
      const w = await released(x);
      await x.start(her, w);
      const kept = stored(storage);
      const [blocker, a] = [await connect(), await connect()];
      try {
        await blocker.query("BEGIN");
        if (name === "stop") await x.stop(w, blocker);
        else await x.setStatus(her, "withdrawn", blocker);
        const adding = addUpload(drizzle(a) as unknown as Db, her.user, { activityId: w.activity, enrolmentId: her.enrolment, versionId: w.version, bytes: pdf(name), filename: "invented.pdf" });
        adding.catch(() => undefined);
        await waiting(c, a);
        await blocker.query("COMMIT");
        assert.deepEqual(await adding, { ok: false, error }, name);
      } finally {
        await Promise.all([blocker.end(), a.end()]);
      }
      assert.deepEqual([await attempts(c, her, w), stored(storage)], [[], kept], name);
    }
  }));

test("a send that names the files on her screen hands in those and no others", { skip }, () =>
  inWorld("wbf-shown", async ({ x, db, c, person }) => {
    const her = await person("her");
    const w = await released(x);
    await filledDraft(x, her, w);
    const [first, second] = [await added(her, w, pdf("one")), await added(her, w, pdf("two"))];
    const { submitWorkbookAttempt } = await submitLib();
    // The attempt and revision are current, as after a save just before Send: only the list on the screen is old.
    const sendShowing = async (shownFiles: string[]) => {
      const [a] = await attempts(c, her, w);
      const r = await submitWorkbookAttempt(db, { id: her.user, role: "member" }, { activityId: w.activity, submitKey: randomUUID(), versionId: w.version, attempt: 1, baseRevision: a!.revision, shown: FILLED, shownFiles });
      return r.ok ? "sent" : r.error;
    };
    assert.equal(await sendShowing([first]), "revision_conflict", "one was added elsewhere");
    assert.equal(await sendShowing([first, second, randomUUID()]), "revision_conflict", "one was removed elsewhere");
    assert.equal((await attempts(c, her, w))[0]!.status, "draft");
    assert.equal(await sendShowing([second, first]), "sent");
  }));

test("staff open a file of a workbook attempt only once it is sent and while her consent stands; she always does", { skip }, () =>
  inWorld("wbf-consent", async ({ x, db, c, person }) => {
    const her = await person("her");
    const w = await released(x, withUpload(), { policy: "approve" });
    await x.start(her, w);
    const file = await added(her, w, pdf("mine"));
    const [draft] = await attempts(c, her, w);
    await x.saveDraft(draft!.id, FILLED);
    const reviewer = { id: await x.f.user("member", "trainer"), role: "member" };
    await x.f.row("programme_staff", { user_id: reviewer.id, programme_id: ASCEND, cohort_id: x.cohort, staff_role: "trainer", reviews_submissions: true });
    const admin = { id: x.admin, role: "programme_admin" };
    const statuses = async () => {
      const out: number[] = [];
      for (const who of [{ id: her.user, role: "member" }, admin, reviewer]) {
        signIn(who as never);
        const res = await openDoc(file);
        if (res.status === 200) await res.arrayBuffer();
        out.push(res.status);
      }
      return out;
    };
    // What the reviewer's page is given to list.
    const { submissionForReview } = await import("../../apps/web/src/lib/programmes/submission.ts");
    const listed = async () => (await submissionForReview(db as never, draft!.id))?.evidence.map((e) => e.id) ?? null;
    assert.deepEqual([await statuses(), await listed()], [[200, 404, 404], null], "a draft is hers alone");
    assert.ok((await send(db, c, her, w)).ok);
    assert.deepEqual([await statuses(), await listed()], [[200, 200, 200], [file]]);
    await c.query(`UPDATE consent_documents SET status = 'withdrawn', withdrawn_at = now(), updated_at = now() WHERE participant_id = $1`, [her.participant]);
    assert.deepEqual([await statuses(), await listed()], [[200, 404, 404], []]);
    // Two openings by staff were recorded, none of the refused ones.
    assert.equal((await auditOf(c, draft!.id, "document.viewed")).filter((a) => a.user_id !== her.user).length, 2);
  }));

test("a newer version with no upload box does not take her draft's files with it: she removes them first, or keeps her version", { skip }, () =>
  inWorld("wbf-move", async ({ x, db, c, person }) => {
    const her = await person("her");
    const w = await released(x);
    await x.start(her, w);
    const file = await added(her, w, pdf("mine"));
    const without = await x.version(w.activity, { definition: definition() });
    await c.query(`UPDATE workbook_releases SET version_id = $2 WHERE id = $1`, [w.release, without]);
    const { moveToNewVersion } = await releaseLib();
    const move = (apply: boolean) => moveToNewVersion(db as never, her.user, w.activity, { apply, toVersionId: without, enrolmentId: her.enrolment });
    assert.deepEqual(await move(false), { ok: false, error: "has_files" });
    assert.deepEqual(await move(true), { ok: false, error: "has_files" });
    let [a] = await attempts(c, her, w);
    assert.deepEqual([a!.version, a!.files], [w.version, [file]]);
    assert.deepEqual(await remove(db, her, w, file), { ok: true });
    assert.ok((await move(true)).ok);
    [a] = await attempts(c, her, w);
    assert.equal(a!.version, without);
    assert.deepEqual(await add(her, w, pdf("again"), { versionId: without }), { status: 403, body: { error: "forbidden" } });

    // A newer version that still asks keeps them where they are.
    const again = await released(x);
    await x.start(her, again);
    const stays = await added(her, again, pdf("stays"));
    const asks = await x.version(again.activity, { definition: withUpload() });
    await c.query(`UPDATE workbook_releases SET version_id = $2 WHERE id = $1`, [again.release, asks]);
    assert.ok((await moveToNewVersion(db as never, her.user, again.activity, { apply: true, toVersionId: asks, enrolmentId: her.enrolment })).ok);
    [a] = await attempts(c, her, again);
    assert.deepEqual([a!.version, a!.files], [asks, [stays]]);
  }));

test("an activity whose only input is an upload box cannot be released", { skip }, () =>
  inWorld("wbf-only", async ({ x, db, c }) => {
    const def = definition();
    def.parts = [{ id: "do", title: { en: "Do" }, blocks: [PHOTO_BLOCK as never] }];
    const activity = await x.activity("submit");
    const version = await x.version(activity, { definition: def });
    const { releaseActivity } = await releaseLib();
    for (const donePolicy of ["submit", "approve"]) {
      const r = await releaseActivity(db as never, { id: x.admin, role: "programme_admin" }, { activityId: activity, versionId: version, cohortId: x.cohort, required: true, donePolicy });
      assert.equal(said(r), "no_questions", donePolicy);
    }
    assert.equal((await c.query(`SELECT count(*)::int AS n FROM workbook_releases WHERE activity_id = $1`, [activity])).rows[0].n, 0);
  }));

test("a draft with only files is told that nothing is answered, and keeps them", { skip }, () =>
  inWorld("wbf-empty", async ({ x, db, c, person }) => {
    const her = await person("her");
    const def = withUpload();
    for (const b of def.parts.flatMap((p) => p.blocks) as { required?: boolean }[]) if ("required" in b) b.required = false;
    const w = await released(x, def);
    await x.start(her, w);
    const file = await added(her, w, pdf("mine"));
    assert.deepEqual(await send(db, c, her, w), { ok: false, error: "invalid_answers", problems: [{ block: "", code: "empty" }] });
    const [a] = await attempts(c, her, w);
    assert.deepEqual([a!.status, a!.files], ["draft", [file]]);
  }));

test("her activity page lists her files while she works, in what she sent and after withdrawal; work sent back starts without them", { skip }, () =>
  inWorld("wbf-page", async ({ x, db, c, person }) => {
    const her = await person("her");
    const w = await released(x, withUpload(), { policy: "approve" });
    await x.start(her, w);
    const file = await added(her, w, pdf("mine"), "invented handin.pdf");
    const codes = (
      await c.query(`SELECT m.code AS module, a.code AS activity FROM workbook_activities a JOIN workbook_modules m ON m.id = a.module_id WHERE a.id = $1`, [w.activity])
    ).rows[0] as { module: string; activity: string };
    const page = async (query: Record<string, string> = {}) => {
      as(her);
      const { default: Page } = await import("../../apps/web/src/app/(authenticated)/programmes/learn/[module]/[activity]/page.tsx");
      return render(withAppRouter(await Page({ params: Promise.resolve(codes), searchParams: Promise.resolve(query) })));
    };
    const link = `href="/api/documents/${file}"`;
    // The upload box is on the second part.
    await c.query(`UPDATE workbook_progress SET resume = '{"part":"think"}'::jsonb, revision = revision + 1 WHERE enrolment_id = $1 AND activity_id = $2`, [her.enrolment, w.activity]);
    const working = await page();
    assert.ok(working.includes(link) && working.includes('type="file"'));
    assert.ok(!working.includes("Files of an earlier attempt"), "nothing to say on her first attempt");

    // Beside the offer of a version with no upload box, why her answers cannot move yet.
    const without = await x.version(w.activity, { definition: definition() });
    await c.query(`UPDATE workbook_releases SET version_id = $2 WHERE id = $1`, [w.release, without]);
    assert.match(await page({ move: "1" }), /The new version has no place for your files/);
    await c.query(`UPDATE workbook_releases SET version_id = $2 WHERE id = $1`, [w.release, w.version]);

    const [draft] = await attempts(c, her, w);
    await x.saveDraft(draft!.id, FILLED);
    assert.ok((await send(db, c, her, w)).ok);
    const sent = await page();
    assert.ok(sent.includes(link) && !sent.includes('type="file"'), "sent work shows them and takes no more");

    await x.setStatus(her, "withdrawn");
    const gone = await page();
    assert.ok(gone.includes(link) && gone.includes("invented handin.pdf"), "her own work after withdrawal");
    signIn({ id: her.user, role: "member" } as never);
    const opened = await openDoc(file);
    assert.deepEqual([opened.status, (await opened.arrayBuffer()).byteLength], [200, pdf("mine").length], "and the file itself opens");
    await x.setStatus(her, "active");

    await c.query(`UPDATE assignment_submissions SET status = 'changes_requested', decided_at = now() WHERE id = $1`, [draft!.id]);
    assert.ok(!(await page()).includes(link), "the next attempt starts without them");
    const { openActivity } = await import("../../apps/web/src/lib/workbook/draft.ts");
    assert.ok((await openActivity(db as never, her.user, w.activity, { versionId: w.version, enrolmentId: her.enrolment })).ok);
    assert.deepEqual((await attempts(c, her, w)).map((a) => a.files), [[file], []]);
    const second = await page();
    assert.ok(second.includes("Files of an earlier attempt stay with that attempt") && !second.includes(link), "and she is told so");
  }));

// ── in the browser ──────────────────────────────────────────────────────────

test("a photo is drawn again before it leaves the browser; a PDF goes as it is", async () => {
  const { withoutLocation } = await import("../../apps/web/src/components/workbook/upload.ts");
  const g = globalThis as Record<string, unknown>;
  const was = [g.createImageBitmap, g.document];
  const drawn: unknown[] = [];
  g.createImageBitmap = async (_: unknown, opts: unknown) => (drawn.push(opts), { width: 8000, height: 2000, close: () => undefined });
  g.document = {
    createElement: () => {
      const canvas = {
        width: 0,
        height: 0,
        getContext: () => ({ drawImage: (_: unknown, x: number, y: number, w: number, hh: number) => drawn.push([x, y, w, hh]) }),
        toBlob: (done: (b: Blob) => void, type: string) => done(new Blob([`drawn ${canvas.width}x${canvas.height}`], { type })),
      };
      return canvas;
    },
  };
  try {
    const photo = new File([exifJpeg(tiff(2))], "invented.jpg", { type: "image/jpeg" });
    const out = await withoutLocation(photo);
    assert.deepEqual([out.type, await out.text()], ["image/jpeg", "drawn 4096x1024"]);
    assert.deepEqual(drawn, [{ imageOrientation: "from-image" }, [0, 0, 4096, 1024]]);
    const paper = new File([PDF], "invented.pdf", { type: "application/pdf" });
    assert.equal(await withoutLocation(paper), paper);
    assert.equal(drawn.length, 2);
  } finally {
    [g.createImageBitmap, g.document] = was;
  }
});

test("the saver can read the server's answers again without sending any", async () => {
  const { Saver } = await import("../../apps/web/src/components/workbook/saver.ts");
  const saver = new Saver(
    { userId: "u", activityId: "a", enrolmentId: "e", versionId: "v", attempt: 0, revision: 0, answers: {}, parts: [], fields: [], notes: [] },
    { answers: async (input) => ({ ok: true, attempt: 1, revision: 4, answers: {}, parts: (input.parts ?? []) as string[], resume: {} }), note: async () => ({ ok: true, id: "n", revision: 1 }) },
    () => undefined,
  );
  await saver.sync();
  assert.deepEqual([saver.attempt, saver.revision], [1, 4]);
});

test("reading again waits for a save already out, whose answer is older than the file, and then reads", async () => {
  const { Saver } = await import("../../apps/web/src/components/workbook/saver.ts");
  let answer = () => {};
  let sent = 0;
  const saver = new Saver(
    { userId: "u", activityId: "a", enrolmentId: "e", versionId: "v", attempt: 1, revision: 1, answers: {}, parts: [], fields: ["q"], notes: [] },
    {
      // The first reply is from before the file (revision 2); the file made it 3.
      answers: (input) => {
        const reply = { ok: true as const, attempt: 1, revision: ++sent + 1, answers: { q: "typed" }, parts: (input.parts ?? []) as string[], resume: {} };
        return sent === 1 ? new Promise((done) => (answer = () => done(reply))) : Promise.resolve(reply);
      },
      note: async () => ({ ok: true, id: "n", revision: 1 }),
    },
    () => undefined,
  );
  saver.change("q", "typed");
  const out = saver.flush();
  await new Promise((r) => setImmediate(r));
  const read = saver.sync();
  answer();
  await Promise.all([out, read]);
  assert.deepEqual([sent, saver.revision], [2, 3]);
});

type El = { type: unknown; props: Record<string, any> };
const playerModule = () => import("../../apps/web/src/components/workbook/Player.tsx");
type PlayerProps = Parameters<Awaited<ReturnType<typeof playerModule>>["Player"]>[0];
const playerProps = (more: Partial<PlayerProps> = {}): PlayerProps => ({
  userId: "user-1",
  activityId: "activity-1",
  enrolmentId: "enrolment-1",
  versionId: "version-1",
  definition: withUpload() as never,
  locale: "en",
  editAnswers: true,
  editNotes: true,
  policy: "submit",
  consentMissing: false,
  initial: { answers: {}, parts: [], attempt: 0, revision: 0 },
  notes: [],
  media: {},
  backHref: "/programmes/learn",
  ...more,
});
const A_FILE = { id: "00000000-0000-4000-8000-000000000001", name: "invented chart.jpg", type: "image/jpeg", size: 10 };

test("the upload box lists her files and offers adding and removing only while she may; the check page lists them too", async () => {
  const { Player } = await playerModule();
  const html = async (p: PlayerProps) => (await render(withAppRouter(h(Player, p)))).replace(/<!-- -->/g, "");
  const at = (p: Partial<PlayerProps>) => playerProps({ initial: { answers: {}, parts: ["start"], part: "think", attempt: 1, revision: 1 }, ...p });
  const open = await html(at({ uploads: [A_FILE] }));
  assert.match(open, new RegExp(`<a[^>]*href="/api/documents/${A_FILE.id}"[^>]*>invented chart\\.jpg</a>`));
  assert.equal((open.match(/type="file"/g) ?? []).length, 2, "a file and a camera");
  assert.match(open, /accept="image\/jpeg,image\/png,application\/pdf"/);
  assert.match(open, /capture="environment"/);
  assert.match(open, /aria-label="Remove invented chart\.jpg"/);
  assert.doesNotMatch(open, /No files added\./);
  const none = await html(at({ uploads: [] }));
  assert.match(none, /No files added\./);

  const closed = await html(at({ uploads: [A_FILE], editAnswers: false, editNotes: false }));
  assert.match(closed, /invented chart\.jpg/);
  assert.doesNotMatch(closed, /type="file"|aria-label="Remove /);
  // The preview gives no files at all.
  assert.doesNotMatch(await html(at({ editAnswers: false, editNotes: false })), /type="file"/);

  const check = await html(at({ uploads: [A_FILE], initial: { answers: { pick: ["no"], why: "Invented" }, parts: ["start", "think"], part: "check", attempt: 1, revision: 1 } }));
  const said = decodeEntities(check.slice(check.indexOf("data-check")).replace(/<[^>]*>/g, " "));
  assert.match(said, /Invented photo of your work[\s\S]*invented chart\.jpg/);

  for (const locale of ["hi", "bo"] as const) {
    resetRequest();
    request.locale = locale;
    assert.match(await html(at({ uploads: [A_FILE], locale })), /invented chart\.jpg/, `${locale}: no message is missing`);
  }
});

test("in the player: a picked file is added to her draft, the page knows the new revision and sends it; a refusal is said in words", { skip }, () =>
  inWorld("wbf-player", async ({ x, db, c, person }) => {
    const her = await person("her");
    const w = await released(x);
    await x.start(her, w);
    const draft = await x.draft(her, w, FILLED, { revision: 1 });
    as(her);
    const { Player } = await playerModule();
    const { AppRouterContext } = webRequire("next/dist/shared/lib/app-router-context.shared-runtime") as { AppRouterContext: { _currentValue: unknown } };
    let refreshed = 0;
    AppRouterContext._currentValue = { push: () => undefined, refresh: () => void refreshed++, replace: () => undefined, back: () => undefined, forward: () => undefined, prefetch: () => undefined };
    const props = playerProps({
      userId: her.user,
      activityId: w.activity,
      enrolmentId: her.enrolment,
      versionId: w.version,
      uploads: [],
      initial: { answers: FILLED, parts: ["start"], part: "think", attempt: 1, revision: 1 },
    });
    const m = mount(Player, props, { intl: "en", effects: true });
    const all = () => (m.rerender(), hostElements(m.tree) as El[]);
    // Until the change is through: while it is under way the pickers and the buttons are disabled.
    const working = () => all().some((e) => (e.type === "button" || e.props.type === "file") && e.props.disabled);
    const settle = async () => {
      for (let i = 0; i < 1500 && (i < 10 || working()); i++) await new Promise((r) => setTimeout(r, 20));
      m.rerender();
    };
    const realFetch = globalThis.fetch;
    const { POST } = await import("../../apps/web/src/app/api/documents/route.ts");
    // The page's request, answered by the route itself; Storage keeps the real fetch.
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) =>
      url === "/api/documents" ? POST(new Request("http://app.test/api/documents", { ...init, headers: { host: "app.test" } })) : realFetch(url, init)) as typeof fetch;
    try {
      const pick = async (bytes: Buffer, name: string) => {
        const input = all().find((e) => e.type === "input" && e.props.type === "file" && !e.props.capture)!;
        input.props.onChange({ target: { files: [new File([bytes], name, { type: "application/pdf" })], value: "x" } });
        await settle();
      };
      await pick(Buffer.from("<p>Invented</p>"), "invented.pdf");
      assert.match(textOf(m.tree), /That file type is not accepted/);
      await pick(PDF, "invented.pdf");
      let [a] = await attempts(c, her, w);
      assert.equal(a!.files.length, 1, textOf(m.tree));
      assert.ok(refreshed >= 1, "the list comes from the server again");
      assert.doesNotMatch(textOf(m.tree), /That file type is not accepted/);

      // What she has just typed goes before the file does: a file that starts a new attempt starts the page again.
      const box = all().find((e) => e.type === "textarea");
      assert.ok(box, `no text box in: ${textOf(m.tree)}`);
      box.props.onChange({ target: { value: "typed a moment ago" } });
      m.rerender();
      await pick(Buffer.concat([PDF, Buffer.from("\n")]), "second.pdf");
      [a] = await attempts(c, her, w);
      assert.deepEqual([a!.files.length, (await c.query(`SELECT answers ->> 'why' AS why FROM assignment_submissions WHERE id = $1`, [draft])).rows[0].why], [2, "typed a moment ago"]);

      // The list the server would send, and its Remove button, which goes through her server action.
      props.uploads = [{ ...A_FILE, id: a!.files[1]!, name: "second.pdf" }];
      const remove = all().find((e) => e.type === "button" && e.props["aria-label"] === "Remove second.pdf");
      assert.ok(remove, textOf(m.tree));
      remove.props.onClick({ preventDefault: () => undefined });
      await settle();
      [a] = await attempts(c, her, w);
      assert.equal(a!.files.length, 1, textOf(m.tree));

      const press = async (name: string) => {
        const button = all().find((e) => e.type === "button" && textOf(e) === name);
        assert.ok(button, `no ${name} in: ${textOf(m.tree)}`);
        button.props.onClick({ preventDefault: () => undefined });
        await settle();
      };
      // The list as the server would send it after the removal.
      props.uploads = [{ ...A_FILE, id: a!.files[0]!, name: "invented.pdf" }];
      m.rerender();
      await press("Next");
      await press("Submit");
      [a] = await attempts(c, her, w);
      assert.equal(a!.status, "submitted", `${draft}: ${textOf(m.tree)}`);
    } finally {
      // The saver keeps timers while the player is mounted; after a failure they would outlive the run.
      m.unmount();
      await new Promise((r) => setTimeout(r, 200));
      globalThis.fetch = realFetch;
    }
  }));

test("on the media screen: a picked PDF goes up with its rights and its record opens; a refusal is said in words", { skip }, () =>
  inWorld("wbf-screen", async ({ x, c }) => {
    asAdmin(x);
    const { FileUpload } = await import("../../apps/web/src/app/(authenticated)/admin/programmes/workbook/media/file-upload.tsx");
    const { AppRouterContext } = webRequire("next/dist/shared/lib/app-router-context.shared-runtime") as { AppRouterContext: { _currentValue: unknown } };
    const went: string[] = [];
    AppRouterContext._currentValue = { push: (to: string) => void went.push(to), refresh: () => undefined, replace: () => undefined, back: () => undefined, forward: () => undefined, prefetch: () => undefined };
    const words = { heading: "h", file: "f", title: "t", attribution: "a", licence: "l", note: "n", add: "Add", adding: "Adding", errors: { unsupported: "Invented: wrong type", failed: "Invented: failed" } };
    const m = mount(FileUpload, { words }, { effects: true });
    const realFetch = globalThis.fetch;
    const RealFormData = globalThis.FormData;
    const { POST } = await import("../../apps/web/src/app/api/documents/route.ts");
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) =>
      url === "/api/documents" ? POST(new Request("http://app.test/api/documents", { ...init, headers: { host: "app.test" } })) : realFetch(url, init)) as typeof fetch;
    // There is no form element here: the fields it would hold are handed over as they are.
    globalThis.FormData = class extends RealFormData {
      constructor(form?: unknown) {
        super();
        for (const [name, value] of (form as { fields?: [string, string | Blob][] } | undefined)?.fields ?? []) this.set(name, value);
      }
    } as typeof FormData;
    try {
      const submit = async (bytes: Buffer, title: string) => {
        const form = (hostElements(m.tree) as El[]).find((e) => e.type === "form")!;
        const fields = [["file", new File([bytes], "invented.pdf", { type: "application/pdf" })], ["title", title], ["attribution", "Invented source"]];
        await form.props.onSubmit({ preventDefault: () => undefined, currentTarget: { fields, reset: () => undefined } });
        m.rerender();
      };
      await submit(Buffer.from("<p>Invented</p>"), "Invented refused");
      assert.match(textOf(m.tree), /Invented: wrong type/);
      await submit(PDF, "Invented handout");
      const row = (await c.query(`SELECT id, rights_status, attribution FROM learning_media WHERE title = 'Invented handout' ORDER BY created_at DESC LIMIT 1`)).rows[0];
      assert.deepEqual([row.rights_status, row.attribution, went], ["pending", "Invented source", [`/admin/programmes/workbook/media?id=${row.id}&notice=saved`]]);
      assert.doesNotMatch(textOf(m.tree), /Invented: wrong type/);
    } finally {
      globalThis.fetch = realFetch;
      globalThis.FormData = RealFormData;
    }
  }));
