// Photos and PDFs from the phone (spec 174; plan F7, F8 row 9, F9), the rows of
// "What happens to unsent work" and the F14 scenario that no other test has, and a
// random run of two phones and the website with files: the app's own accounts,
// engine and store against the real routes, with Storage in process. A phone that
// does not sync is a phone without a network. All bytes and words are invented.
//
// The other rows of "What happens to unsent work": another account (app-phone-core
// "another account on the phone", app-sync "the phone changes hands"), enrolment
// and consent withdrawn (app-conflicts F8 rows 11 and 12; workbook-metrics for the
// reports), rights withdrawn (app-phone-core downloads, app-offline-copy). A lost
// phone has nothing to test. F14 2 to 7: app-conflicts (2, 3, 4), app-phone-core
// (5, 6, 7).

import { appProvider, closeAppDb, phone as api, resetRequest, webRequire, type AppProvider } from "./_app-api.ts";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer, request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { needsDatabase } from "./_harness.js";
import { clockNow, fakePhone } from "./_mobile.ts";
import { ASCEND, definition, workbookWorld, type Person, type Workbook } from "./_workbook-world.js";
import { startFakeStorage, type FakeStorage } from "./_storage.js";
import { createHash } from "node:crypto";
import { Accounts } from "../../apps/mobile/src/core/account.ts";
import type { Net } from "../../apps/mobile/src/core/api.ts";
import { attach, detach, discard, prepare, type Held } from "../../apps/mobile/src/core/uploads.ts";
import { changeFirst, may, notReceived, statusOf } from "../../apps/mobile/src/core/words.ts";
import { locked } from "../../apps/mobile/src/core/offline.ts";
import { sniffUpload } from "../../apps/web/src/lib/documents.ts";
import type { SyncRequest } from "../../packages/shared/src/api-contracts/app/sync.ts";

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
  x = await workbookWorld(pg, "appevidence");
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

// ── invented photos ───────────────────────────────────────────────────────

const u16 = (n: number) => [(n >> 8) & 0xff, n & 0xff];
const segment = (marker: number, body: Buffer | number[]) => Buffer.concat([Buffer.from([0xff, marker, ...u16(body.length + 2)]), Buffer.from(body)]);
/** EXIF that says the camera was turned (orientation 6) and where it was: IFD0 with a pointer to a GPS directory. */
const EXIF = Buffer.from([
  ...Buffer.from("Exif\0\0"),
  ...Buffer.from("MM"), 0, 42, 0, 0, 0, 8,
  0, 2,
  0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0,
  0x88, 0x25, 0, 4, 0, 0, 0, 1, 0, 0, 0, 38,
  0, 0, 0, 0,
  0, 1,
  0x00, 0x01, 0, 2, 0, 0, 0, 2, 0x4e, 0, 0, 0,
  0, 0, 0, 0,
]);
/** A JPEG with all that a camera adds. `n` makes the picture itself differ. */
const jpeg = (n: number | string = 1) =>
  Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    segment(0xe0, Buffer.from("JFIF\0\x01\x02\0\0\x01\0\x01\0\0", "latin1")),
    segment(0xe1, EXIF),
    segment(0xe1, Buffer.from('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta exif:GPSLatitude="12,34.5N"/>', "latin1")),
    segment(0xed, Buffer.from("Photoshop 3.0\0invented city", "latin1")),
    segment(0xfe, Buffer.from("invented comment", "latin1")),
    segment(0xdb, Buffer.alloc(65, 1)),
    segment(0xda, [1, 1, 0, 0, 63, 0]),
    Buffer.from(`invented picture ${n}`),
    Buffer.from([0xff, 0x00, 0x12, 0xff, 0xd0, 0x34, 0xff, 0xd9]),
    Buffer.from("trailing GPSLatitude of a second picture"),
  ]);
const chunk = (type: string, data: string) => {
  const size = Buffer.alloc(4);
  size.writeUInt32BE(data.length);
  return Buffer.concat([size, Buffer.from(type + data, "latin1"), Buffer.alloc(4)]);
};
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", "invented head"), chunk("tEXt", "note\0GPSLatitude 12"), chunk("IDAT", "invented pixels"), chunk("IEND", ""), Buffer.from("tail")]);
const pdf = (n: number | string) => Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n% invented ${n}\n%%EOF\n`, "latin1");
const photo = (n: number | string = 1) => ({ name: `invented ${n}.jpg`, bytes: new Uint8Array(jpeg(n)) });

// ── a phone and her work ──────────────────────────────────────────────────

/** What the network does with one request. */
type How = "well" | "lost" | "answer lost" | "not now" | "twice";

/** One phone of hers. `lose(path, skip)`: an answer on that road does not arrive. `fail(path)`: the server cannot now. */
function realPhone(userId: string) {
  const device = fakePhone();
  const kept = new Map<string, Uint8Array>();
  const held: Held = {
    write: (name, bytes) => void kept.set(name, bytes.slice()),
    read: async (name) => {
      const bytes = kept.get(name);
      if (!bytes) throw new Error("no such file");
      return bytes;
    },
    remove: (name) => void kept.delete(name),
    names: () => [...kept.keys()],
  };
  const lost: { path: string; skip: number }[] = [];
  const failing: { path: string; skip: number; status: number; error: string }[] = [];
  const asked: string[] = [];
  let online = true;
  let chaos: ((path: string) => How) | null = null;
  const net: Net = async (url, init) => {
    if (!online) throw new Error("no network");
    const at = new URL(url);
    const path = at.pathname.replace("/api/app/v1/", "");
    const token = init.headers.authorization?.slice("Bearer ".length) ?? null;
    const take = <T extends (typeof lost)[number]>(list: T[]) => {
      const i = list.findIndex((x) => path.startsWith(x.path));
      if (i < 0 || list[i]!.skip-- > 0) return null;
      return list.splice(i, 1)[0]!;
    };
    asked.push(`${init.method} ${path.split("/")[0]}`);
    await pg.query("DELETE FROM rate_limits WHERE key LIKE $1", [`app-%:${userId}`]);
    const fault = take(failing);
    if (fault) return { status: fault.status, text: async () => JSON.stringify({ error: fault.error }) };
    const how = chaos?.(path) ?? "well";
    if (how === "lost") throw new Error("no network");
    if (how === "not now") return { status: 503, text: async () => JSON.stringify({ error: "unavailable" }) };
    const deliver = async (): Promise<[number, string]> => {
    if (path === "files" || path.startsWith("files/")) {
      resetRequest();
      const request = new Request(url, { method: init.method, headers: init.headers, body: init.body });
      const res =
        path === "files"
          ? await (await import("../../apps/web/src/app/api/app/v1/files/route.ts")).POST(request)
          : await (await import("../../apps/web/src/app/api/app/v1/files/[id]/route.ts")).DELETE(request, { params: Promise.resolve({ id: path.slice("files/".length) }) });
      return [res.status, await res.text()];
    } else {
      const json = init.body === undefined ? undefined : JSON.parse(init.body as string);
      const r =
        path === "sync"
          ? await api.sync(token, json as SyncRequest)
          : path.startsWith("versions/")
            ? await api.version(token, path.slice("versions/".length), { query: at.search })
            : path === "session" && init.method === "POST"
              ? await api.post(json)
              : path === "session" || path === "devices"
                ? { status: 204, raw: "" }
                : null;
      if (!r) throw new Error(`the test has no road to ${init.method} ${path}`);
      return [r.status, r.raw];
    }
    };
    const [status, raw] = how === "twice" ? (await Promise.all([deliver(), deliver()]))[1] : await deliver();
    if (how === "answer lost" || take(lost)) throw new Error("the answer is lost");
    return { status, text: async () => raw };
  };
  const start = () => new Accounts({ base: "http://app.test", net, secrets: device.store, local: device.local, moment: clockNow, newId: randomUUID, held: () => held });
  let accounts = start();
  return {
    get accounts() {
      return accounts;
    },
    /** The app is closed and started again: only what is on the phone is left. */
    restart: () => void (accounts = start()),
    set chaos(next: ((path: string) => How) | null) {
      chaos = next;
    },
    held,
    kept,
    asked,
    get store() {
      return accounts.current()!.store;
    },
    sync: () => accounts.current()!.engine.sync(),
    lose: (path: string, skip = 0) => void lost.push({ path, skip }),
    fail: (path: string, status = 502, error = "storage") => void failing.push({ path, skip: 0, status, error }),
    network: (on: boolean) => void (online = on),
  };
}

const withUpload = () => {
  const d = definition();
  d.parts[1]!.blocks.push({ id: "photo", type: "upload", label: { en: "Invented photo of your work" } } as never);
  return d;
};

async function released(opts: Parameters<typeof x.release>[3] = {}): Promise<Workbook> {
  const activity = await x.activity("submit");
  const version = await x.version(activity, { definition: withUpload() });
  return { activity, version, cohort: x.cohort, policy: "submit", ...(await x.release(activity, version, "submit", opts)) };
}

/** A participant whose phone is up to date, with one activity that asks for a photo, started and answered. */
async function ready(label: string, { answered = true } = {}) {
  const me = await x.person(label);
  uploaders.push(me.user);
  await x.consent(me);
  const w = await released();
  const login = await p.account(me.user);
  const f = realPhone(me.user);
  assert.deepEqual(await f.accounts.signIn(login.email, login.password), { ok: true });
  assert.equal(await f.sync(), "done");
  const here = { enrolment: me.enrolment, activity: w.activity };
  f.store.position(here, { part: "start" });
  if (answered) {
    f.store.type(here, "pick", ["no"]);
    f.store.type(here, "why", "Invented reason");
  }
  assert.equal(await f.sync(), "done");
  const add = (picked = photo()) => {
    const r = attach(f.store, f.held, randomUUID, here, picked);
    assert.ok(r.ok, JSON.stringify(r));
    return r.fileId;
  };
  const submit = () => f.store.submit(here, f.store.screen(here), f.store.attached(here).map((a) => a.id));
  return { me, w, f, here, login, add, submit };
}

const attempts = async (me: Person, w: Workbook) =>
  (
    await pg.query(
      `SELECT s.attempt, s.status, s.answers,
              (SELECT coalesce(array_agg(f.file_id::text ORDER BY f.created_at, f.id), '{}') FROM assignment_submission_files f WHERE f.submission_id = s.id) AS files
         FROM assignment_submissions s WHERE s.enrolment_id = $1 AND s.assignment_id = $2 ORDER BY s.attempt`,
      [me.enrolment, w.assignment],
    )
  ).rows as { attempt: number; status: string; answers: Record<string, unknown>; files: string[] }[];
const sent = async (me: Person, w: Workbook) => (await attempts(me, w)).map((a) => [a.attempt, a.status, a.files]);
const fileRows = async (me: Person) => (await pg.query("SELECT id, deleted_at FROM files WHERE owner_user_id = $1", [me.user])).rows as { id: string; deleted_at: Date | null }[];
const sendBack = (me: Person, w: Workbook) =>
  pg.query("UPDATE assignment_submissions SET status = 'changes_requested', decided_at = now() WHERE enrolment_id = $1 AND assignment_id = $2 AND status = 'submitted'", [me.enrolment, w.assignment]);
/** Nothing of hers is waiting or refused, and no byte of a file is left. */
const clean = (f: ReturnType<typeof realPhone>) => assert.deepEqual([f.store.waiting(), f.store.kept(), f.kept.size], [[], [], 0]);

// ── the photo itself ──────────────────────────────────────────────────────

test("a photo is written again without its place or anything else its camera said, and keeps which way up it is", () => {
  assert.deepEqual(sniffUpload(jpeg()), { refused: "location" }, "the server would refuse it as it is");
  const made = prepare(new Uint8Array(jpeg()));
  assert.ok(made.ok);
  assert.equal(made.type, "image/jpeg");
  assert.deepEqual(sniffUpload(made.bytes), { type: "image/jpeg" });
  const text = Buffer.from(made.bytes).toString("latin1");
  for (const gone of ["GPS", "invented city", "invented comment", "ns.adobe.com", "trailing"]) assert.equal(text.includes(gone), false, gone);
  assert.ok(text.includes("JFIF") && text.includes("invented picture 1"));
  // The one EXIF entry left is the orientation, 6.
  const exif = Buffer.from(made.bytes).indexOf("Exif\0\0");
  assert.deepEqual([...made.bytes.slice(exif + 14, exif + 28)], [0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0]);
  assert.deepEqual(prepare(made.bytes), made, "written again it is the same file");

  const clean = prepare(new Uint8Array(png));
  assert.ok(clean.ok);
  assert.deepEqual(sniffUpload(clean.bytes), { type: "image/png" });
  assert.equal(Buffer.from(clean.bytes).includes("GPS"), false);
  assert.deepEqual(prepare(new Uint8Array(pdf(1))), { ok: true, bytes: new Uint8Array(pdf(1)), type: "application/pdf" });
});

test("what is no whole photo or PDF, or is over 9 MB, is not taken onto the phone", () => {
  const no = (bytes: Buffer) => prepare(new Uint8Array(bytes));
  assert.deepEqual(no(Buffer.from("RIFF0000WEBP invented")), { ok: false, error: "unsupported" });
  assert.deepEqual(no(Buffer.alloc(0)), { ok: false, error: "unsupported" });
  assert.deepEqual(no(jpeg().subarray(0, 60)), { ok: false, error: "truncated" });
  assert.deepEqual(no(Buffer.concat([jpeg().subarray(0, -48), Buffer.from("cut")])), { ok: false, error: "truncated" });
  assert.deepEqual(no(png.subarray(0, 40)), { ok: false, error: "truncated" });
  assert.deepEqual(no(Buffer.from("%PDF-1.4 cut off")), { ok: false, error: "truncated" });
  assert.deepEqual(no(Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(9 * 1024 * 1024), Buffer.from("%%EOF")])), { ok: false, error: "too_large" });
});

// ── the order of sending ──────────────────────────────────────────────────

test("answers accepted, then a photo, then submit, all without a network: one submission with the photo, nothing refused", { skip }, async () => {
  const t = await ready("accepted");
  t.f.network(false);
  const id = t.add();
  assert.deepEqual(t.f.store.attached(t.here).map((a) => [a.id, a.name, a.type, a.pending]), [[id, "invented 1.jpg", "image/jpeg", true]]);
  assert.ok(t.submit());
  assert.equal(await t.f.sync(), "offline");
  assert.equal(statusOf(t.f.store, t.here, { online: false, sending: false, blocked: false }), "ready");

  t.f.network(true);
  assert.equal(await t.f.sync(), "done");
  assert.deepEqual(await sent(t.me, t.w), [[1, "submitted", [id]]]);
  clean(t.f);
  assert.deepEqual(t.f.store.attached(t.here).map((a) => [a.id, a.pending]), [[id, false]]);
});

test("the same with the upload's answer lost: the file is there once and the submission still goes once", { skip }, async () => {
  const t = await ready("lost-upload");
  t.f.network(false);
  const id = t.add();
  t.submit();
  t.f.network(true);
  t.f.lose("files");
  assert.equal(await t.f.sync(), "offline");
  assert.deepEqual(await sent(t.me, t.w), [[1, "draft", [id]]], "not submitted before the phone knows the file is there");
  assert.equal(await t.f.sync(), "done");
  assert.deepEqual(await sent(t.me, t.w), [[1, "submitted", [id]]]);
  assert.equal((await fileRows(t.me)).length, 1);
  clean(t.f);
});

test("answers whose answer was lost before the photo was added: the submission rests on the draft with the photo", { skip }, async () => {
  const t = await ready("lost-answers", { answered: false });
  t.f.store.type(t.here, "pick", ["no"]);
  t.f.store.type(t.here, "why", "Invented reason");
  t.f.lose("sync");
  assert.equal(await t.f.sync(), "offline");
  const id = t.add();
  t.submit();
  assert.equal(await t.f.sync(), "done");
  assert.deepEqual(await sent(t.me, t.w), [[1, "submitted", [id]]]);
  clean(t.f);
});

test("a submission made when the photo has gone but no news has come back rests on the draft with it", { skip }, async () => {
  const t = await ready("no-news");
  const id = t.add();
  // The message before the file is answered; the one after it is lost.
  t.f.lose("sync", 1);
  assert.equal(await t.f.sync(), "offline");
  assert.deepEqual(t.f.store.attached(t.here).map((a) => [a.id, a.pending]), [[id, false]]);
  t.submit();
  assert.equal(await t.f.sync(), "done");
  assert.deepEqual(await sent(t.me, t.w), [[1, "submitted", [id]]]);
  clean(t.f);
});

test("answers, a photo, more typing and submit, all queued: one submission with the last words and the photo", { skip }, async () => {
  const t = await ready("mixed");
  t.f.network(false);
  t.f.store.type(t.here, "why", "Invented first words");
  const id = t.add();
  t.f.store.type(t.here, "why", "Invented last words");
  t.submit();
  t.f.network(true);
  assert.equal(await t.f.sync(), "done");
  const [a] = await attempts(t.me, t.w);
  assert.deepEqual([a!.status, a!.answers.why, a!.files], ["submitted", "Invented last words", [id]]);
  clean(t.f);
});

test("while a photo cannot be taken her writing still goes; the submission waits for the photo", { skip }, async () => {
  const t = await ready("storage-down");
  t.f.network(false);
  const id = t.add();
  t.f.store.type(t.here, "why", "Invented words after the photo");
  t.submit();
  t.f.network(true);
  t.f.fail("files");
  assert.equal(await t.f.sync(), "later");
  let [a] = await attempts(t.me, t.w);
  assert.deepEqual([a!.status, a!.answers.why, a!.files], ["draft", "Invented words after the photo", []]);
  assert.equal(await t.f.sync(), "done");
  [a] = await attempts(t.me, t.w);
  assert.deepEqual([a!.status, a!.files], ["submitted", [id]]);
  clean(t.f);
});

test("a file that lost a race for the draft is sent again, not refused", { skip }, async () => {
  const t = await ready("race");
  const id = t.add();
  t.submit();
  t.f.fail("files", 409, "revision_conflict");
  assert.equal(await t.f.sync(), "later");
  assert.deepEqual(t.f.store.kept(), []);
  assert.equal(await t.f.sync(), "done");
  assert.deepEqual(await sent(t.me, t.w), [[1, "submitted", [id]]]);
  clean(t.f);
});

test("work sent back: a photo alone is the change; the next attempt has the earlier answers and the photo", { skip }, async () => {
  const t = await ready("sent-back");
  t.submit();
  assert.equal(await t.f.sync(), "done");
  await sendBack(t.me, t.w);
  assert.equal(await t.f.sync(), "done");
  assert.equal(changeFirst(t.f.store, t.here), true);

  t.f.network(false);
  const id = t.add();
  assert.equal(changeFirst(t.f.store, t.here), false, "D-57: a file is a change");
  t.submit();
  t.f.network(true);
  assert.equal(await t.f.sync(), "done");
  const [first, second] = await attempts(t.me, t.w);
  assert.deepEqual([second!.status, second!.answers, second!.files], ["submitted", first!.answers, [id]]);
  clean(t.f);
});

// ── refused, removed, twice ───────────────────────────────────────────────

test("a refused file is kept and shown, and the submission does not go without it", { skip }, async () => {
  const t = await ready("refused");
  t.f.network(false);
  const id = t.add();
  t.submit();
  await x.stop(t.w);
  t.f.network(true);
  assert.equal(await t.f.sync(), "done");
  assert.deepEqual(t.f.store.kept().map((r) => `${r.change.kind} ${r.refused}`), ["file closed", "submit depends_failed"]);
  assert.deepEqual(notReceived(t.f.store, t.here, true).map((r) => r.change.kind), ["file", "submit"]);
  assert.equal(statusOf(t.f.store, t.here, { online: true, sending: false, blocked: false }), "action");
  assert.equal(t.f.kept.size, 1, "the photo is still on the phone");
  assert.deepEqual((await sent(t.me, t.w)).map((a) => a[1]), ["draft"]);
  assert.equal(t.f.store.unsent() > 0, true);

  discard(t.f.store, t.f.held, id);
  assert.deepEqual([t.f.store.kept().map((r) => r.change.kind), t.f.kept.size], [["submit"], 0]);
});

test("a file taken off before it was ever sent asks nothing of the server", { skip }, async () => {
  const t = await ready("unsent-removal");
  t.f.network(false);
  const id = t.add();
  detach(t.f.store, t.f.held, t.here, id);
  assert.deepEqual([t.f.store.attached(t.here), t.f.kept.size], [[], 0]);
  t.f.network(true);
  t.f.asked.length = 0;
  assert.equal(await t.f.sync(), "done");
  assert.deepEqual(t.f.asked.filter((a) => a.includes("files")), []);
  assert.deepEqual(await fileRows(t.me), []);
  clean(t.f);
});

test("a removal without a network takes the file off later, also one whose upload's answer was lost", { skip }, async () => {
  const t = await ready("removal");
  const first = t.add(photo(1));
  assert.equal(await t.f.sync(), "done");
  t.f.lose("files");
  const second = t.add(photo(2));
  assert.equal(await t.f.sync(), "offline");

  t.f.network(false);
  detach(t.f.store, t.f.held, t.here, first);
  detach(t.f.store, t.f.held, t.here, second);
  assert.deepEqual(t.f.store.attached(t.here), []);
  t.submit();
  t.f.network(true);
  assert.equal(await t.f.sync(), "done");
  assert.deepEqual(await sent(t.me, t.w), [[1, "submitted", []]]);
  assert.equal((await fileRows(t.me)).filter((r) => !r.deleted_at).length, 0);
  assert.deepEqual(t.f.store.attached(t.here), []);
  clean(t.f);
});

test("a removal whose answer was lost is sent again and is done", { skip }, async () => {
  const t = await ready("lost-removal");
  const id = t.add();
  assert.equal(await t.f.sync(), "done");
  detach(t.f.store, t.f.held, t.here, id);
  t.f.lose("files/");
  assert.equal(await t.f.sync(), "offline");
  assert.equal(await t.f.sync(), "done");
  assert.deepEqual(t.f.store.attached(t.here), []);
  clean(t.f);
});

test("the same photo added twice is one file, on the server and on the submission", { skip }, async () => {
  const t = await ready("same-twice");
  t.f.network(false);
  const first = t.add();
  t.add();
  t.submit();
  t.f.network(true);
  assert.equal(await t.f.sync(), "done");
  assert.deepEqual(await sent(t.me, t.w), [[1, "submitted", [first]]]);
  assert.deepEqual(t.f.store.attached(t.here).map((a) => a.id), [first]);
  clean(t.f);
});

test("the same photo again and the older one taken off, without a network: she keeps the one she sees", { skip }, async () => {
  for (const submits of [true, false]) {
    const t = await ready(`again-${submits}`);
    const first = t.add();
    assert.equal(await t.f.sync(), "done");
    t.f.network(false);
    t.add();
    detach(t.f.store, t.f.held, t.here, first);
    assert.equal(t.f.store.attached(t.here).length, 1);
    if (submits) t.submit();
    t.f.network(true);
    assert.equal(await t.f.sync(), "done");
    // The server knows both by their bytes, so the one that is left is the first one's row.
    assert.deepEqual(await sent(t.me, t.w), [[1, submits ? "submitted" : "draft", [first]]]);
    assert.deepEqual(t.f.store.attached(t.here).map((a) => [a.id, a.pending]), [[first, false]]);
    clean(t.f);
  }
  // Both taken off: none is left.
  const t = await ready("again-both");
  const first = t.add();
  assert.equal(await t.f.sync(), "done");
  t.f.lose("files");
  const second = t.add();
  assert.equal(await t.f.sync(), "offline");
  detach(t.f.store, t.f.held, t.here, first);
  detach(t.f.store, t.f.held, t.here, second);
  assert.equal(await t.f.sync(), "done");
  assert.deepEqual(await sent(t.me, t.w), [[1, "draft", []]]);
  clean(t.f);
});

test("a photo added after she asked to submit takes the submission back", { skip }, async () => {
  const t = await ready("late-photo");
  t.f.network(false);
  assert.ok(t.submit());
  const id = t.add();
  assert.equal(t.f.store.submitState(t.here), null);
  t.f.network(true);
  assert.equal(await t.f.sync(), "done");
  assert.deepEqual(await sent(t.me, t.w), [[1, "draft", [id]]]);
  clean(t.f);
});

test("a submission is never text she did not see: the website changed another answer meanwhile", { skip }, async () => {
  const { saveAnswers } = await import("../../apps/web/src/lib/workbook/draft.ts");
  for (const withPhoto of [false, true]) {
    const t = await ready(`unseen-${withPhoto}`);
    const why = "Invented words from the website";
    const saved = await saveAnswers(appDb(), t.me.user, { activityId: t.w.activity, enrolmentId: t.me.enrolment, versionId: t.w.version, baseRevision: 0, answers: { why }, base: { why: "Invented reason" } });
    assert.ok(saved.ok);
    t.f.store.type(t.here, "pick", ["yes"]);
    if (withPhoto) t.add();
    assert.ok(t.submit());
    assert.equal(await t.f.sync(), "done");
    const [a, ...more] = await attempts(t.me, t.w);
    assert.deepEqual([a!.status, a!.answers.why, more], ["draft", why, []]);
    assert.deepEqual(t.f.store.kept().map((r) => [r.change.kind, r.refused]), [["submit", "revision_conflict"]]);
    // She sees both answers now, and what she sees is what goes.
    assert.equal(t.f.store.screen(t.here).why, why);
    assert.ok(t.submit());
    assert.equal(await t.f.sync(), "done");
    assert.deepEqual((await attempts(t.me, t.w)).map((x) => [x.status, x.answers.why, x.answers.pick, x.files.length]), [["submitted", why, ["yes"], withPhoto ? 1 : 0]]);
    clean(t.f);
  }
});

test("a photo for which the phone has no room leaves nothing behind, and neither does an app that was killed while taking one", { skip }, async () => {
  const t = await ready("no-room");
  t.f.network(false);
  const full: Held = {
    ...t.f.held,
    write(name, bytes) {
      t.f.held.write(name, bytes.subarray(0, 10));
      throw new Error("disk full");
    },
  };
  assert.deepEqual(attach(t.f.store, full, randomUUID, t.here, photo()), { ok: false, error: "storage" });
  assert.equal(t.f.kept.size, 0);
  const id = t.add();
  t.f.held.write("up-nobody-names-this", new Uint8Array(3));
  t.f.held.write("m1.mp4", new Uint8Array(3));
  t.f.restart();
  assert.ok(t.f.store);
  assert.deepEqual([...t.f.kept.keys()].sort(), ["m1.mp4", `up-${id}`].sort());
});

test("the connection to the database breaks just after a photo was saved: the file is there for the next try, and for whoever opens it", { skip }, async () => {
  const t = await ready("after-commit");
  const { addUpload } = await import("../../apps/web/src/lib/workbook/files.ts");
  const { uploadMedia } = await import("../../apps/web/src/lib/workbook/media.ts");
  const web = appDb() as { transaction(...a: unknown[]): Promise<unknown> };
  let after = true;
  const breaking = new Proxy(web, {
    get: (db, k) =>
      k !== "transaction"
        ? Reflect.get(db, k)
        : async (...a: unknown[]) => {
            if (after) await db.transaction(...a);
            throw Object.assign(new Error("Connection terminated unexpectedly"), { code: "08006" });
          },
  }) as never;
  const made = prepare(new Uint8Array(jpeg("after commit")));
  assert.ok(made.ok);
  const input = { activityId: t.w.activity, enrolmentId: t.me.enrolment, versionId: t.w.version, bytes: made.bytes, filename: "invented.jpg", fileId: randomUUID() };
  await assert.rejects(addUpload(breaking, t.me.user, input));
  const objectOf = async (id: string) => storage.get("documents", (await pg.query("SELECT object_key FROM files WHERE id = $1", [id])).rows[0].object_key);
  assert.ok(await objectOf(input.fileId));
  const again = await addUpload(web as never, t.me.user, input);
  assert.ok(again.ok && again.fileId === input.fileId);
  assert.ok(await objectOf(input.fileId));

  const admin = { id: x.admin, role: "programme_admin" as const };
  const title = `Invented picture ${randomUUID()}`;
  await assert.rejects(uploadMedia(breaking, admin, { bytes: made.bytes, filename: "invented.jpg", title }));
  const { rows } = await pg.query("SELECT file_id FROM learning_media WHERE title = $1", [title]);
  assert.ok(await objectOf(rows[0].file_id));

  // Broken before it: nothing names the object, and it goes.
  after = false;
  const objects = storage.keys("documents").length;
  await assert.rejects(addUpload(breaking, t.me.user, { ...input, bytes: new Uint8Array(pdf("before commit")), fileId: randomUUID() }));
  await assert.rejects(uploadMedia(breaking, admin, { bytes: made.bytes, filename: "invented.jpg", title: "Invented" }));
  assert.equal(storage.keys("documents").length, objects);
});

test("an eleventh file is not taken", { skip }, async () => {
  const t = await ready("eleven");
  for (let n = 1; n <= 10; n++) t.add({ name: `invented ${n}.pdf`, bytes: new Uint8Array(pdf(n)) });
  assert.deepEqual(attach(t.f.store, t.f.held, randomUUID, t.here, { name: "eleventh.pdf", bytes: new Uint8Array(pdf(11)) }), { ok: false, error: "too_many" });
  assert.equal(t.f.kept.size, 10);
});

test("a photo that has not gone keeps her work on the phone at sign-out, and goes when she signs in again", { skip }, async () => {
  const t = await ready("sign-out");
  t.f.network(false);
  const id = t.add();
  // Nothing else waits: the photo alone is her unsent work.
  await t.f.accounts.signOut(false);
  assert.equal(t.f.kept.size, 1);
  t.f.network(true);
  assert.deepEqual(await t.f.accounts.signIn(t.login.email, t.login.password), { ok: true });
  assert.equal(await t.f.sync(), "done");
  assert.deepEqual(await sent(t.me, t.w), [[1, "draft", [id]]]);
  clean(t.f);
});

// ── unsent work (the plan's table) ────────────────────────────────────────

test("session expired: her work is kept, she is asked to sign in, and it goes after that; the server is as it was", { skip }, async () => {
  const t = await ready("expired");
  t.f.store.type(t.here, "why", "invented words written after the session ended");
  const id = t.add();
  await pg.query("DELETE FROM auth.sessions WHERE user_id = $1", [t.me.user]);
  assert.equal(await t.f.sync(), "signin");
  assert.equal(t.f.store.unsent(), 2);
  const [held] = await attempts(t.me, t.w);
  assert.deepEqual([held!.answers.why, held!.files], ["Invented reason", []]);
  assert.deepEqual(await t.f.accounts.signIn(t.login.email, t.login.password), { ok: true });
  assert.equal(await t.f.sync(), "done");
  const [a] = await attempts(t.me, t.w);
  assert.deepEqual([a!.answers.why, a!.files], ["invented words written after the session ended", [id]]);
  clean(t.f);
});

test("offline period over: the content locks, her writing stays readable, and it goes at the next contact", { skip }, async () => {
  const t = await ready("period");
  t.f.network(false);
  t.f.store.type(t.here, "why", "invented words written long ago");
  const id = t.add();
  t.submit();
  assert.equal(locked(t.f.store.clock({ ...clockNow(), wall: Date.now() + 15 * 86_400_000 })!), "expired");
  assert.ok(JSON.stringify(notReceived(t.f.store, t.here, true)).includes("invented words written long ago"));
  t.f.network(true);
  assert.equal(await t.f.sync(), "done");
  assert.equal(locked(t.f.store.clock(clockNow())!), null, "contact opens it again");
  assert.deepEqual(await sent(t.me, t.w), [[1, "submitted", [id]]]);
  clean(t.f);
});

test("login deactivated: locked at the next contact and kept; after an administrator reactivates it, it goes", { skip }, async () => {
  const t = await ready("off");
  t.f.store.type(t.here, "why", "invented words while switched off");
  const id = t.add();
  await pg.query("UPDATE users SET active = false WHERE id = $1", [t.me.user]);
  assert.equal(await t.f.sync(), "locked");
  assert.equal(t.f.store.unsent(), 2);
  assert.deepEqual((await attempts(t.me, t.w))[0]!.files, []);
  await pg.query("UPDATE users SET active = true WHERE id = $1", [t.me.user]);
  assert.equal(await t.f.sync(), "done");
  assert.deepEqual((await attempts(t.me, t.w))[0]!.files, [id]);
  clean(t.f);
});

test("enrolled again while old work is still on the phone: none of it goes into the new enrolment, and it is kept", { skip }, async () => {
  const t = await ready("again");
  t.f.store.note(t.here, "own-note", "Invented note of the first enrolment");
  t.f.store.type(t.here, "why", "Invented answer of the first enrolment");
  const id = t.add();
  await x.setStatus(t.me, "withdrawn");
  const cohort = await x.newCohort("again");
  const enrolment = await x.f.row("programme_enrolments", { programme_id: ASCEND, cohort_id: cohort, ascend_participant_id: t.me.participant });
  await x.release(t.w.activity, t.w.version, "submit", { cohort });

  assert.equal(await t.f.sync(), "done");
  assert.equal(await t.f.sync(), "done");
  for (const table of ["workbook_notes", "assignment_submissions", "workbook_saved_copies"]) {
    const { rows } = await pg.query(`SELECT count(*)::int AS n FROM ${table} WHERE enrolment_id = $1`, [enrolment]);
    assert.equal(rows[0].n, 0, table);
  }
  const kept = JSON.stringify(t.f.store.kept().map((r) => r.change));
  for (const words of ["Invented note of the first enrolment", "Invented answer of the first enrolment", id]) assert.ok(kept.includes(words), words);
  assert.equal(t.f.kept.size, 1, "the photo is still on the phone");
});

test("F14 scenario 1: three activities finished without a network, the app started again, reconnect: each appears once", { skip }, async () => {
  const me = await x.person("three");
  uploaders.push(me.user);
  await x.consent(me);
  const reading = definition();
  reading.parts[1]!.blocks = reading.parts[1]!.blocks.filter((b) => b.type === "note"); // hands nothing in
  const confirmed = await x.activity("confirm");
  const version = await x.version(confirmed, { definition: reading });
  const works: Workbook[] = [await released(), await released(), { activity: confirmed, version, cohort: x.cohort, policy: "confirm", ...(await x.release(confirmed, version, "confirm")) }];
  const login = await p.account(me.user);
  const f = realPhone(me.user);
  assert.deepEqual(await f.accounts.signIn(login.email, login.password), { ok: true });
  assert.equal(await f.sync(), "done");
  const places = works.map((w) => ({ enrolment: me.enrolment, activity: w.activity }));
  for (const here of places) assert.ok(f.store.content(here), "on the phone before the network goes");

  f.network(false);
  for (const here of places.slice(0, 2)) {
    f.store.position(here, { part: "start" });
    f.store.type(here, "pick", ["yes"]);
    f.store.type(here, "why", "Invented offline answer");
    assert.ok(f.store.submit(here, f.store.screen(here)));
  }
  f.store.tick(places[2]!, "start", "seen", "think");
  f.store.finish(places[2]!);
  const state = (online: boolean) => places.map((here) => statusOf(f.store, here, { online, sending: false, blocked: false }));
  assert.deepEqual(state(false), ["ready", "ready", "waiting"]);

  f.restart();
  assert.deepEqual(state(false), ["ready", "ready", "waiting"], "queue and drafts are still there");
  f.network(true);
  assert.equal(await f.sync(), "done");
  assert.equal(await f.sync(), "done");
  for (const w of works.slice(0, 2)) assert.deepEqual((await attempts(me, w)).map((a) => [a.attempt, a.status, a.answers.why]), [[1, "submitted", "Invented offline answer"]]);
  const { rows } = await pg.query("SELECT count(*)::int AS n FROM workbook_progress WHERE enrolment_id = $1 AND activity_id = $2 AND done_at IS NOT NULL", [me.enrolment, confirmed]);
  assert.equal(rows[0].n, 1);
  assert.deepEqual(state(true), ["received", "received", "synced"]);
  clean(f);
});

// ── random ────────────────────────────────────────────────────────────────

/** The website's own connection, so that it can be in the middle of something at the same time. */
const appDb = () => (webRequire("@gml/db") as { db: never }).db;

const ROUNDS = Number(process.env.EVIDENCE_ROUNDS ?? 300);
const SEED = Number(process.env.EVIDENCE_SEED ?? 20261223);
function dice(seed: number) {
  let a = seed >>> 0;
  const roll = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const upTo = (n: number) => Math.floor(roll() * n);
  return { chance: (share: number) => roll() < share, upTo, one: <T>(of: readonly T[]): T => of[upTo(of.length)]! };
}
type Dice = ReturnType<typeof dice>;

test(`files, ${ROUNDS} rounds (seed ${SEED}): two phones and the website; no text or file lost, at most one submission, all three equal`, { skip, timeout: 900_000 }, async (t) => {
  const { saveAnswers } = await import("../../apps/web/src/lib/workbook/draft.ts");
  const { addUpload, removeUpload } = await import("../../apps/web/src/lib/workbook/files.ts");
  const { submitWorkbookAttempt } = await import("../../apps/web/src/lib/workbook/submit.ts");
  const { stopRelease, reopenRelease } = await import("../../apps/web/src/lib/workbook/release.ts");
  const web = appDb();
  const admin = { id: x.admin, role: "programme_admin" as const };
  const main = dice(SEED);
  const own = () => dice(main.upTo(2 ** 31));

  const me = await x.person("random");
  uploaders.push(me.user);
  let paper = await x.consent(me);
  const w = await released();
  const here = { enrolment: me.enrolment, activity: w.activity };
  const on = { activityId: w.activity, enrolmentId: me.enrolment, versionId: w.version };
  const login = await p.account(me.user);
  const phones = [realPhone(me.user), realPhone(me.user)];
  for (const f of phones) {
    assert.deepEqual(await f.accounts.signIn(login.email, login.password), { ok: true });
    assert.equal(await f.sync(), "done");
  }

  // ── what is remembered to check it by ─────────────────────────────────────
  const written = new Set<string>();
  const replaced = new Set<string>();
  /** Photos by number: every one that went in, every one somebody took off, and which id stands for which. */
  const added = new Set<number>();
  const removed = new Set<number>();
  const numberOf = new Map<string, number>();
  let texts = 0;
  let photos = 0;
  let round = 0;
  /** Each time she asked to submit: what her check page showed, by the change's id, which is the submission's key. */
  const asked = new Map<string, { answers: Record<string, Value>; photos: number[] }>();
  const submit = (store: ReturnType<typeof realPhone>["store"]) => {
    const seen = { answers: store.screen(here), photos: store.attached(here).map((a) => numberOf.get(a.id)!).sort() };
    const change = store.submit(here, seen.answers, store.attached(here).map((a) => a.id));
    if (change) asked.set(change.id, seen);
    return change;
  };
  const words = (over: Value | undefined | null) => {
    if (typeof over === "string") replaced.add(over);
    const s = `text ${++texts}`;
    written.add(s);
    return s;
  };
  const did: Record<string, number> = {};
  const count = (what: string) => void (did[what] = (did[what] ?? 0) + 1);
  const bytesOf = (k: number) => {
    const made = prepare(new Uint8Array(jpeg(k)));
    assert.ok(made.ok);
    return made.bytes;
  };

  // ── what she does on a phone: only what its screens allow ─────────────────
  const onPhone = (f: ReturnType<typeof realPhone>, d: Dice) => {
    const store = f.store;
    if (!store.activity(here)?.version) return;
    const can = may(store, here);
    if (can.notStarted) return store.position(here, { part: "start" });
    const i = d.upTo(100);
    const late = round > ROUNDS * 0.85;
    if (i < 28 && can.answering) store.type(here, "why", words(store.shown(here, "why")));
    else if (i < 34 && can.answering) store.type(here, "pick", [d.one(["yes", "no"])]);
    else if (i < 42 && can.noting) store.note(here, "own-note", words(store.shownNote(here, "own-note")?.body));
    else if (i < 60 && can.answering) {
      const k = photos && d.chance(0.12) ? 1 + d.upTo(photos) : ++photos;
      const r = attach(store, f.held, randomUUID, here, { name: `invented ${k}.jpg`, bytes: new Uint8Array(jpeg(k)) });
      if (r.ok) (numberOf.set(r.fileId, k), added.add(k));
      count(r.ok ? "added on a phone" : r.error);
    } else if (i < 70 && can.answering && store.attached(here).length) {
      const file = d.one(store.attached(here));
      removed.add(numberOf.get(file.id)!);
      detach(store, f.held, here, file.id);
      count(file.pending ? "removed before it was there" : "removed on a phone");
    } else if (i < 76 && store.copies().length) {
      const c = d.one(store.copies());
      const usable = c.kind === "note" ? can.noting : can.answering;
      const how = d.one(["instead", "both", "drop"] as const);
      // What she throws away, or writes over, she has seen.
      if (how === "drop" || !usable) for (const v of Object.values(c.payload)) typeof v === "string" && replaced.add(v);
      if (how === "instead" && usable) for (const v of [store.shown(here, "why"), store.shownNote(here, "own-note")?.body]) typeof v === "string" && replaced.add(v);
      if (how === "drop" || !usable) store.settle(c);
      else store.useCopy(c, c.kind === "answers" && typeof c.payload.pick !== "undefined" ? "instead" : how);
      count(`copy ${usable ? how : "drop"}`);
    } else if (i < 79 && store.kept().some((r) => r.change.kind === "file")) {
      const step = d.one(store.kept().filter((r) => r.change.kind === "file")).change;
      removed.add(numberOf.get(step.id)!);
      discard(store, f.held, step.id);
      count("let a refused file go");
    } else if (i < (late ? 96 : 81) && can.answering && store.screen(here).why && store.screen(here).pick) {
      if (submit(store)) count("asked to submit");
    } else store.position(here, { part: d.one(["start", "think"]) });
  };

  // ── what she does on the website ──────────────────────────────────────────
  const latest = async () =>
    (await pg.query("SELECT id, attempt, status, revision, answers FROM assignment_submissions WHERE enrolment_id = $1 AND assignment_id = $2 ORDER BY attempt DESC LIMIT 1", [me.enrolment, w.assignment])).rows[0] as
      | { id: string; attempt: number; status: string; revision: number; answers: Record<string, string> }
      | undefined;
  const onWeb = async (d: Dice) => {
    const now = await latest();
    if (now && now.status !== "draft") return;
    const what = d.upTo(100);
    if (what < 45) {
      const was = now?.answers.why;
      const why = words(undefined);
      const r = await saveAnswers(web, me.user, { ...on, baseRevision: 0, answers: { why }, base: was ? { why: was } : {} });
      if (r.ok) was && replaced.add(was);
      else if (r.error !== "revision_conflict") written.delete(why);
      count(`web answer ${r.ok ? "saved" : r.error}`);
    } else if (what < 70) {
      const k = ++photos;
      const r = await addUpload(web, me.user, { ...on, bytes: bytesOf(k), filename: `invented ${k}.jpg` });
      if (r.ok) (numberOf.set(r.fileId, k), added.add(k));
      count(`web file ${r.ok ? "added" : r.error}`);
    } else if (what < 85 && now) {
      const { rows } = await pg.query("SELECT file_id FROM assignment_submission_files WHERE submission_id = $1 ORDER BY file_id", [now.id]);
      if (!rows.length) return;
      const fileId = d.one(rows).file_id as string;
      const r = await removeUpload(web, me.user, { ...on, fileId });
      if (r.ok) removed.add(numberOf.get(fileId)!);
      count(`web file ${r.ok ? "removed" : r.error}`);
    } else if (round > ROUNDS * 0.85 && now?.answers.why) {
      const r = await submitWorkbookAttempt(web, { id: me.user, role: "member" }, { ...on, submitKey: randomUUID(), attempt: now.attempt, baseRevision: now.revision });
      count(`web submit ${r.ok ? "sent" : r.error}`);
    }
  };

  // ── the network ───────────────────────────────────────────────────────────
  const exchange = async (f: ReturnType<typeof realPhone>, d: Dice) => {
    f.chaos = (path) => {
      const road = path.split("/")[0]!;
      if (road !== "sync" && road !== "files") return "well";
      const how = d.one<How>(["well", "well", "well", "well", "lost", "answer lost", "not now", road === "files" ? "twice" : "well"]);
      count(`${path.includes("/") ? "removal" : road} ${how}`);
      // She does not wait for it.
      if (d.chance(0.25)) onPhone(f, d);
      return how;
    };
    await f.sync();
    f.chaos = null;
  };

  for (round = 1; round <= ROUNDS; round++) {
    for (let i = main.upTo(3); i >= 0; i--) onPhone(main.one(phones), own());
    if (main.chance(0.3)) await onWeb(own());
    // What happens around her: the release is stopped, her consent or her enrolment ends, and each comes back.
    if (main.chance(0.08)) {
      const what = own().one(["stop", "open", "open", "consent", "status", "status back", "status back"]);
      count(what);
      if (what === "stop") await stopRelease(web, admin, { releaseId: w.release });
      if (what === "open") await reopenRelease(web, admin, { releaseId: w.release });
      if (what === "consent") {
        const { rowCount } = await pg.query("UPDATE consent_documents SET status = 'withdrawn', withdrawn_at = now() WHERE id = $1 AND status <> 'withdrawn'", [paper]);
        if (!rowCount) paper = await x.consent(me);
      }
      if (what === "status") await x.setStatus(me, "withdrawn");
      if (what === "status back") await x.setStatus(me, "active");
    }
    if (main.chance(0.12)) {
      count("all at once");
      await Promise.all([...phones.map((f) => exchange(f, own())), onWeb(own())]);
    } else await exchange(main.one(phones), own());
  }

  // ── the network is well again ─────────────────────────────────────────────
  await reopenRelease(web, admin, { releaseId: w.release });
  await x.setStatus(me, "active");
  if ((await pg.query("SELECT 1 FROM consent_documents WHERE id = $1 AND status = 'withdrawn'", [paper])).rowCount) paper = await x.consent(me);
  const settle = async () => {
    for (let i = 0; i === 0 || phones.some((f) => f.store.waiting().length); i++) {
      assert.ok(i < 20, `still not sent: ${JSON.stringify(phones.map((f) => f.store.waiting().map((r) => r.change)))}`);
      for (const f of phones) assert.equal(await f.sync(), "done");
    }
  };
  await settle();
  // What she has not sent yet she sends from one phone.
  for (let i = 0; (await latest())?.status === "draft" || !(await latest()); i++) {
    assert.ok(i < 5, "not sent after five tries");
    const f = phones[0]!;
    if (!f.store.screen(here).why) f.store.type(here, "why", words(undefined));
    f.store.type(here, "pick", ["yes"]);
    submit(f.store);
    await settle();
  }
  await settle();

  // At most one submission, and all three show the same.
  const all = await attempts(me, w);
  assert.deepEqual(all.map((a) => [a.attempt, a.status]), [[1, "submitted"]]);
  const linked = (await pg.query("SELECT f.id, f.checksum_sha256 AS sha FROM assignment_submission_files l JOIN files f ON f.id = l.file_id JOIN assignment_submissions s ON s.id = l.submission_id WHERE s.enrolment_id = $1 AND f.deleted_at IS NULL", [me.enrolment])).rows as { id: string; sha: string }[];
  // What went is what her check page showed when she asked for it. (A key not known here is the website's.)
  const { submit_key: key } = (await pg.query("SELECT submit_key FROM assignment_submissions WHERE enrolment_id = $1 AND status = 'submitted'", [me.enrolment])).rows[0] as { submit_key: string };
  const seen = asked.get(key);
  if (seen) assert.deepEqual({ answers: all[0]!.answers, photos: all[0]!.files.map((id) => numberOf.get(id)!).sort() }, seen);
  const note = (await pg.query("SELECT body FROM workbook_notes WHERE enrolment_id = $1 AND activity_id = $2 AND deleted_at IS NULL", [me.enrolment, w.activity])).rows.map((r) => r.body as string);
  const copies = (await pg.query("SELECT id FROM workbook_saved_copies WHERE user_id = $1 AND resolved_at IS NULL ORDER BY id", [me.user])).rows.map((r) => r.id as string);
  for (const f of phones) {
    assert.deepEqual(f.store.attached(here).map((a) => [a.id, a.pending]).sort(), linked.map((l) => [l.id, false]).sort());
    assert.deepEqual(f.store.screen(here), all[0]!.answers);
    const shown = f.store.shownNote(here, "own-note");
    assert.deepEqual(shown ? [shown.body] : [], note);
    assert.deepEqual(f.store.copies().map((c) => c.id).sort(), [...copies].sort());
  }

  // No text lost: it is her work, in a saved copy, on the phone that was told so, or she replaced it herself.
  const { rows: rests } = await pg.query(
    `SELECT v #>> '{}' AS text FROM (
        SELECT jsonb_path_query(answers, '$.*') AS v FROM assignment_submissions WHERE enrolment_id = $1
        UNION ALL SELECT to_jsonb(body) FROM workbook_notes WHERE enrolment_id = $1
        UNION ALL SELECT jsonb_path_query(payload, '$.*') FROM workbook_saved_copies WHERE enrolment_id = $1) s`,
    [me.enrolment],
  );
  const there = new Set(rests.map((r) => r.text as string));
  const kept = phones.flatMap((f) => f.store.kept().map((r) => r.change));
  const onAPhone = new Set(kept.flatMap((c) => (c.kind === "note" ? [c.body] : c.kind === "answers" ? Object.values(c.answers).filter((v): v is string => typeof v === "string") : [])));
  // "Keep both" joins two texts into one, so what is there, or was thrown away, is counted part by part.
  const found = new Set([...there, ...onAPhone, ...replaced].flatMap((v) => v.split("\n\n")));
  assert.deepEqual([...written].filter((s) => !found.has(s)), []);

  // No file lost: it is on the submission, kept and shown on a phone, or somebody took it off.
  const sums = new Set(linked.map((l) => l.sha));
  const refusedFiles = new Set(kept.flatMap((c) => (c.kind === "file" ? [numberOf.get(c.fileId)!] : [])));
  assert.deepEqual([...added].filter((k) => !removed.has(k) && !refusedFiles.has(k) && !sums.has(createHash("sha256").update(bytesOf(k)).digest("hex"))), []);
  // And no byte is left on a phone but of a file she is told about.
  for (const f of phones) assert.equal(f.kept.size, f.store.kept().filter((r) => r.change.kind === "file").length);

  t.diagnostic(`${written.size} texts, ${added.size} photos, ${removed.size} taken off, ${linked.length} on the submission, ${refusedFiles.size} refused and kept; submitted ${seen ? "from a phone" : "on the website"}; ${JSON.stringify(did)}`);
  // It was a hostile network and a busy run: each of these happened, or the run proves less than it says.
  if (ROUNDS >= 200 && !process.env.EVIDENCE_SEED) {
    for (const what of ["sync lost", "sync answer lost", "files lost", "files answer lost", "files twice", "files not now", "removal answer lost", "added on a phone", "removed on a phone", "removed before it was there", "web file added", "web file removed", "all at once", "stop", "consent", "status", "asked to submit"])
      assert.ok(did[what], what);
  }
});
