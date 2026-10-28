// An inactive teachers or mentors record, and what the person still holds
// (spec 172, BQ-20, approved as AP-C; plan D.4, approved-rules area 1 C.4).
//
// Before: auth() locked the WHOLE login whenever the person's own teachers row
// (or, for a mentor, mentors row) was inactive, so deactivating an indigenous
// trainer's teachers row also cut her training duties.
//
// Now: while she holds a responsibility -- a programme role not revoked and
// not past its end (an indigenous trainer's certification not revoked or
// expired), live today or starting later, or an ASCEND participant profile
// that is active, in any enrolment status -- the login stays and only the
// teacher (mentor) surfaces close: auth() answers role "member" (her stored
// role, "mentor", would give her the programme-wide STAFF_ROLES view), and her
// lookups treat the inactive row as absent. With none left, the whole login is
// locked exactly as before. A member login is locked once every responsibility
// she held has ended; a new one, or one whose role starts later, stays open.
//
// Executed: the real apps/web/src/auth.ts, the real /teaching, /rtt, /repo and
// /training pages, /api/quickfind and the lookups behind them, the video APIs
// (/api/media/playlist/[id], /api/videos/[id]/status and /event) and
// lib/authz.ts's video list predicates and section gate, against
// ./_fake_gotrue.ts (whose access-token hook reads public.users as _post/004's
// does) and the test database. The menu and dashboard are in
// ui-nav-inactive-record.test.ts.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import type { SQL } from "drizzle-orm";
import { resetRequest, outcome, renderSync, closeAppDb } from "./_auth-harness.ts";
import { needsDatabase, DATABASE_URL, tag } from "./_harness.js";
import { fakeGoTrue, ensureAuthSessionsTable, type FakeGoTrue } from "./_fake_gotrue.ts";

const skip = needsDatabase();
const authModule = () => import("../../apps/web/src/auth.ts");
const visibility = () => import("../../apps/web/src/lib/visibility.ts");
const teachingPage = () => import("../../apps/web/src/app/(authenticated)/teaching/page.tsx");
const trainingPage = () => import("../../apps/web/src/app/(authenticated)/training/page.tsx");
const rttPage = () => import("../../apps/web/src/app/(authenticated)/rtt/page.tsx");
const repoTeacherPage = () => import("../../apps/web/src/app/(authenticated)/repo/teacher/[id]/page.tsx");
const repoTeachersPage = () => import("../../apps/web/src/app/(authenticated)/repo/teachers/page.tsx");
const programmesPage = () => import("../../apps/web/src/app/(authenticated)/programmes/page.tsx");
const quickfind = () => import("../../apps/web/src/app/api/quickfind/route.ts");
const playlistRoute = () => import("../../apps/web/src/app/api/media/playlist/[id]/route.ts");
const statusRoute = () => import("../../apps/web/src/app/api/videos/[id]/status/route.ts");
const eventRoute = () => import("../../apps/web/src/app/api/videos/[id]/event/route.ts");
const authz = () => import("../../apps/web/src/lib/authz.ts");

let pg: Client;
let fake: FakeGoTrue;
let restoreEnv: () => void;
const undo: Array<[string, unknown[]]> = [];
const IP = `198.18.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
const t = tag("bq20");

/** INSERT ... RETURNING id, registering the DELETE (children are removed first). */
async function row(table: string, values: Record<string, unknown>): Promise<string> {
  const keys = Object.keys(values);
  const { rows } = await pg.query(
    `INSERT INTO ${table} (${keys.map((k) => `"${k}"`).join(", ")}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id`,
    keys.map((k) => values[k]),
  );
  undo.push([`DELETE FROM ${table} WHERE id = $1`, [rows[0].id]]);
  return rows[0].id as string;
}

let programme: string;
let cohort: string;
let session: string;
let school: string;
// Another teacher's record, and a programme-wide RTT subject: what a deactivated login must not reach.
let colleague: string;
let subjectName: string;
let rttSubject: string;
const colleagueName = () => `Colleague ${t}`;
const COLLEAGUE_PHONE = "+919811100777";

before(async () => {
  if (skip) return;
  pg = new Client({ connectionString: DATABASE_URL });
  await pg.connect();
  await ensureAuthSessionsTable(pg);
  fake = await fakeGoTrue({
    sessionTable: pg,
    hook: async (id) => {
      const { rows } = await pg.query("SELECT role, active, deleted_at, name FROM users WHERE id = $1", [id]);
      const p = rows[0];
      if (!p) return { error: { http_code: 403, message: "No LMS profile for this account." } };
      if (!p.active || p.deleted_at) return { error: { http_code: 403, message: "This account is not active." } };
      return { role: p.role, name: p.name };
    },
  });
  restoreEnv = fake.install();

  const district = await row("districts", { name: `D ${t}`, code: t.slice(-12) });
  const zone = await row("zones", { district_id: district, name: `Z ${t}` });
  school = await row("schools", { zone_id: zone, name: `S ${t}`, code: `s${t.slice(-11)}` });
  programme = await row("programmes", { code: `T${t.slice(-22)}`, name: `P ${t}`, workflow: "tracking" });
  cohort = await row("cohorts", { programme_id: programme, code: "C1", label: `C1 ${t}` });
  colleague = await row("teachers", { school_id: school, full_name: colleagueName(), phone: COLLEAGUE_PHONE });
  const phase = await row("phases", { label: `P ${t}`.slice(0, 24), sequence: 3_000_000 + Math.floor(Math.random() * 1_000_000_000) });
  const term = await row("terms", { phase_id: phase, name: `Term ${t}`, sequence: 1 });
  subjectName = `Subject ${t}`;
  rttSubject = await row("rtt_subjects", { term_id: term, name: subjectName });
  session = await row("rtt_sessions", {
    programme_id: programme,
    cohort_id: cohort,
    sequence: 1,
    title: `Session ${t}`,
    scheduled_at: new Date(Date.now() + 86_400_000),
  });
});

after(async () => {
  if (skip) return;
  for (const [sql, params] of undo.reverse()) await pg.query(sql, params).catch((e: unknown) => console.warn(`[cleanup] ${sql}: ${String(e)}`));
  restoreEnv();
  await fake.close();
  await pg.end();
  await closeAppDb();
});

type Person = { id: string; email: string; password: string; teacher: string | null };

/** A login of `role` with the records asked for, signed in with its cookies in this test's jar. */
async function person(role: "teacher" | "mentor" | "member", records: { teacher?: boolean; mentor?: boolean } = {}): Promise<Person> {
  const email = `${role}.${randomUUID().slice(0, 8)}.${t}@example.test`;
  const id = await row("users", { id: randomUUID(), email, name: `P ${role}`, role });
  const p: Person = { id, email, password: `pw-${randomUUID()}`, teacher: null };
  fake.addUser({ id, email: p.email, password: p.password });
  if (records.teacher) p.teacher = await row("teachers", { school_id: school, full_name: `Teacher ${p.email}`, user_id: id });
  if (records.mentor) await row("mentors", { name: `Mentor ${p.email}`, user_id: id });
  resetRequest({ "x-real-ip": IP });
  const { signInWithPassword } = await authModule();
  assert.equal((await signInWithPassword(p.email, p.password)).error, null, "signed in while the record was active");
  return p;
}

/** The trainer's programme role (and a duty on the session): an indigenous trainer needs a live certification. */
async function indigenousTrainer(p: Person): Promise<string> {
  const cert = await row("certifications", { user_id: p.id, teacher_id: p.teacher, kind: "indigenous_trainer", certified_on: "2026-01-01" });
  const role = await row("programme_staff", { user_id: p.id, programme_id: programme, staff_role: "indigenous_trainer", certification_id: cert });
  await row("session_staff", { rtt_session_id: session, programme_staff_id: role, user_id: p.id, responsibility: "trainer" });
  return role;
}

/** A trainer's programme role and her duty on the session. */
async function trainer(p: Person): Promise<string> {
  const role = await row("programme_staff", { user_id: p.id, programme_id: programme, staff_role: "trainer" });
  await row("session_staff", { rtt_session_id: session, programme_staff_id: role, user_id: p.id, responsibility: "trainer" });
  return role;
}

/** Her ASCEND participant profile, with an enrolment she has completed. */
async function completedParticipant(p: Person): Promise<string> {
  const participant = await row("ascend_participants", { full_name: `Participant ${t}`, institution_kind: "na", user_id: p.id });
  const enrolment = await row("programme_enrolments", { programme_id: programme, cohort_id: cohort, ascend_participant_id: participant });
  await pg.query("UPDATE programme_enrolments SET status = 'completed', ended_on = current_date WHERE id = $1", [enrolment]);
  return participant;
}

const revoke = (staffRole: string) => pg.query("UPDATE programme_staff SET revoked_at = now(), revoke_reason = 't' WHERE id = $1", [staffRole]);
const isoDay = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

/** A training observer's duty on the session (a mentor's programme role). */
async function observerDuty(p: Person): Promise<void> {
  const role = await row("programme_staff", { user_id: p.id, programme_id: programme, staff_role: "training_observer" });
  await row("session_staff", { rtt_session_id: session, programme_staff_id: role, user_id: p.id, responsibility: "training_observer" });
}

const signInAgain = async (p: Person) => {
  resetRequest({ "x-real-ip": IP });
  return (await (await authModule()).signInWithPassword(p.email, p.password)).error;
};

const rendered = (run: () => Promise<unknown>) => outcome(async () => renderSync(await run()));
const html = (o: Awaited<ReturnType<typeof outcome>>): string => {
  assert.equal(o.kind, "returned", JSON.stringify(o));
  return String((o as { value: unknown }).value);
};
const forbidden = { kind: "redirect", location: "/forbidden" };

/** Her colleague's /repo page, the teachers directory and the RTT hub, as the real pages answer her now. */
async function colleaguePage() {
  const page = await repoTeacherPage();
  return rendered(() => page.default({ params: Promise.resolve({ id: colleague }) }));
}
async function directory() {
  const page = await repoTeachersPage();
  return rendered(() => page.default({ searchParams: Promise.resolve({ q: "Colleague" }) }));
}
async function rttHub() {
  const page = await rttPage();
  return rendered(() => page.default({ searchParams: Promise.resolve({}) }));
}
/** The teachers /api/quickfind returns for the colleague's name. */
async function quickFindTeachers(): Promise<string[]> {
  const res = await (await quickfind()).GET(new Request(`http://localhost/api/quickfind?q=${encodeURIComponent(colleagueName())}`));
  assert.equal(res.status, 200);
  const body = (await res.json()) as { results: Array<{ kind: string; label: string }> };
  return body.results.filter((r) => r.kind === "teacher").map((r) => r.label);
}

test("an indigenous trainer whose teachers row is deactivated keeps /training and loses /teaching, /rtt and a colleague's record on her next request", { skip }, async () => {
  const { auth } = await authModule();
  const { teacherIdFor, actorFrom } = await visibility();
  const p = await person("teacher", { teacher: true });
  const staffRole = await indigenousTrainer(p);

  assert.equal((await auth())?.user.recordInactive, undefined, "an active record is no flag");
  const teaching = await teachingPage();
  const hub = await outcome(async () => teaching.default());
  assert.equal(hub.kind, "returned", "an active teacher gets her hub");
  assert.match(html(await rttHub()), new RegExp(subjectName), "and her RTT subjects");
  assert.deepEqual(await colleaguePage(), { kind: "notFound" }, "a teacher never opens a colleague's record");

  await pg.query("UPDATE teachers SET active = false WHERE id = $1", [p.teacher]);

  const now = await auth();
  assert.equal(now?.user.role, "member", "the token still says teacher; every page and API reads auth()");
  assert.equal(now?.user.recordInactive, true);
  assert.equal(await teacherIdFor((await import("../../packages/db/src/client.ts")).db as never, actorFrom(now)!), null, "no teacher record for her lookups");
  assert.deepEqual(await outcome(async () => teaching.default()), forbidden, "no /teaching");
  assert.doesNotMatch(html(await rttHub()), new RegExp(subjectName), "no RTT content");
  assert.deepEqual(await colleaguePage(), forbidden, "no /repo");

  const training = await trainingPage();
  const workspace = await outcome(async () => renderSync(await training.default()));
  assert.equal(workspace.kind, "returned", JSON.stringify(workspace));
  assert.match(String((workspace as { value: unknown }).value), new RegExp(`Session ${t}`), "/training still lists her duty");
  assert.equal(await signInAgain(p), null, "and she can sign in again");

  // Her programme role ends: nothing is left, so the whole login is locked.
  await pg.query("UPDATE programme_staff SET revoked_at = now(), revoke_reason = 't' WHERE id = $1", [staffRole]);
  assert.equal(await auth(), null, "locked out on the next request");
  assert.equal((await outcome(async () => training.default())).kind, "redirect");
  assert.equal(await signInAgain(p), "inactive");

  // Reactivating the record restores everything.
  await pg.query("UPDATE teachers SET active = true WHERE id = $1", [p.teacher]);
  assert.equal(await signInAgain(p), null);
  assert.equal((await auth())?.user.recordInactive, undefined);
});

test("a programme role past its end date is no grant", { skip }, async () => {
  const { auth } = await authModule();
  const p = await person("teacher", { teacher: true });
  await row("programme_staff", { user_id: p.id, programme_id: programme, staff_role: "trainer", valid_from: "2026-01-01", valid_to: "2026-01-31" });
  await pg.query("UPDATE teachers SET active = false WHERE id = $1", [p.teacher]);
  assert.equal(await auth(), null);
  assert.equal(await signInAgain(p), "inactive");
});

test("a trainer whose teachers row is deactivated keeps /training and her sign-in, and loses /teaching, /rtt and a colleague's record", { skip }, async () => {
  const { auth } = await authModule();
  const p = await person("teacher", { teacher: true });
  await trainer(p);
  await pg.query("UPDATE teachers SET active = false WHERE id = $1", [p.teacher]);

  const now = await auth();
  assert.deepEqual([now?.user.role, now?.user.recordInactive], ["member", true]);
  assert.deepEqual(await outcome(async () => (await teachingPage()).default()), forbidden, "no /teaching");
  assert.doesNotMatch(html(await rttHub()), new RegExp(subjectName), "no RTT content");
  assert.deepEqual(await colleaguePage(), forbidden, "no colleague's record");
  assert.match(html(await rendered(async () => (await trainingPage()).default())), new RegExp(`Session ${t}`), "/training lists her duty");
  assert.equal(await signInAgain(p), null, "she can sign in");
});

/** A queued video submission by `by` (no transcode yet, so a playlist request that passes authorization answers 409). */
async function upload(by: string, contextType: string, contextId: string | null, extra: Record<string, unknown> = {}): Promise<string> {
  const file = await row("files", {
    bucket: "videos-original",
    object_key: `test/${t}/${randomUUID()}.mp4`,
    mime_type: "video/mp4",
    kind: "video_original",
    status: "stored",
    owner_user_id: by,
    original_filename: "lesson.mp4",
  });
  return row("video_submissions", { file_id: file, source: "direct", status: "queued", context_type: contextType, context_id: contextId, submitted_by_user_id: by, ...extra });
}

/**
 * What the real video APIs answer the signed-in login for one video: [the HLS playlist, the status poll, a play
 * event]. notFound() is thrown control flow in a route handler; Next turns it into a 404.
 */
async function videoApis(id: string): Promise<number[]> {
  const answer = async (call: () => Promise<Response>): Promise<number> => {
    try {
      return (await call()).status;
    } catch (err) {
      const digest = (err as { digest?: unknown } | null)?.digest;
      if (typeof digest === "string" && digest.startsWith("NEXT_HTTP_ERROR_FALLBACK;404")) return 404;
      throw err;
    }
  };
  const ctx = () => ({ params: Promise.resolve({ id }) });
  return [
    await answer(async () => (await playlistRoute()).GET(new Request(`http://localhost/api/media/playlist/${id}`), ctx())),
    await answer(async () => (await statusRoute()).GET(new Request(`http://localhost/api/videos/${id}/status`), ctx())),
    await answer(async () =>
      (await eventRoute()).POST(
        new Request(`http://localhost/api/videos/${id}/event`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ kind: "play", t: 1 }),
        }),
        ctx(),
      ),
    ),
  ];
}

/** Which of `ids` the predicates admit, as one query over video_submissions. */
async function admitted(ids: string[], ...predicates: Array<SQL | undefined>): Promise<string[]> {
  const { db } = await import("@gml/db");
  const { videoSubmissions } = await import("@gml/db/schema");
  const { and, inArray } = await import("drizzle-orm");
  const where = and(...predicates, inArray(videoSubmissions.id, ids));
  return (await db.select({ id: videoSubmissions.id }).from(videoSubmissions).where(where)).map((r) => r.id).sort();
}

/** Which of `ids` the /videos library lists for the signed-in login: its two predicates, ANDed as the page does. */
async function library(ids: string[]): Promise<string[]> {
  const { videoVisibilityFilter, lockedVideoScope } = await authz();
  const actor = (await visibility()).actorFrom(await (await authModule()).auth())!;
  return admitted(ids, await videoVisibilityFilter(actor), await lockedVideoScope(actor));
}

/** Which of `ids` the locked-section scope alone lets through for the signed-in login (she holds no section password). */
async function outsideLockedSections(ids: string[]): Promise<string[]> {
  const actor = (await visibility()).actorFrom(await (await authModule()).auth())!;
  return admitted(ids, await (await authz()).lockedVideoScope(actor));
}

const passes = [409, 200, 204]; // authorised: a queued video is not_ready, its status is served, the play event recorded
const hidden = [404, 404, 404];

// THE UPLOADER RULE for a kept login (gate-9 finding identity#0, lib/authz.ts uploaderKeeps). Every page that uploads
// or shows a video admits the legacy roles only (area 1 C.3: a kept login gets 403 on /videos, /uploads, /observation,
// /mentorship), so everything she uploaded there closes with her record, the clips she filed as `generic` included.
// The one video the plan leaves a member is the WhatsApp clip she sends, credited to her and attached to nothing
// (decisions.md BQ-20; area 1 C.2). The video APIs are outside the proxy, so these call them directly.
test("a teacher kept by a trainer role loses every video she uploaded as a teacher, a generic one included; a WhatsApp clip credited to her stays hers", { skip }, async () => {
  const { auth } = await authModule();
  const { actorFrom } = await visibility();
  const p = await person("teacher", { teacher: true });
  const staffRole = await trainer(p);

  // Her teacher-era uploads: one attached to each kind of record of hers (an observation cycle about her, one of her
  // classroom sessions, her mentee quarterly video on her pairing, a teach-back of an RTT subject), and a lesson
  // recording attached to nothing, as the /videos Upload button (UploadModal) and /uploads file one.
  const cycle = await row("observation_cycles", { code: `${t}-KV`, teacher_id: p.teacher, kind: "evaluative" });
  const subject = await row("subjects", { name: `Subj ${t}`, code: `S${t.slice(-8).toUpperCase()}` });
  const klass = await row("classes", { school_id: school, grade: 5, stage: "primary" });
  const lesson = await row("sessions", { school_id: school, class_id: klass, subject_id: subject, teacher_id: p.teacher, scheduled_date: "2026-10-05", topic: `Lesson ${t}` });
  const mentor = await row("mentors", { name: `Mentor ${t}` });
  const pairing = await row("mentor_pairings", { mentor_id: mentor, teacher_id: p.teacher, status: "active", started_at: new Date() });
  const own = {
    observation_cycle: await upload(p.id, "observation_cycle", cycle),
    classroom_session: await upload(p.id, "classroom_session", lesson),
    mentee_quarterly: await upload(p.id, "mentee_quarterly", pairing, { context_quarter: 1 }),
    teach_back: await upload(p.id, "teach_back", rttSubject),
    generic: await upload(p.id, "generic", null),
  };
  const mine = Object.values(own);
  // Another teacher's clip, on a cycle about a colleague.
  const other = await row("users", { id: randomUUID(), email: `other.${randomUUID().slice(0, 8)}.${t}@example.test`, name: "Other teacher", role: "teacher" });
  const theirs = await upload(other, "observation_cycle", await row("observation_cycles", { code: `${t}-KO`, teacher_id: colleague, kind: "evaluative" }));

  // Active, she reaches every upload of hers (the uploader needs no section password), never a colleague's.
  assert.equal((await auth())?.user.role, "teacher");
  for (const [context, id] of Object.entries(own)) assert.deepEqual(await videoApis(id), passes, `an active teacher reaches her own ${context} upload`);
  assert.deepEqual(await videoApis(theirs), hidden, "not another teacher's clip");
  assert.deepEqual(await library([...mine, theirs]), [...mine].sort(), "her library lists all five");
  assert.deepEqual(await outsideLockedSections([...mine, theirs]), [...mine].sort(), "her own uploads pass the locked sections");

  // Her teachers row is deactivated; the trainer role keeps the login as a member.
  await pg.query("UPDATE teachers SET active = false WHERE id = $1", [p.teacher]);
  const now = await auth();
  assert.deepEqual([now?.user.role, now?.user.recordInactive], ["member", true]);
  for (const [context, id] of Object.entries(own)) {
    assert.deepEqual(await videoApis(id), hidden, `a kept login no longer reaches her ${context} upload (AP-C: the teacher surfaces close)`);
  }
  assert.deepEqual(await videoApis(theirs), hidden, "another teacher's clip stays hidden");

  // What a kept login still sends: a WhatsApp clip, which the webhook credits to her and attaches to nothing
  // (resolveSender gives her role member; whatsapp-sender.test.ts). Generic, admin-and-sender: hers to open.
  const clip = await upload(p.id, "generic", null, { source: "whatsapp", whatsapp_message_id: `wamid.${t}`, whatsapp_from: "919811100778" });
  assert.deepEqual(await videoApis(clip), passes, "the WhatsApp clip credited to her answers as before");
  assert.deepEqual(await library([...mine, clip, theirs]), [clip], "the library agrees with the single-video check");
  assert.deepEqual(
    await outsideLockedSections([...mine, clip, theirs]),
    [own.classroom_session, own.teach_back, own.generic, clip].sort(),
    "her observation and mentorship uploads stay behind their sections (classroom, teach-back and generic videos have none)",
  );
  const { videoGateRequired } = await authz();
  assert.equal(
    await videoGateRequired(actorFrom(now)!, { contextType: "observation_cycle", source: "direct", submittedByUserId: p.id }),
    "observation",
    "being the uploader no longer waives a gated section for her",
  );

  // Her trainer role ends too: the login is locked, and every video API answers 401.
  await revoke(staffRole);
  assert.equal(await auth(), null);
  for (const id of [...mine, clip, theirs]) assert.deepEqual(await videoApis(id), [401, 401, 401], "a locked login");
});

test("a mentor kept by a training-observer role loses the meeting recording and the teach-back she uploaded", { skip }, async () => {
  const { auth } = await authModule();
  const p = await person("mentor", { mentor: true });
  await observerDuty(p);
  const {
    rows: [record],
  } = await pg.query("SELECT id FROM mentors WHERE user_id = $1", [p.id]);
  const mentee = await row("teachers", { school_id: school, full_name: `Mentee ${t}` });
  const pairing = await row("mentor_pairings", { mentor_id: record.id, teacher_id: mentee, status: "active", started_at: new Date() });
  const meeting = await row("mentor_meetings", { pairing_id: pairing, scheduled_at: new Date() });
  const own = {
    mentor_meeting: await upload(p.id, "mentor_meeting", meeting),
    teach_back: await upload(p.id, "teach_back", rttSubject),
  };
  const mine = Object.values(own);

  // Active, with no section password: the uploader reaches both, and her library lists both.
  assert.equal((await auth())?.user.role, "mentor");
  for (const [context, id] of Object.entries(own)) assert.deepEqual(await videoApis(id), passes, `an active mentor reaches her own ${context} upload`);
  assert.deepEqual(await library(mine), [...mine].sort());

  await pg.query("UPDATE mentors SET active = false WHERE user_id = $1", [p.id]);
  const now = await auth();
  assert.deepEqual([now?.user.role, now?.user.recordInactive], ["member", true]);
  for (const [context, id] of Object.entries(own)) {
    assert.deepEqual(await videoApis(id), hidden, `a kept login no longer reaches her ${context} upload (AP-C: the mentor surfaces close)`);
  }
  assert.deepEqual(await library(mine), [], "and her library lists neither");
});

test("an indigenous trainer whose certification is revoked holds nothing: with her teachers row deactivated, the login is locked", { skip }, async () => {
  const { auth } = await authModule();
  const p = await person("teacher", { teacher: true });
  await indigenousTrainer(p);
  await pg.query("UPDATE teachers SET active = false WHERE id = $1", [p.teacher]);
  assert.equal((await auth())?.user.recordInactive, true, "kept while the certification stands");

  await pg.query("UPDATE certifications SET revoked_at = now(), revoke_reason = 't' WHERE user_id = $1", [p.id]);
  assert.equal(await auth(), null);
  assert.equal(await signInAgain(p), "inactive");
});

test("an active ASCEND profile is a grant in any enrolment status: a teacher who has completed keeps her login and My programmes; deactivating the profile locks it", { skip }, async () => {
  const { auth } = await authModule();
  const p = await person("teacher", { teacher: true });
  const participant = await completedParticipant(p);
  await pg.query("UPDATE teachers SET active = false WHERE id = $1", [p.teacher]);
  assert.equal((await auth())?.user.recordInactive, true);
  assert.match(html(await rendered(async () => (await programmesPage()).default())), /data-status="completed"[^>]*>Completed</, "My programmes shows her enrolment completed");
  assert.equal(await signInAgain(p), null);

  await pg.query("UPDATE ascend_participants SET active = false WHERE id = $1", [participant]);
  assert.equal(await auth(), null);
  assert.equal(await signInAgain(p), "inactive");
});

test("a member trainer is locked once her every role has ended; a new member, or one whose role starts next week, is not", { skip }, async () => {
  const { auth } = await authModule();
  const fresh = await person("member");
  assert.deepEqual([(await auth())?.user.role, (await auth())?.user.recordInactive], ["member", undefined], "a new login with no rows is open");

  const later = await row("programme_staff", { user_id: fresh.id, programme_id: programme, staff_role: "trainer", valid_from: isoDay(7) });
  assert.equal((await auth())?.user.role, "member", "a role starting next week keeps her open (onboarding)");
  assert.equal(await signInAgain(fresh), null);

  await revoke(later);
  assert.equal(await auth(), null, "her only role revoked: locked on the next request");
  assert.equal(await signInAgain(fresh), "inactive");

  const lapsed = await person("member");
  await row("programme_staff", { user_id: lapsed.id, programme_id: programme, staff_role: "trainer", valid_from: "2026-01-01", valid_to: "2026-01-31" });
  assert.equal(await auth(), null, "her only role is past its end date");
  assert.equal(await signInAgain(lapsed), "inactive");
});

test("a member participant who has completed stays open; deactivating her profile locks her", { skip }, async () => {
  const { auth } = await authModule();
  const p = await person("member");
  const participant = await completedParticipant(p);
  assert.equal((await auth())?.user.role, "member");
  assert.equal(await signInAgain(p), null);

  await pg.query("UPDATE ascend_participants SET active = false WHERE id = $1", [participant]);
  assert.equal(await auth(), null);
  assert.equal(await signInAgain(p), "inactive");
});

test("an active teacher whose ASCEND profile is deactivated keeps her login, but My programmes and its menu entry close", { skip }, async () => {
  const { auth } = await authModule();
  const { actorIsParticipant } = await import("../../apps/web/src/lib/guards.tsx");
  const p = await person("teacher", { teacher: true });
  const participant = await completedParticipant(p);
  assert.equal(await actorIsParticipant(p.id), true);
  assert.equal((await rendered(async () => (await programmesPage()).default())).kind, "returned");

  await pg.query("UPDATE ascend_participants SET active = false WHERE id = $1", [participant]);
  assert.equal((await auth())?.user.role, "teacher", "her teachers row still stands");
  assert.equal(await actorIsParticipant(p.id), false, "no My programmes entry");
  assert.deepEqual(await rendered(async () => (await programmesPage()).default()), { kind: "notFound" });
});

test("a teacher whose trainer role is revoked is still a teacher, and Training lists nothing", { skip }, async () => {
  const { auth } = await authModule();
  const p = await person("teacher", { teacher: true });
  const staffRole = await trainer(p);
  const workspace = async () => html(await rendered(async () => (await trainingPage()).default()));
  assert.match(await workspace(), new RegExp(`Session ${t}`));

  await revoke(staffRole);
  assert.deepEqual([(await auth())?.user.role, (await auth())?.user.recordInactive], ["teacher", undefined]);
  assert.doesNotMatch(await workspace(), new RegExp(`Session ${t}`), "her duty went with the role");
});

test("an open enrolment of a deactivated ASCEND participant profile is no grant", { skip }, async () => {
  const { auth } = await authModule();
  const p = await person("teacher", { teacher: true });
  const participant = await row("ascend_participants", { full_name: `Participant ${t}`, institution_kind: "na", user_id: p.id });
  await row("programme_enrolments", { programme_id: programme, cohort_id: cohort, ascend_participant_id: participant });
  await pg.query("UPDATE teachers SET active = false WHERE id = $1", [p.teacher]);
  assert.equal((await auth())?.user.recordInactive, true, "an active profile with an open enrolment holds the login");

  await pg.query("UPDATE ascend_participants SET active = false WHERE id = $1", [participant]);
  assert.equal(await auth(), null, "a deactivated profile does not");
  assert.equal(await signInAgain(p), "inactive");
});

test("a deactivated mentor with a live duty loses the mentor surfaces only; with none she is locked out (today's rule)", { skip }, async () => {
  const { auth } = await authModule();
  const { mentorIdFor, actorFrom } = await visibility();
  const { db } = await import("../../packages/db/src/client.ts");

  const bare = await person("mentor", { mentor: true });
  await pg.query("UPDATE mentors SET active = false WHERE user_id = $1", [bare.id]);
  assert.equal(await auth(), null, "no duties: the whole login is locked");
  assert.equal(await signInAgain(bare), "inactive");

  const busy = await person("mentor", { mentor: true });
  await row("programme_staff", { user_id: busy.id, programme_id: programme, staff_role: "training_observer" });
  await pg.query("UPDATE mentors SET active = false WHERE user_id = $1", [busy.id]);
  const now = await auth();
  assert.equal(now?.user.role, "member");
  assert.equal(now?.user.recordInactive, true);
  assert.equal(await mentorIdFor(db as never, actorFrom(now)!), null, "no mentor record for her lookups");
  assert.equal(await signInAgain(busy), null);
});

test("a deactivated mentor who keeps a duty gets no staff view: no colleague's phone, no directory, no quick-find, and /training still works", { skip }, async () => {
  const { auth } = await authModule();
  const p = await person("mentor", { mentor: true });
  await observerDuty(p);

  // Active, a mentor is STAFF_ROLES: the programme-wide view.
  assert.match(html(await colleaguePage()), /9811100777/, "her colleague's phone is on the page");
  assert.match(html(await directory()), new RegExp(colleagueName()));
  assert.deepEqual(await quickFindTeachers(), [colleagueName()]);

  await pg.query("UPDATE mentors SET active = false WHERE user_id = $1", [p.id]);

  const now = await auth();
  assert.equal(now?.user.role, "member", "not the stored role: mentor would keep the staff view");
  assert.equal(now?.user.recordInactive, true);
  assert.deepEqual(await colleaguePage(), forbidden, "no teacher's phone");
  assert.deepEqual(await directory(), forbidden, "no directory");
  assert.deepEqual(await quickFindTeachers(), [], "no teacher in quick-find");

  const workspace = await rendered(async () => (await trainingPage()).default());
  assert.match(html(workspace), new RegExp(`Session ${t}`), "/training still lists her duty");
});

test("a plain deactivated teacher, with no duty or enrolment, is locked out as before", { skip }, async () => {
  const { auth } = await authModule();
  const p = await person("teacher", { teacher: true });
  assert.equal((await auth())?.user.role, "teacher");
  await pg.query("UPDATE teachers SET active = false WHERE id = $1", [p.teacher]);
  assert.equal(await auth(), null);
  assert.equal(await signInAgain(p), "inactive");
});
