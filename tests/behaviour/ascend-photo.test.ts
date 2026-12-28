// The optional photo of an ASCEND participant (spec 175, P6), EXECUTED: the real actions, address, pages and worker job
// against Postgres and an in-process storage. The pictures are coloured squares made here.
//
//   - the server draws the picture again: no place, camera or hidden bytes are left, and it lies the right way up;
//   - what is no small JPEG, or comes from somebody without consent, enrolment or profile, is refused and leaves nothing;
//   - she and, while her consent stands, both administrators see it. Nobody else, and nobody while the switch is off;
//   - an old address is dead after a replacement and after a removal, and its object is gone;
//   - two saves at once leave one photo; what the storage did not take away goes with the worker, once it is a day old;
//   - the period after the participation counts only when it is switched on.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { Client } from "pg";
import { closeAppDb, form, outcome, signIn, type TestUser } from "./_server-actions.js";
import { decodeEntities, render, request, stubSupabaseServer, webRequire, withAppRouter } from "./_ui.js";
import { connect, needsDatabase, tag } from "./_harness.js";
import { melWorld, type Person } from "./_mel-world.js";
import { startFakeStorage, type FakeStorage } from "./_storage.js";
import { loadMessages } from "../../apps/web/src/i18n/config.ts";
import { letGoEndedPhotos, removeUnusedPhotos } from "../../apps/worker/src/photos.ts";

stubSupabaseServer();
const skip = needsDatabase();
const sharp = webRequire("sharp") as typeof import("sharp").default;
const { createClient } = webRequire("@supabase/supabase-js") as typeof import("@supabase/supabase-js");
const words = (loadMessages("en") as any).programmes;
const actions = () => import("../../apps/web/src/app/(authenticated)/programmes/profile/photo-actions.ts");
const staff = () => import("../../apps/web/src/app/(authenticated)/admin/programmes/participants/[id]/photo-actions.ts");
const address = () => import("../../apps/web/src/app/api/documents/[id]/route.ts");

let pg: Client;
let w: Awaited<ReturnType<typeof melWorld>>;
let storage: FakeStorage;
let pa: TestUser;
let sa: TestUser;
const env = { ...process.env };

before(async () => {
  if (skip) return;
  pg = await connect();
  w = await melWorld(pg, "photo");
  storage = await startFakeStorage();
  request.supabaseAdmin = createClient(storage.url, "service-role-test-key", { auth: { persistSession: false, autoRefreshToken: false } });
  Object.assign(process.env, { ASCEND_PHOTO: "on", NEXT_PUBLIC_SUPABASE_URL: storage.url, SUPABASE_SECRET_KEY: "service-role-test-key" });
  delete process.env.ASCEND_PHOTO_RETENTION;
  pa = { id: await w.f.user("programme_admin", "pa"), role: "programme_admin" };
  sa = { id: await w.f.user("super_admin", "sa"), role: "super_admin" };
});

after(async () => {
  if (skip) return;
  process.env = env;
  await pg.query("UPDATE ascend_participants SET photo_file_id = NULL WHERE full_name LIKE $1", [`%${w.t}`]);
  await pg.query("DELETE FROM files WHERE object_key LIKE 'photo/%' AND (owner_user_id IS NULL OR owner_user_id IN (SELECT id FROM users WHERE email LIKE $1))", [`%${w.t}%`]);
  await w.f.cleanup();
  await storage.close();
  await pg.end();
  await closeAppDb();
});

const jpeg = (width = 480, height = 600, colour = "#2a6") => sharp({ create: { width, height, channels: 3, background: colour } }).jpeg().toBuffer();
const as = (p: Person): TestUser => ({ id: p.user, role: "member" });
/** A participant who takes part and has sent the consent form. */
const somebody = async (name: string, opts: Parameters<typeof w.person>[1] = {}) => {
  const p = await w.person(name, opts);
  await w.consent(p);
  return p;
};
const send = async (who: TestUser | null, bytes: Uint8Array) => {
  signIn(who);
  const body = new FormData();
  body.set("photo", new File([bytes as BlobPart], "photo.jpg", { type: "image/jpeg" }));
  return (await actions()).saveMyPhotoAction(body);
};
const remove = async (who: TestUser) => {
  signIn(who);
  return (await actions()).removeMyPhotoAction();
};
const look = async (who: TestUser | null, fileId: string) => {
  signIn(who);
  return (await address()).GET(new Request(`http://app.test/api/documents/${fileId}`), { params: Promise.resolve({ id: fileId }) });
};
const status = async (who: TestUser | null, fileId: string) => (await look(who, fileId)).status;
const photoOf = async (p: Person) => {
  const { rows } = await pg.query("SELECT f.id, f.object_key AS key, f.mime_type AS type FROM ascend_participants a JOIN files f ON f.id = a.photo_file_id WHERE a.id = $1", [p.participant]);
  return (rows[0] as { id: string; key: string; type: string } | undefined) ?? null;
};
const rowsOf = async (p: Person) => (await pg.query("SELECT id FROM files WHERE owner_user_id = $1 AND object_key LIKE 'photo/%'", [p.user])).rows.length;
const audited = async (action: string, p: Person) =>
  (await pg.query("SELECT user_id, metadata FROM audit_log WHERE action = $1 AND entity_id = $2 ORDER BY created_at", [action, p.participant])).rows as { user_id: string | null; metadata: Record<string, unknown> }[];

test("the picture is drawn again: no place, no camera, nothing hidden behind it, and it lies the right way up", { skip }, async () => {
  const asha = await somebody("Asha");
  const wide = await sharp({ create: { width: 1000, height: 500, channels: 3, background: "#2a6" } })
    .withExif({ IFD0: { Make: "CameraMaker" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "34/1 9/1 0/1" } })
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toBuffer();
  const sent = Buffer.concat([wide, Buffer.from("HIDDEN-BEHIND"), Buffer.from([0xff, 0xd9])]);
  assert.ok(sent.includes("CameraMaker") && (await sharp(sent).metadata()).orientation === 6, "the test picture carries what must go");

  assert.equal(await send(as(asha), sent), "ok");
  const now = (await photoOf(asha))!;
  const kept = storage.get("documents", now.key)!;
  const about = await sharp(kept.body).metadata();
  assert.deepEqual([about.format, about.width, about.height], ["jpeg", 300, 600], "turned as the camera was held, and small");
  assert.deepEqual([about.exif, about.orientation, about.iptc, about.xmp], [undefined, undefined, undefined, undefined]);
  for (const gone of ["CameraMaker", "Exif", "HIDDEN-BEHIND"]) assert.ok(!kept.body.includes(gone), gone);
  assert.deepEqual([now.type, kept.contentType], ["image/jpeg", "image/jpeg"]);
  assert.deepEqual(await audited("ascend_photo.saved", asha), [{ user_id: asha.user, metadata: {} }], "who and whose; nothing about the picture");
});

test("what is no small photo is refused and leaves nothing behind", { skip }, async () => {
  const p = await somebody("Refused");
  const good = await jpeg();
  const png = await sharp({ create: { width: 10, height: 10, channels: 3, background: "#000" } }).png().toBuffer();
  const refused: [string, Uint8Array, string][] = [
    ["nothing", new Uint8Array(), "not_a_photo"],
    ["a PNG", png, "not_a_photo"],
    ["a page with the name of a photo", Buffer.from("<html><script>alert(1)</script></html>"), "not_a_photo"],
    ["a drawing with a script", Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script/></svg>"), "not_a_photo"],
    ["a JPEG cut short", good.subarray(0, 300), "not_a_photo"],
    ["the start and end of a JPEG with rubbish between", Buffer.concat([good.subarray(0, 20), Buffer.alloc(500, 7), Buffer.from([0xff, 0xd9])]), "not_a_photo"],
    ["too many points", await jpeg(2100, 2000), "not_a_photo"],
    ["too many bytes", Buffer.concat([good, Buffer.alloc(900 * 1024), Buffer.from([0xff, 0xd9])]), "too_large"],
  ];
  for (const [what, bytes, answer] of refused) assert.equal(await send(as(p), bytes), answer, what);
  assert.equal(await photoOf(p), null);
  assert.equal(await rowsOf(p), 0);

  let answer = "";
  for (let i = 0; i < 21 && answer !== "too_many"; i++) answer = await send(as(p), png);
  assert.equal(answer, "too_many");
  assert.equal(await send(as(p), good), "too_many", "also a good one waits then");
});

test("only somebody who takes part and whose consent stands can add one", { skip }, async () => {
  const good = await jpeg();
  const noConsent = await w.person("NoConsent");
  const left = await somebody("Left");
  await pg.query("UPDATE programme_enrolments SET status = 'withdrawn', ended_on = current_date, status_reason = 'moved' WHERE id = $1", [left.enrolment]);
  const off = await somebody("Off");
  await pg.query("UPDATE ascend_participants SET active = false WHERE id = $1", [off.participant]);
  for (const p of [noConsent, left, off]) {
    assert.equal(await send(as(p), good), "storage", p.name);
    assert.equal(await rowsOf(p), 0, p.name);
  }
  assert.equal(await send(pa, good), "storage", "an administrator is no participant");
  assert.equal(await send(null, good), "storage", "nor is somebody who is not signed in");

  const p = await somebody("Switch");
  process.env.ASCEND_PHOTO = "off";
  try {
    assert.equal(await send(as(p), good), "storage");
  } finally {
    process.env.ASCEND_PHOTO = "on";
  }
  assert.equal(await rowsOf(p), 0);
});

test("she and both administrators see it, nobody else; without her consent only she", { skip }, async () => {
  const kabir = await somebody("Kabir");
  const other = await somebody("Other");
  assert.equal(await send(as(kabir), await jpeg()), "ok");
  const { id } = (await photoOf(kabir))!;

  const seen = await look(as(kabir), id);
  assert.equal(seen.status, 200);
  assert.deepEqual(["content-type", "cache-control", "x-content-type-options"].map((h) => seen.headers.get(h)), ["image/jpeg", "private, no-store", "nosniff"]);
  assert.deepEqual([await status(pa, id), await status(sa, id)], [200, 200]);
  assert.deepEqual((await audited("document.viewed", kabir)).map((r) => r.user_id), [kabir.user, pa.id, sa.id], "each look is on record");

  const trainer = { id: await w.f.user("teacher", "tr"), role: "teacher" };
  await w.f.row("programme_staff", { programme_id: "00000000-0000-0000-0000-000000000102", cohort_id: kabir.cohort, user_id: trainer.id, staff_role: "trainer", reviews_submissions: true });
  for (const role of ["teacher", "mentor", "observer"]) assert.equal(await status({ id: await w.f.user(role, role), role }, id), 404, role);
  assert.equal(await status(trainer, id), 404, "the trainer of the cohort");
  assert.equal(await status(as(other), id), 404, "another participant");
  assert.equal(await status(null, id), 401);

  process.env.ASCEND_PHOTO = "off";
  try {
    assert.deepEqual([await status(as(kabir), id), await status(sa, id)], [404, 404], "switched off");
  } finally {
    process.env.ASCEND_PHOTO = "on";
  }

  await pg.query("UPDATE consent_documents SET status = 'withdrawn', withdrawn_at = now() WHERE participant_id = $1", [kabir.participant]);
  assert.deepEqual([await status(as(kabir), id), await status(pa, id), await status(sa, id)], [200, 404, 404], "consent withdrawn");
  assert.equal(await send(as(kabir), await jpeg()), "storage", "no other one without consent");
  assert.equal(await remove(as(kabir)), true, "but it can go");
  assert.equal(await photoOf(kabir), null);
  assert.equal(await status(as(kabir), id), 404);
});

test("replaced or removed, the old address is dead and the object is gone; somebody who has left can still remove it", { skip }, async () => {
  const p = await somebody("Replace");
  await send(as(p), await jpeg());
  const first = (await photoOf(p))!;
  assert.equal(await send(as(p), await jpeg(480, 600, "#a26")), "ok");
  const second = (await photoOf(p))!;
  assert.notEqual(second.id, first.id);
  assert.deepEqual([await status(as(p), first.id), await status(sa, first.id), await status(as(p), second.id)], [404, 404, 200]);
  assert.equal(storage.get("documents", first.key), undefined);
  assert.equal(await rowsOf(p), 1);

  await pg.query("UPDATE programme_enrolments SET status = 'withdrawn', ended_on = current_date, status_reason = 'moved' WHERE id = $1", [p.enrolment]);
  assert.equal(await remove(as(p)), true);
  assert.equal(await remove(as(p)), true, "twice does no harm");
  assert.deepEqual([await status(as(p), second.id), await rowsOf(p)], [404, 0]);
  assert.equal(storage.get("documents", second.key), undefined);
  assert.equal((await audited("ascend_photo.removed", p)).length, 1, "recorded once");
});

test("an administrator can take it away, a trainer cannot, and nobody can reach another person's through the participant's own button", { skip }, async () => {
  const p = await somebody("Staff");
  await send(as(p), await jpeg());
  const { removePhotoAction } = await staff();
  const press = async (who: TestUser) => {
    signIn(who);
    return outcome(() => removePhotoAction(form({ participantId: p.participant })));
  };
  assert.equal((await press({ id: await w.f.user("teacher", "tr2"), role: "teacher" })).kind, "redirect");
  assert.equal((await press(as(p))).kind, "redirect");
  assert.equal(await remove(as(await somebody("Neighbour"))), true);
  assert.ok(await photoOf(p));
  await press(pa);
  assert.equal(await photoOf(p), null);
  assert.equal((await audited("ascend_photo.removed", p))[0]!.user_id, pa.id);
});

test("two saves at once leave one photo and no rubbish", { skip }, async () => {
  const p = await somebody("Twice");
  signIn(as(p));
  const { savePhoto } = await import("../../apps/web/src/lib/ascend/photo.ts");
  const all = await Promise.all(["#111", "#222", "#333"].map(async (c) => savePhoto({ id: p.user, role: "member" }, await jpeg(480, 600, c))));
  assert.ok(all.every((r) => r.ok));
  const now = (await photoOf(p))!;
  assert.equal(await rowsOf(p), 1);
  assert.ok(storage.get("documents", now.key));
  for (const r of all) if (r.ok && r.fileId !== now.id) assert.equal(await status(as(p), r.fileId), 404);
});

test("the storage refuses: a new photo is not half there, and an old one goes later with the worker", { skip }, async () => {
  const p = await somebody("Storage");
  await send(as(p), await jpeg());
  const first = (await photoOf(p))!;
  const real = request.supabaseAdmin;
  request.supabaseAdmin = createClient("http://127.0.0.1:1", "x", { auth: { persistSession: false, autoRefreshToken: false } });
  try {
    assert.equal(await send(as(p), await jpeg()), "storage");
    assert.equal((await photoOf(p))!.id, first.id, "the photo before stays");
    assert.equal(await remove(as(p)), true);
  } finally {
    request.supabaseAdmin = real;
  }
  assert.equal(await status(as(p), first.id), 404, "gone for everybody at once");
  assert.ok(storage.get("documents", first.key), "only the object is still there");
  assert.equal(await rowsOf(p), 2, "with its row and that of the one which never arrived");

  await removeUnusedPhotos();
  assert.equal(await rowsOf(p), 2, "a young one may be on its way");
  const used = await somebody("Used");
  await send(as(used), await jpeg());
  await pg.query("UPDATE files SET created_at = now() - interval '2 days' WHERE owner_user_id IN ($1, $2)", [p.user, used.user]);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:1";
  try {
    await assert.rejects(removeUnusedPhotos());
  } finally {
    process.env.NEXT_PUBLIC_SUPABASE_URL = url;
  }
  assert.equal(await rowsOf(p), 2, "kept until the object is gone");
  await removeUnusedPhotos();
  assert.equal(await rowsOf(p), 0);
  assert.equal(storage.get("documents", first.key), undefined);
  assert.equal(await status(as(used), (await photoOf(used))!.id), 200, "a used one stays, however old");
});

test("the clean-up takes photos only: old papers, evidence and workbook files stay, also while photos are switched off", { skip }, async () => {
  const p = await somebody("Paper");
  const papers = (await pg.query("SELECT f.id, f.bucket, f.object_key AS key FROM consent_documents c JOIN files f ON f.id = c.file_id WHERE c.participant_id = $1", [p.participant])).rows;
  // Evidence, evidence sent from a phone, and a file of the workbook (lib/documents.ts, lib/programmes/task-files.ts, lib/workbook).
  for (const folder of ["assignment/invented", "assignment/phone", "assignment/workbook", "workbook"]) {
    const key = `${folder}/${w.t}.jpg`;
    papers.push({ id: await w.f.row("files", { bucket: "documents", object_key: key, mime_type: "image/jpeg", kind: "attachment", owner_user_id: p.user }), bucket: "documents", key });
  }
  await pg.query("UPDATE files SET created_at = now() - interval '2 days' WHERE id = ANY($1)", [papers.map((f) => f.id)]);
  for (const f of papers) {
    storage.put(f.bucket, f.key, Buffer.from("no photo"));
    // Lies where the job looks, and no participant points at it as a photo. Only its folder says that it is none.
    assert.deepEqual([f.bucket, f.key.startsWith("photo/")], ["documents", false]);
  }
  for (const on of ["on", undefined]) {
    if (on) process.env.ASCEND_PHOTO = on;
    else delete process.env.ASCEND_PHOTO;
    try {
      await removeUnusedPhotos();
    } finally {
      process.env.ASCEND_PHOTO = "on";
    }
    for (const f of papers) {
      assert.ok(storage.get(f.bucket, f.key), `${f.key} is in the storage`);
      assert.equal((await pg.query("SELECT 1 FROM files WHERE id = $1", [f.id])).rows.length, 1, "with its row");
    }
  }
});

test("90 days after the participation the photo goes, but only when that is switched on", { skip }, async () => {
  const ended = async (name: string, days: number, status = "completed") => {
    const p = await somebody(name);
    await send(as(p), await jpeg());
    await pg.query(
      `UPDATE programme_enrolments SET status = $2::varchar, enrolled_on = current_date - 300, ended_on = (now() AT TIME ZONE 'Asia/Kolkata')::date - $3::int,
              status_reason = 'moved' WHERE id = $1`,
      [p.enrolment, status, days],
    );
    return p;
  };
  const [old, withdrawn, recent, running] = [await ended("Old", 90), await ended("Gone", 120, "withdrawn"), await ended("Recent", 89), await somebody("Running")];
  await send(as(running), await jpeg());
  const there = async () => Promise.all([old, withdrawn, recent, running].map(async (p) => Boolean(await photoOf(p))));

  assert.equal(await letGoEndedPhotos(), 0);
  assert.deepEqual(await there(), [true, true, true, true], "off unless switched on");
  process.env.ASCEND_PHOTO_RETENTION = "enabled";
  try {
    await letGoEndedPhotos();
  } finally {
    delete process.env.ASCEND_PHOTO_RETENTION;
  }
  assert.deepEqual(await there(), [false, false, true, true]);
  assert.deepEqual(await audited("ascend_photo.removed", old), [{ user_id: null, metadata: { by: "retention" } }]);
});

test("the pages: a card on Home until there is a photo, the photo in My profile, and staff see it while the consent stands", { skip }, async () => {
  const p = await somebody("Pages");
  const { PhotoCard } = await import("../../apps/web/src/components/ascend/PhotoCard.tsx");
  const { default: Profile } = await import("../../apps/web/src/app/(authenticated)/programmes/profile/page.tsx");
  const { default: Participant } = await import("../../apps/web/src/app/(authenticated)/admin/programmes/participants/[id]/page.tsx");
  const card = async () => (await PhotoCard({ userId: p.user })) as { props: { owner?: string; mayAdd: boolean; current: string | null } } | null;
  const profile = async () => {
    signIn(as(p));
    return decodeEntities(await render(withAppRouter(await Profile({ searchParams: Promise.resolve({}) }))));
  };
  const staffPage = async () => {
    signIn(pa);
    return decodeEntities(await render(withAppRouter(await Participant({ params: Promise.resolve({ id: p.participant }), searchParams: Promise.resolve({}) }))));
  };
  const { photo } = words.client;

  const offered = (await card())!.props;
  assert.deepEqual([offered.mayAdd, offered.current], [true, null]);
  assert.match(offered.owner!, /^[0-9a-f]{16}$/);
  assert.ok(!offered.owner!.includes(p.user.slice(0, 8)), "the device keeps no name and no login id");
  assert.ok((await profile()).includes(photo.take) && !(await profile()).includes(photo.remove));
  assert.ok(!(await staffPage()).includes("data-photo"));

  await send(as(p), await jpeg());
  const src = `/api/documents/${(await photoOf(p))!.id}`;
  assert.equal(await card(), null, "nothing to offer any more");
  const mine = await profile();
  for (const s of [src, photo.yours, photo.choose, photo.remove, photo.notice]) assert.ok(mine.includes(s), s);
  assert.ok((await staffPage()).includes(src));

  await pg.query("UPDATE consent_documents SET status = 'withdrawn', withdrawn_at = now() WHERE participant_id = $1", [p.participant]);
  const alone = await profile();
  assert.ok(alone.includes(src) && alone.includes(photo.remove) && !alone.includes(photo.choose), "she can look and remove, not add");
  assert.ok(!(await staffPage()).includes(src));

  process.env.ASCEND_PHOTO = "off";
  try {
    for (const html of [await profile(), await staffPage()]) assert.ok(!html.includes(src) && !html.includes("data-photo"));
    assert.equal(await card(), null);
  } finally {
    process.env.ASCEND_PHOTO = "on";
  }
});
