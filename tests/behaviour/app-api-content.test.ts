// What the phone app's API answers (spec 174, F3), executed: the same facts as
// the website's pages, with revisions and hashes; versions kept by hash; the
// download refusals; and nothing of anybody else's in any answer.

import { appProvider, closeAppDb, consoleOf, phone, webRequire, type AppProvider } from "./_app-api.ts";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { needsDatabase } from "./_harness.js";
import { beforeTheRule, answersOf, ASCEND, daysFromNow, definition, workbookWorld, type Person } from "./_workbook-world.js";

const skip = needsDatabase();
let p: AppProvider;
let x: Awaited<ReturnType<typeof workbookWorld>>;
let pg: AppProvider["pg"];

before(async () => {
  if (skip) return;
  p = await appProvider();
  pg = p.pg;
  x = await workbookWorld(pg, "appcon");
});
after(async () => {
  if (skip) return;
  await x.finish();
  await p.close();
  await closeAppDb();
});

let n = 0;
async function video(values: Record<string, unknown> = {}) {
  const file = await x.f.row("files", { bucket: "videos-original", object_key: `test/${x.t}/${++n}.mp4`, mime_type: "video/mp4", kind: "video_original", status: "stored" });
  const id = await x.f.row("video_submissions", { file_id: file, source: "direct", status: "queued", context_type: "generic", submitted_by_user_id: x.admin });
  return { id: await x.media({ kind: "video", video_submission_id: id, title: `Clip ${n} ${x.t}`, ...values }), file, video: id };
}
const tokenOf = async (who: Person) => (await p.signedIn(who.user)).accessToken;
const boot = async (token: string) => (await phone.bootstrap(token)).body;
type Boot = Awaited<ReturnType<typeof boot>>;
const activityOf = (b: Boot, id: string) => b.enrolments.flatMap((e) => e.workbook?.modules ?? []).flatMap((m) => m.activities).find((a) => a.id === id);

test("bootstrap: who she is, her work with its revisions, her notes, sessions and tasks", { skip }, async () => {
  const clip = await video({ offline_allowed: true, captions: JSON.stringify({ en: [{ start: 0, end: 1, text: "Invented cue" }] }) });
  const w = await x.workbook("submit", { media: [clip.id], dueOn: "2030-01-31" });
  const approve = await x.workbook("approve");
  const later = await x.workbook("submit", { opensAt: daysFromNow(3) });
  const me = await x.person("content", { profile: { hindi_name: "परीक्षा" } });
  const progress = await x.start(me, w);
  await pg.query("UPDATE workbook_progress SET parts = $2, resume = $3, revision = revision + 1 WHERE id = $1", [progress, '["start"]', JSON.stringify({ part: "think", video: { [clip.id]: 12.5 } })]);
  const draft = await x.draft(me, w, answersOf("First words"), { revision: 1 });
  await x.saveDraft(draft, answersOf("More words"));
  await x.saveDraft(draft, answersOf("My answer"));
  await x.start(me, approve);
  const sent = await x.draft(me, approve, answersOf("Sent answer"));
  await x.submit(me, sent);
  const note = await x.note(me, w, "My note");
  const gone = await x.note(me, approve, "Deleted note");
  await pg.query("UPDATE workbook_notes SET deleted_at = now(), body = '', revision = revision + 1, updated_at = now() WHERE id = $1", [gone]);
  const session = await x.f.row("rtt_sessions", { programme_id: ASCEND, cohort_id: x.cohort, sequence: 1, title: `Session ${x.t}`, type: "online", scheduled_at: "2030-01-15T04:30:00Z", link_or_recording: "https://example.test/room", status: "scheduled" });
  const off = await x.f.row("rtt_sessions", { programme_id: ASCEND, cohort_id: x.cohort, sequence: 2, title: `Cancelled ${x.t}`, scheduled_at: "2030-01-16T04:30:00Z", link_or_recording: "https://example.test/off", status: "cancelled", cancelled_at: daysFromNow(-1) });

  const b = await boot(await tokenOf(me));
  assert.ok(Math.abs(Date.parse(b.serverTime) - Date.now()) < 60_000);
  assert.equal(Date.parse(b.offlineUntil) - Date.parse(b.serverTime), 14 * 86_400_000);
  assert.deepEqual([b.user.id, b.user.role], [me.user, "member"]);
  assert.deepEqual(b.participant, { fullName: me.name, hindiName: "परीक्षा" });
  assert.deepEqual(b.enrolments.map((e) => [e.id, e.status, e.workbook?.current]), [[me.enrolment, "active", true]]);

  const a = activityOf(b, w.activity)!;
  assert.deepEqual([a.mode, a.state, a.required, a.donePolicy, a.dueOn, a.version?.id, a.version?.media], ["work", "ready", true, "submit", "2030-01-31", w.version, [clip.id]]);
  assert.deepEqual({ ...a.work, startedAt: null }, {
    attempt: 1, status: "draft", revision: 3, answers: answersOf("My answer"), submittedAt: null, feedback: null,
    progressRevision: 2, parts: ["start"], resume: { part: "think", video: { [clip.id]: 12.5 } }, startedAt: null, doneAt: null, files: [],
  });
  const waiting = activityOf(b, approve.activity)!;
  assert.deepEqual([waiting.state, waiting.work!.status, waiting.work!.revision, waiting.work!.answers.why], ["waiting", "submitted", 0, "Sent answer"]);
  assert.ok(waiting.work!.submittedAt);
  const closed = activityOf(b, later.activity)!;
  assert.deepEqual([closed.state, closed.mode, closed.version, closed.work], ["not_open", null, null, null], "not open yet: its title and date only");
  assert.ok(closed.opensAt);

  assert.deepEqual(b.notes.map(({ updatedAt: _, ...rest }) => rest), [{ id: note, enrolmentId: me.enrolment, activityId: w.activity, blockId: "own-note", body: "My note", revision: 1 }]);
  assert.deepEqual(b.media, [{ id: clip.id, kind: "video", offlineAllowed: true, download: null }]);
  assert.deepEqual(b.sessions.filter((s) => [session, off].includes(s.id)).map((s) => [s.id, s.type, s.link, s.status, s.mark]), [[session, "online", "https://example.test/room", "scheduled", null], [off, null, null, "cancelled", null]]);
  assert.deepEqual(b.tasks.map((k) => [k.id, k.workbook, k.latest?.status]).sort(), [[w.assignment, true, "draft"], [approve.assignment, true, "submitted"]].sort());

  // A teacher who is also in ASCEND has tasks there that the phone has no enrolment for.
  const code = x.t.replace(/\W/g, "").slice(-12);
  const zone = await x.f.row("zones", { district_id: await x.f.row("districts", { name: `D ${x.t}`, code }), name: `Z ${x.t}` });
  const teacher = await x.f.row("teachers", { school_id: await x.f.row("schools", { zone_id: zone, name: `S ${x.t}`, code }), full_name: `Both ${x.t}`, user_id: me.user });
  const rtt = (await pg.query("SELECT e.id, e.cohort_id, e.programme_id FROM programme_enrolments e WHERE e.teacher_id = $1", [teacher])).rows[0];
  assert.ok(rtt, "a teacher is enrolled in RTT by the database");
  const other = await x.f.row("assignments", { programme_id: rtt.programme_id, cohort_id: rtt.cohort_id, title: `RTT task ${x.t}`, kind: "reflection" });
  const { myTasks } = await import("../../apps/web/src/lib/programmes/assignments.ts");
  assert.ok((await myTasks(drizzle(pg) as never, me.user)).some((e) => e.tasks.some((k) => k.assignmentId === other)), "the website lists it");
  const both = await boot(await tokenOf(me));
  assert.deepEqual([both.enrolments.map((e) => e.id), both.tasks.some((k) => k.id === other)], [[me.enrolment], false]);
});

test("bootstrap says what the website's own functions say", { skip }, async () => {
  const w = await x.workbook("submit");
  const me = await x.person("same");
  await x.start(me, w);
  await x.draft(me, w, answersOf("Same"), { revision: 1 });
  const { workbookHome, activityState } = await import("../../apps/web/src/lib/workbook/state.ts");
  const db = drizzle(pg);
  const home = await workbookHome(db, me.user);
  const b = await boot(await tokenOf(me));
  const listed = home.enrolments.flatMap((e) => e.modules.flatMap((m) => m.activities.map((a) => [a.activityId, a.state, a.done, a.progress])));
  assert.deepEqual(b.enrolments.flatMap((e) => e.workbook!.modules.flatMap((m) => m.activities.map((a) => [a.id, a.state, a.done, a.progress]))), listed);
  const page = (await activityState(db, me.user, w.activity))!;
  const work = activityOf(b, w.activity)!.work!;
  assert.deepEqual([work.attempt, work.revision, work.answers, work.parts], [page.attempt, page.revision, page.answers, page.parts]);
});

test("how long the phone may work without contact comes from APP_OFFLINE_DAYS", { skip }, async () => {
  const token = await tokenOf(await x.person("days"));
  const was = process.env.APP_OFFLINE_DAYS;
  try {
    for (const [value, days] of [["3", 3], ["0", 14], ["61", 14], ["-1", 14], ["2.5", 14], ["soon", 14], ["", 14]] as const) {
      process.env.APP_OFFLINE_DAYS = value;
      const b = await boot(token);
      assert.equal(Date.parse(b.offlineUntil) - Date.parse(b.serverTime), days * 86_400_000, `APP_OFFLINE_DAYS=${value}`);
    }
  } finally {
    if (was === undefined) delete process.env.APP_OFFLINE_DAYS;
    else process.env.APP_OFFLINE_DAYS = was;
  }
});

test("a version is kept by its hash, and access is asked again every time", { skip }, async () => {
  const clip = await video();
  const w = await x.workbook("submit", { media: [clip.id] });
  const me = await x.person("hash");
  const token = await tokenOf(me);
  const hashNow = async () => activityOf(await boot(token), w.activity)!.version!.hash;
  const get = (h?: string) => phone.version(token, w.version, h === undefined ? {} : { headers: { "if-none-match": h } });

  const first = await get();
  assert.equal(first.status, 200);
  assert.equal(first.body.id, w.version);
  assert.deepEqual(first.body.definition, definition([clip.id]));
  assert.deepEqual(Object.keys(first.body.media[0]!).sort(), ["attribution", "available", "captions", "chapters", "id", "kind", "licence", "offlineAllowed", "title", "transcript"], "no id of the video or file behind it");
  assert.equal(first.body.hash, await hashNow(), "bootstrap names the same hash");
  const etag = first.headers.get("etag")!;
  assert.equal(etag, `"${first.body.hash}"`);
  assert.deepEqual([first.headers.get("cache-control"), first.headers.get("vary")], ["private, no-cache", "Authorization"]);
  for (const h of [etag, `W/${etag}`, `"x", ${etag}`]) {
    const r = await get(h);
    assert.deepEqual([r.status, r.raw, r.headers.get("etag")], [304, "", etag], h);
  }
  assert.equal((await get('"other"')).status, 200);

  // Everything that changes the answer changes the hash, in bootstrap too.
  const seen = new Set([first.body.hash]);
  const changes: [string, () => Promise<unknown>][] = [
    ["new captions", () => pg.query(`UPDATE learning_media SET captions = '{"en":[{"start":0,"end":1,"text":"New"}]}', updated_at = clock_timestamp() WHERE id = $1`, [clip.id])],
    ["may be kept offline", () => pg.query("UPDATE learning_media SET offline_allowed = true WHERE id = $1", [clip.id])],
    ["rights withdrawn", () => pg.query("UPDATE learning_media SET rights_status = 'withdrawn', withdrawn_at = now(), withdrawn_reason = 'Invented', offline_allowed = false WHERE id = $1", [clip.id])],
  ];
  for (const [label, change] of changes) {
    const before = await get();
    await change();
    const after = await phone.version(token, w.version, { headers: { "if-none-match": before.headers.get("etag")! } });
    assert.equal(after.status, 200, `${label}: not "unchanged"`);
    assert.ok(!seen.has(after.body.hash), `${label}: a new hash`);
    assert.equal(after.body.hash, await hashNow(), `${label}: bootstrap agrees`);
    seen.add(after.body.hash);
  }
  const last = (await get()).body.media[0]!;
  assert.equal(last.available, false);

  await p.pg.query("DELETE FROM programme_enrolments WHERE id = $1", [me.enrolment]);
  const lost = await get([...seen].map((h) => `"${h}"`).join(", "));
  assert.deepEqual([lost.status, lost.error], [404, "not_found"], "the right hash does not stand in for access");
});

test("a reading whose rights ended comes without its text, and its hash is new", { skip }, async () => {
  const text = await x.media();
  const activity = await x.activity("confirm");
  const reading = {
    schema: 1, title: { en: "Invented reading" }, purpose: { en: "Invented purpose." },
    parts: [{ id: "only", title: { en: "Only" }, blocks: [{ id: "read", type: "reading", title: { en: "Reading" }, mediaId: text, sections: [{ paragraphs: [{ en: "LENDED text" }] }] }] }],
  };
  const version = await x.version(activity, { media: [text], definition: reading });
  await x.release(activity, version, "confirm");
  const token = await tokenOf(await x.person("reading"));
  const before = await phone.version(token, version);
  assert.ok(before.raw.includes("LENDED text"));
  await pg.query("UPDATE learning_media SET rights_status = 'withdrawn', withdrawn_at = now(), withdrawn_reason = 'Invented' WHERE id = $1", [text]);
  const after = await phone.version(token, version, { headers: { "if-none-match": before.headers.get("etag")! } });
  assert.equal(after.status, 200);
  assert.ok(!after.raw.includes("LENDED text"));
});

test("once withdrawn she is given her own work and the questions, not the content; a hash of its own", { skip }, async () => {
  const clip = await video({ offline_allowed: true });
  const w = await x.workbook("submit", { media: [clip.id] });
  const me = await x.person("own");
  const token = await tokenOf(me);
  await x.start(me, w);
  await x.draft(me, w, answersOf("Kept answer"));
  const before = await phone.version(token, w.version);
  await x.setStatus(me, "withdrawn");
  const after = await phone.version(token, w.version, { headers: { "if-none-match": before.headers.get("etag")! } });
  assert.equal(after.status, 200);
  assert.ok(!after.raw.includes("Invented introduction"));
  assert.deepEqual(after.body.media, []);
  const b = await boot(token);
  const a = activityOf(b, w.activity)!;
  assert.deepEqual([a.mode, a.work!.answers.why, a.version!.hash, b.media], ["own", "Kept answer", after.body.hash, []], "no media to keep any more");
  assert.equal(b.enrolments[0]!.workbook!.current, false);
  await pg.query("UPDATE learning_media SET offline_allowed = false WHERE id = $1", [clip.id]);
  assert.equal((await phone.download(token, clip.id)).error, "not_found", "nor is she told anything about the video");
});

test("a download: rights first, then the offline permission, then whether there is a file", { skip }, async () => {
  const clip = await video({ rights_status: "pending" });
  const text = await x.media({ offline_allowed: true });
  const w = await x.workbook("submit", { media: [clip.id, text] });
  const token = await tokenOf(await x.person("download"));
  const ask = async (id = clip.id) => {
    const r = await phone.download(token, id);
    return `${r.status} ${r.error}`;
  };
  assert.equal(await ask(), "403 not_approved");
  await pg.query("UPDATE learning_media SET rights_status = 'approved' WHERE id = $1", [clip.id]);
  assert.equal(await ask(), "403 offline_not_allowed");
  await pg.query("UPDATE learning_media SET offline_allowed = true WHERE id = $1", [clip.id]);
  assert.equal(await ask(), "409 not_ready");
  assert.equal(await ask(text), "404 not_found", "a text comes with its activity: there is no file of it");
  await pg.query("UPDATE video_submissions SET source = 'whatsapp' WHERE id = $1", [clip.video]);
  assert.equal(await ask(), "404 not_found", "not a video that may be learning material: the website plays it to nobody either");
  await pg.query("UPDATE video_submissions SET source = 'direct' WHERE id = $1", [clip.video]);
  await x.stop(w);
  assert.equal(await ask(), "409 not_ready", "a stopped activity she had open is still hers to read");
  await pg.query("UPDATE learning_media SET rights_status = 'withdrawn', withdrawn_at = now(), withdrawn_reason = 'Invented', offline_allowed = false WHERE id = $1", [clip.id]);
  assert.equal(await ask(), "403 withdrawn");
});

test("nothing of another person's is in any answer, or in the log", { skip }, async () => {
  const w = await x.workbook("approve");
  const [me, she] = [await x.person("reader"), await x.person("neighbour", { profile: { phone: "9000000001" } })];
  await x.start(she, w);
  await x.draft(she, w, answersOf("NEIGHBOUR answer"));
  await x.note(she, w, "NEIGHBOUR note");
  await x.savedCopy(she, w, { why: "NEIGHBOUR older answer" });
  await x.note(me, w, "MY note");
  await x.savedCopy(me, w, { why: "MY older answer" });
  const token = await tokenOf(me);
  const answers: string[] = [];
  const since = (await pg.query("SELECT now() AS at")).rows[0].at as Date;
  const said = await consoleOf(async () => {
    answers.push((await phone.bootstrap(token)).raw, (await phone.version(token, w.version)).raw);
  });
  const all = answers.join(" ");
  for (const secret of ["NEIGHBOUR", she.user, she.participant, she.enrolment, she.name, "9000000001"]) assert.ok(!all.includes(secret), secret);
  assert.ok(all.includes("MY note"));
  assert.ok(!all.includes("MY older answer"), "saved copies come with the sync (WP 3.2)");
  assert.equal(said, "");
  const { rows } = await pg.query("SELECT count(*)::int AS n FROM audit_log a WHERE created_at >= $1 AND row_to_json(a)::text ~ '(NEIGHBOUR|MY note|MY older)'", [since]);
  assert.equal(rows[0].n, 0);
});

test("a new login of the same participant sees the draft, not the notes of the old one", { skip }, async () => {
  const w = await x.workbook("submit");
  const me = await x.person("before");
  await x.start(me, w);
  await x.draft(me, w, answersOf("DRAFT of the enrolment"));
  await x.note(me, w, "NOTE of the old login");
  const next = await x.f.user("member", "after");
  const give = "UPDATE ascend_participants SET user_id = $2 WHERE id = $1";
  // Her login is fixed once she has worked with it (D2): the database refuses another one.
  await assert.rejects(pg.query(give, [me.participant, next]), { constraint: "ascend_login_fixed" });
  // Data from before that rule: a login that replaced the first one still inherits no note.
  await beforeTheRule(pg, give, [me.participant, next]);
  const { raw } = await phone.bootstrap((await p.signedIn(next)).accessToken);
  assert.ok(raw.includes("DRAFT of the enrolment"));
  assert.ok(!raw.includes("NOTE of the old login"));
  await beforeTheRule(pg, give, [me.participant, me.user]);
});

test("each route has its limit, for each person", { skip }, async () => {
  const w = await x.workbook("submit");
  const [me, other] = [await x.person("limit"), await x.person("limit2")];
  const token = await tokenOf(me);
  const clip = await video();
  for (const [bucket, limit, call] of [
    ["app-bootstrap", 30, () => phone.bootstrap(token)],
    ["app-version", 120, () => phone.version(token, w.version)],
    ["app-download", 30, () => phone.download(token, clip.id)],
  ] as const) {
    assert.notEqual((await call()).status, 429);
    await pg.query("UPDATE rate_limits SET count = $2 WHERE key = $1", [`${bucket}:${me.user}`, limit]);
    const r = await call();
    assert.deepEqual([r.status, r.error], [429, "rate_limited"], bucket);
    assert.ok(Number(r.headers.get("retry-after")) > 0);
  }
  assert.equal((await phone.bootstrap(await tokenOf(other))).status, 200);
});

test("the database goes away in the middle: 503, and the log has the reason without the query's values", { skip }, async () => {
  const token = await tokenOf(await x.person("away"));
  const { db } = webRequire("@gml/db") as { db: { transaction: unknown } };
  const was = db.transaction;
  db.transaction = () => Promise.reject(new Error("Failed query: SELECT 1\nparams: A-VALUE", { cause: new Error("connection ended") }));
  const got: string[] = [];
  const said = await consoleOf(async () => {
    for (const r of [await phone.bootstrap(token), await phone.version(token, x.module), await phone.download(token, x.module)]) got.push(`${r.status} ${r.error}`);
  }).finally(() => (db.transaction = was));
  assert.deepEqual(got, Array(3).fill("503 unavailable"));
  assert.equal(said.match(/connection ended/g)?.length, 3);
  assert.ok(!said.includes("A-VALUE"));
});

test("an activity that cannot be read is a 503, bootstrap leaves it out, and the log names no one's text", { skip }, async () => {
  const w = await x.workbook("submit");
  const me = await x.person("fails");
  const token = await tokenOf(me);
  await x.note(me, w, "PRIVATE note");
  // An unreadable version: the whole activity is refused, bootstrap leaves it out.
  await pg.query("SET session_replication_role = replica");
  await pg.query(`UPDATE workbook_activity_versions SET definition = '{"schema":9}' WHERE id = $1`, [w.version]);
  await pg.query("RESET session_replication_role");
  let status = 0;
  const said = await consoleOf(async () => {
    status = (await phone.version(token, w.version)).status;
    const b = await boot(token);
    assert.equal(activityOf(b, w.activity), undefined);
  });
  assert.equal(status, 503);
  assert.match(said, /\[app-api\] versions/);
  assert.ok(!said.includes("PRIVATE"));
});

test("the files on her draft come with the activity: hers, not a removed one, none once sent back", { skip }, async () => {
  const activity = await x.activity("approve");
  const withUpload = definition();
  withUpload.parts[1]!.blocks.push({ id: "photo", type: "upload", label: { en: "Invented photo" } } as never);
  const version = await x.version(activity, { definition: withUpload });
  const w = { activity, version, cohort: x.cohort, policy: "approve" as const, ...(await x.release(activity, version, "approve")) };
  const [me, she] = [await x.person("filer"), await x.person("filer-next")];
  const attach = async (submission: string, name: string, more: Record<string, unknown> = {}) => {
    const id = await x.f.row("files", { bucket: "documents", object_key: `test/${x.t}/${++n}.pdf`, mime_type: "application/pdf", kind: "attachment", status: "stored", original_filename: name, size_bytes: 12, ...more });
    await pg.query("INSERT INTO assignment_submission_files (submission_id, file_id) VALUES ($1, $2)", [submission, id]);
    return { id, name, type: "application/pdf", size: 12 };
  };
  await x.start(me, w);
  await x.start(she, w);
  const mine = await x.draft(me, w);
  const first = await attach(mine, "invented first.pdf");
  await attach(mine, "invented removed.pdf", { deleted_at: daysFromNow(0) });
  const second = await attach(mine, "invented second.pdf");
  await attach(await x.draft(she, w), "NEIGHBOUR.pdf");

  const token = await tokenOf(me);
  const files = async () => activityOf(await boot(token), activity)!.work!.files;
  const read = await phone.bootstrap(token);
  assert.deepEqual(activityOf(read.body, activity)!.work!.files, [first, second]);
  assert.ok(!read.raw.includes("NEIGHBOUR"));
  const synced = await phone.sync(token, { deviceId: randomUUID(), sentAt: new Date().toISOString(), cursor: null, changes: [] });
  assert.deepEqual(synced.body.activities.find((a) => a.id === activity)!.work!.files, [first, second], "the sync says the same");

  await x.submit(me, mine);
  assert.deepEqual(await files(), [first, second], "sent: still hers to see");
  await pg.query("UPDATE assignment_submissions SET status = 'changes_requested', decided_at = now() WHERE id = $1", [mine]);
  assert.deepEqual(await files(), [], "the next attempt starts without them");
});
