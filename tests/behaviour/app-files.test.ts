// POST /api/app/v1/files (spec 174; plan F7, F8 row 9): a photo or a PDF from the
// phone, under an id the phone made, by the website's own rules
// (lib/workbook/files.ts, tried in workbook-files.test.ts). The real route and
// guard against Postgres, Auth and Storage in process. All bytes are invented.

import { appProvider, closeAppDb, resetRequest, webRequire, type AppProvider } from "./_app-api.ts";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer, request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { needsDatabase } from "./_harness.js";
import { definition, workbookWorld, type Person, type Workbook } from "./_workbook-world.js";
import { startFakeStorage, type FakeStorage } from "./_storage.js";
import { fileRemoved, fileResponse } from "../../packages/shared/src/api-contracts/app/files.ts";
import { appError } from "../../packages/shared/src/api-contracts/app/common.ts";

const skip = needsDatabase();

let p: AppProvider;
let x: Awaited<ReturnType<typeof workbookWorld>>;
let pg: AppProvider["pg"];
let storage: FakeStorage;
let proxy: Server;
let providerUrl: string;
const uploaders: string[] = [];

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
  x = await workbookWorld(pg, "appfiles");
  storage = await startFakeStorage();
  providerUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  proxy = await startProxy(providerUrl, storage.url);
  process.env.NEXT_PUBLIC_SUPABASE_URL = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
});
after(async () => {
  if (skip) return;
  process.env.NEXT_PUBLIC_SUPABASE_URL = providerUrl;
  for (const user of uploaders) x.f.defer(`DELETE FROM files WHERE owner_user_id = $1`, [user]);
  await x.finish();
  proxy.closeAllConnections();
  proxy.close();
  await storage.close();
  await p.close();
  await closeAppDb();
});

const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n", "latin1");
const pdf = (n: number | string) => Buffer.concat([PDF, Buffer.from(`% invented ${n}\n%%EOF\n`, "latin1")]);
/** A JPEG whose XMP names a latitude. */
const LOCATED = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x50]),
  Buffer.from('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta exif:GPSLatitude="12,34.5N"/>'.padEnd(78, " "), "latin1"),
  Buffer.from([0xff, 0xd9]),
]);

const withUpload = () => {
  const d = definition();
  d.parts[1]!.blocks.push({ id: "photo", type: "upload", label: { en: "Invented photo of your work" } } as never);
  return d;
};

async function released(def: unknown = withUpload(), opts: Parameters<typeof x.release>[3] = {}): Promise<Workbook> {
  const activity = await x.activity("submit");
  const version = await x.version(activity, { definition: def });
  return { activity, version, cohort: x.cohort, policy: "submit", ...(await x.release(activity, version, "submit", opts)) };
}

async function participant(name: string) {
  const me = await x.person(name);
  uploaders.push(me.user);
  await x.consent(me);
  return { ...me, token: (await p.signedIn(me.user)).accessToken };
}
type Her = Awaited<ReturnType<typeof participant>>;

const fields = (me: Person, w: Workbook, more: Record<string, string> = {}) => ({ id: randomUUID() as string, enrolmentId: me.enrolment, activityId: w.activity, versionId: w.version, ...more });

async function post(token: string | null, sent: Record<string, string>, bytes: Buffer | null) {
  await pg.query("DELETE FROM rate_limits WHERE key LIKE 'app-files:%'");
  const fd = new FormData();
  for (const [k, v] of Object.entries(sent)) fd.set(k, v);
  if (bytes) fd.set("file", new Blob([bytes]), "invented.bin");
  const headers = new Headers();
  if (token) headers.set("authorization", `Bearer ${token}`);
  resetRequest();
  const { POST } = await import("../../apps/web/src/app/api/app/v1/files/route.ts");
  const res = await POST(new Request("http://app.test/api/app/v1/files", { method: "POST", body: fd, headers }));
  const body = (res.ok ? fileResponse : appError).parse(await res.json()) as { error?: string; fileId?: string; attempt?: number; revision?: number };
  return { status: res.status, ...body };
}
const told = (r: { status: number; error?: string }) => (r.error ? `${r.status} ${r.error}` : String(r.status));

async function del(token: string | null, fileId: string, where: Record<string, string>) {
  await pg.query("DELETE FROM rate_limits WHERE key LIKE 'app-files:%'");
  const headers = new Headers();
  if (token) headers.set("authorization", `Bearer ${token}`);
  resetRequest();
  const { DELETE } = await import("../../apps/web/src/app/api/app/v1/files/[id]/route.ts");
  const url = `http://app.test/api/app/v1/files/${fileId}?${new URLSearchParams(where)}`;
  const res = await DELETE(new Request(url, { method: "DELETE", headers }), { params: Promise.resolve({ id: fileId }) });
  const body = (res.ok ? fileRemoved : appError).parse(await res.json()) as { error?: string; attempt?: number; revision?: number };
  return { status: res.status, ...body };
}
const at = (me: Person, w: Workbook) => ({ enrolmentId: me.enrolment, activityId: w.activity });

const attempts = async (me: Person, w: Workbook) =>
  (
    await pg.query(
      `SELECT s.attempt, s.status, s.revision, s.answers,
              (SELECT coalesce(array_agg(f.file_id::text ORDER BY f.created_at, f.id), '{}') FROM assignment_submission_files f WHERE f.submission_id = s.id) AS files
         FROM assignment_submissions s WHERE s.enrolment_id = $1 AND s.assignment_id = $2 ORDER BY s.attempt`,
      [me.enrolment, w.assignment],
    )
  ).rows as { attempt: number; status: string; revision: number; answers: Record<string, unknown>; files: string[] }[];
const rows = async (me: Person) => (await pg.query("SELECT id, deleted_at FROM files WHERE owner_user_id = $1", [me.user])).rows as { id: string; deleted_at: Date | null }[];
const objects = () => storage.keys("documents").length;

/** The application's own connection, as the routes have it. */
const appDb = () => (webRequire("@gml/db") as { db: never }).db;

async function filled(me: Person, w: Workbook) {
  await x.start(me, w);
  await x.draft(me, w, { pick: ["no"], why: "Invented reason" });
}
async function sendIt(me: Her, w: Workbook) {
  const { submitWorkbookAttempt } = await import("../../apps/web/src/lib/workbook/submit.ts");
  const [a] = (await attempts(me, w)).slice(-1);
  const r = await submitWorkbookAttempt(appDb(), { id: me.user, role: "member" }, { activityId: w.activity, submitKey: randomUUID(), versionId: w.version, attempt: a!.attempt, baseRevision: a!.revision });
  assert.equal(r.ok, true);
}
const sendBack = (me: Person, w: Workbook) =>
  pg.query("UPDATE assignment_submissions SET status = 'changes_requested', decided_at = now() WHERE enrolment_id = $1 AND assignment_id = $2 AND status = 'submitted'", [me.enrolment, w.assignment]);

test("F8 row 9: a file goes into her draft under the phone's id, and the same id again stores nothing", { skip }, async () => {
  const me = await participant("first");
  const w = await released();
  const sent = fields(me, w);
  const before = objects();

  const first = await post(me.token, sent, pdf("one"));
  assert.deepEqual(first, { status: 200, fileId: sent.id, attempt: 1, revision: (await attempts(me, w))[0]!.revision });
  assert.deepEqual((await attempts(me, w)).map((a) => [a.status, a.files]), [["draft", [sent.id]]]);

  assert.deepEqual(await post(me.token, sent, pdf("one")), first, "the answer was lost: the same again");
  assert.deepEqual(await post(me.token, { ...sent, id: sent.id.toUpperCase() }, pdf("one")), first);
  assert.deepEqual([(await rows(me)).length, objects() - before], [1, 1]);

  const second = await post(me.token, fields(me, w), pdf("one"));
  assert.equal(second.fileId, sent.id, "the same bytes under another id are the one file");
  assert.deepEqual([(await rows(me)).length, objects() - before], [1, 1]);
  const audited = await pg.query("SELECT count(*)::int AS n FROM audit_log WHERE user_id = $1 AND action = 'assignment.file_added'", [me.user]);
  assert.equal(audited.rows[0].n, 1);
});

test("the same id twice at once stores one file", { skip }, async () => {
  const me = await participant("twice");
  const w = await released();
  for (let round = 0; round < 3; round++) {
    const sent = fields(me, w);
    const before = [(await rows(me)).length, objects()];
    const [a, b] = await Promise.all([post(me.token, sent, pdf(round)), post(me.token, sent, pdf(round))]);
    assert.deepEqual([told(a!), told(b!), a!.fileId, b!.fileId], ["200", "200", sent.id, sent.id]);
    assert.deepEqual([(await rows(me)).length - before[0]!, objects() - before[1]!], [1, 1]);
  }
});

test("her id with other bytes is refused, another person's id is not found, and neither changes anything", { skip }, async () => {
  const [me, other] = [await participant("owner"), await participant("other")];
  const w = await released();
  const sent = fields(me, w);
  assert.equal(told(await post(me.token, sent, pdf("mine"))), "200");
  const before = [await attempts(me, w), objects()];

  assert.equal(told(await post(me.token, sent, pdf("different"))), "409 id_used");
  assert.equal(told(await post(other.token, fields(other, w, { id: sent.id }), pdf("mine"))), "404 not_found");
  assert.equal(told(await post(other.token, fields(other, w, { id: sent.id }), pdf("his"))), "404 not_found");
  assert.deepEqual([await attempts(me, w), objects()], before);
  assert.deepEqual([await attempts(other, w), await rows(other)], [[], []]);
});

test("a removed file does not come back with a late repeat; once sent, a repeat is still answered and a new file is refused", { skip }, async () => {
  const me = await participant("late");
  const w = await released();
  const { removeUpload } = await import("../../apps/web/src/lib/workbook/files.ts");
  await filled(me, w);

  const gone = fields(me, w);
  await post(me.token, gone, pdf("gone"));
  assert.deepEqual(await removeUpload(appDb(), me.user, { activityId: w.activity, enrolmentId: me.enrolment, fileId: gone.id }), { ok: true });
  assert.equal(told(await post(me.token, gone, pdf("gone"))), "200");
  assert.deepEqual((await attempts(me, w))[0]!.files, []);

  const kept = fields(me, w);
  await post(me.token, kept, pdf("kept"));
  await sendIt(me, w);
  const repeat = await post(me.token, kept, pdf("kept"));
  assert.deepEqual([told(repeat), repeat.fileId, repeat.attempt], ["200", kept.id, 1]);
  assert.equal(told(await post(me.token, fields(me, w), pdf("new"))), "409 already_submitted");
  assert.deepEqual((await attempts(me, w))[0]!.files, [kept.id]);
});

test("work sent back: the first file opens the next attempt with the earlier answers", { skip }, async () => {
  const me = await participant("revise");
  const w = await released();
  await filled(me, w);
  await sendIt(me, w);
  await sendBack(me, w);

  const sent = fields(me, w);
  const r = await post(me.token, sent, pdf("again"));
  assert.deepEqual([told(r), r.attempt], ["200", 2]);
  const [first, second] = await attempts(me, w);
  assert.deepEqual([second!.status, second!.answers, second!.files, second!.revision], ["draft", first!.answers, [sent.id], r.revision]);
});

test("the website's rules hold, and so does who may", { skip }, async () => {
  const me = await participant("rules");
  const stranger = await participant("stranger");
  const w = await released();
  const none = await released(definition());
  const stopped = await released(withUpload(), { stopped: true });
  const before = objects();

  const cases: [string, Promise<{ status: number; error?: string }>][] = [
    ["401 unauthenticated", post(null, fields(me, w), pdf(1))],
    ["404 not_found", post(stranger.token, fields(me, w), pdf(1))],
    ["403 forbidden", post(me.token, fields(me, none), pdf(1))],
    ["409 closed", post(me.token, fields(me, stopped), pdf(1))],
    ["409 version_unknown", post(me.token, fields(me, w, { versionId: none.version }), pdf(1))],
    ["422 location", post(me.token, fields(me, w), LOCATED)],
    ["422 unsupported", post(me.token, fields(me, w), Buffer.from("invented words, no picture and no PDF"))],
    ["413 too_large", post(me.token, fields(me, w), Buffer.concat([PDF, Buffer.alloc(9 * 1024 * 1024)]))],
    ["400 bad_request", post(me.token, fields(me, w), null)],
    ["400 bad_request", post(me.token, { ...fields(me, w), id: "not-an-id" }, pdf(1))],
    ["400 bad_request", post(me.token, { ...fields(me, w), userId: stranger.user }, pdf(1))],
  ];
  for (const [want, answer] of cases) assert.equal(told(await answer), want);
  assert.equal(objects(), before, "nothing refused is stored");

  for (let n = 1; n <= 10; n++) assert.equal(told(await post(me.token, fields(me, w), pdf(n))), "200");
  assert.equal(told(await post(me.token, fields(me, w), pdf(11))), "409 too_many");
  assert.equal(objects() - before, 10);

  const was = process.env.APP_API;
  delete process.env.APP_API;
  try {
    assert.equal(told(await post(me.token, fields(me, w), pdf(12))), "404 not_found");
  } finally {
    process.env.APP_API = was;
  }
});

test("a removal takes the file off her draft, and a repeat of it answers the same", { skip }, async () => {
  const me = await participant("remove");
  const w = await released();
  const [a, b] = [fields(me, w), fields(me, w)];
  await post(me.token, a, pdf("a"));
  await post(me.token, b, pdf("b"));
  const was = (await attempts(me, w))[0]!.revision;

  const r = await del(me.token, a.id, at(me, w));
  assert.deepEqual(r, { status: 200, attempt: 1, revision: was + 1 });
  assert.deepEqual((await attempts(me, w))[0]!.files, [b.id]);
  assert.deepEqual(await del(me.token, a.id, at(me, w)), r, "the answer was lost: the same again");
  assert.deepEqual(await del(me.token, a.id.toUpperCase(), at(me, w)), r);
  assert.equal((await rows(me)).filter((f) => f.deleted_at).length, 1);
});

test("a removal is hers alone, keeps the website's rules and takes nothing but the named file", { skip }, async () => {
  const [me, other] = [await participant("kept"), await participant("prying")];
  const w = await released();
  await filled(me, w);
  const sent = fields(me, w);
  await post(me.token, sent, pdf("kept"));

  const cases: [string, Promise<{ status: number; error?: string }>][] = [
    ["401 unauthenticated", del(null, sent.id, at(me, w))],
    ["404 not_found", del(other.token, sent.id, at(me, w))],
    ["404 not_found", del(other.token, sent.id, at(other, w))],
    ["404 not_found", del(me.token, randomUUID(), at(me, w))],
    ["400 bad_request", del(me.token, "not-an-id", at(me, w))],
    ["400 bad_request", del(me.token, sent.id, { activityId: w.activity })],
  ];
  for (const [want, answer] of cases) assert.equal(told(await answer), want);
  assert.deepEqual((await attempts(me, w))[0]!.files, [sent.id]);

  await sendIt(me, w);
  assert.equal(told(await del(me.token, sent.id, at(me, w))), "409 already_submitted");
  assert.deepEqual((await attempts(me, w))[0]!.files, [sent.id]);
});
