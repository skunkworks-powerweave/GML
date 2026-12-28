// RTT subjects and lessons on the phone (spec 174, F16 R2 and R3; F14 scenarios
// 8, 9 and 11), executed: the real routes with a bearer token, beside the real
// website pages with a cookie sign-in and the functions the pages call, on one
// database. All text is invented.

import { appProvider, closeAppDb, freshIp, phone, request, resetRequest, type Answer, type AppProvider } from "./_app-api.ts";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { needsDatabase } from "./_harness.js";
import { rttWorld, type RttUser, type RttWorld } from "./_rtt-world.js";
import { decodeEntities, render, withAppRouter } from "./_ui.js";
import { ASCEND } from "./_mel-world.js";
import type { RttHomeResponse, RttLessonResponse, RttSubjectResponse } from "../../packages/shared/src/api-contracts/app/rtt.ts";

const skip = needsDatabase();

type Person = { name: string; id: string; role: string; token: string; cookies: Record<string, string> };
type Subject = { id: string; lessons: string[] };

let p: AppProvider;
let w: RttWorld;
/** Taught everywhere; zone Z (district D); zone Y (district D2); retired. */
let wide: Subject, near: Subject, far: Subject, retired: Subject;
let near2: Subject;
let readingLink: string, readingPdf: string, quizSlug: string, sessionId: string, videoId: string, packageId: string;
let a: Person, b: Person, both: Person, admin: Person, outsider: Person;
let shownPeople: Person[];
const fileIds: string[] = [];
const ascend = { cohort: "", participants: [] as string[] };

const BODY = "# Invented heading\n\n**Bold** and <b>not markup</b>\n\n- one\n- two";

/** Signed in on a phone and in a browser. */
async function onBoth(name: string, u: RttUser): Promise<Person> {
  const account = await p.account(u.id);
  const r = await phone.signIn(account.email, account.password);
  assert.equal(r.status, 200, r.error);
  resetRequest({ "x-real-ip": freshIp() });
  const { signInWithPassword } = await import("../../apps/web/src/auth.ts");
  assert.equal((await signInWithPassword(account.email, account.password)).error, null);
  return { name, id: u.id, role: u.role, token: r.body.accessToken, cookies: { ...request.cookies } };
}

const one = async (q: string, v: unknown[]) => (await w.c.query(q, v)).rows[0].id as string;

async function enrolInAscend(userId: string) {
  const participant = await one(`INSERT INTO ascend_participants (full_name, institution_kind, user_id) VALUES ($1, 'na', $2) RETURNING id`, [`Invented ${w.T}`, userId]);
  ascend.participants.push(participant);
  await w.c.query(`INSERT INTO programme_enrolments (programme_id, cohort_id, ascend_participant_id) VALUES ($1, $2, $3)`, [ASCEND, ascend.cohort, participant]);
}

async function subject(name: string, opts: Parameters<RttWorld["subject"]>[0]): Promise<Subject> {
  const id = await w.subject({ ...opts, name: `${name} ${w.T}` });
  const m1 = await w.module(id, 1, "Planning");
  const m2 = await w.module(id, 2, "Practice");
  await w.module(id, 3, "Nothing yet");
  // Second module's lesson first, so that the order is not the order of insertion.
  const c = await w.lesson(m2, 1, `${name} gamma`);
  const l1 = await w.lesson(m1, 1, `${name} alpha`);
  const l2 = await w.lesson(m1, 2, `${name} beta`);
  return { id, lessons: [l1, l2, c] };
}

const tick = (userId: string, column: "rtt_lesson_id" | "rtt_reading_id", id: string) =>
  w.c.query(`INSERT INTO rtt_progress (user_id, ${column}) VALUES ($1, $2)`, [userId, id]);

before(async () => {
  if (skip) return;
  p = await appProvider();
  w = await rttWorld("apprtt");
  wide = await subject("Wide", {});
  near = await subject("Near", { zoneId: w.zoneId });
  near2 = await subject("Second zone", { zoneId: w.zone2Id });
  far = await subject("Far", { zoneId: w.zoneYId });
  retired = await subject("Retired", { active: false });

  await w.c.query(`UPDATE rtt_lessons SET body_md = $2 WHERE id = $1`, [wide.lessons[0], BODY]);
  readingLink = await w.reading(wide.id, 1, "Invented link");
  readingPdf = await one(`INSERT INTO rtt_readings (rtt_subject_id, sequence, title, file_key) VALUES ($1, 2, 'Invented PDF', $2) RETURNING id`, [
    wide.id,
    `rtt-readings/${randomUUID()}.pdf`,
  ]);
  const quiz = await w.quiz(wide.id, { maxAttempts: 2 });
  quizSlug = quiz.slug;
  await w.c.query(
    `INSERT INTO quiz_questions (quiz_id, sequence, prompt, options, correct_index, explanation) VALUES ($1, 1, 'ZQXPROMPT', '["a","b"]', 1, 'ZQXWHY')`,
    [quiz.id],
  );
  sessionId = await w.session(wide.id, { sequence: 1, title: "Invented webinar", link: "meet.example.test/abc", scheduledAt: new Date(Date.now() + 86_400_000) });
  const gone = await w.session(wide.id, { sequence: 2, title: "Cancelled webinar" });
  await w.c.query(`UPDATE rtt_sessions SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [gone]);
  await w.c.query(`INSERT INTO rtt_attendance (rtt_session_id, teacher_id, status) VALUES ($1, $2, 'late')`, [sessionId, w.teacherId]);

  const fileId = await one(`INSERT INTO files (bucket, object_key, mime_type, kind, status) VALUES ('videos-original', $1, 'video/mp4', 'video_original', 'stored') RETURNING id`, [
    `zqxkey/${w.T}`,
  ]);
  fileIds.push(fileId);
  videoId = await one(
    `INSERT INTO video_submissions (file_id, source, status, context_type, submitted_by_user_id, hls_master_key, poster_key, verified_at)
     VALUES ($1, 'direct', 'ready', 'generic', $2, 'zqxkey/index.m3u8', 'zqxkey/poster.jpg', now()) RETURNING id`,
    [fileId, w.admin.id],
  );
  await w.c.query(`UPDATE rtt_lessons SET video_id = $2 WHERE id = $1`, [wide.lessons[0], videoId]);

  const { insertPackage } = await import("../../apps/web/src/lib/scorm/store.ts");
  packageId = randomUUID();
  await insertPackage(drizzle(w.c) as never, {
    id: packageId,
    rttSubjectId: wide.id,
    title: `Invented package ${w.T}`,
    manifestIdentifier: "x",
    launchPath: "index.html",
    launchQuery: "",
    masteryScore: null,
    launchData: null,
    uploadedByUserId: w.admin.id,
    totalBytes: 1,
    files: [],
  } as never);

  const teacherB = (await w.addTeacher("Bee", w.zoneYId)).user;
  const teacherBoth = (await w.addTeacher("Both", w.zone2Id)).user;
  const member = await w.user("Outsider", "member");
  ascend.cohort = await one(`INSERT INTO cohorts (programme_id, code, label) VALUES ($1, $2, $3) RETURNING id`, [ASCEND, `r${w.T.slice(-10)}`, `Cohort ${w.T}`]);
  await enrolInAscend(teacherBoth.id);
  await enrolInAscend(member.id);

  a = await onBoth("teacher of district D", w.teacher);
  b = await onBoth("teacher of district D2", teacherB);
  both = await onBoth("teacher in both programmes", teacherBoth);
  admin = await onBoth("administrator", w.admin);
  outsider = await onBoth("no RTT", member);
  shownPeople = [a, b, both, admin];

  await tick(a.id, "rtt_lesson_id", wide.lessons[0]!);
  await tick(a.id, "rtt_lesson_id", wide.lessons[1]!);
  await tick(a.id, "rtt_reading_id", readingLink);
  await tick(b.id, "rtt_lesson_id", far.lessons[0]!);
});

after(async () => {
  if (skip) return;
  await w.c.query(`DELETE FROM programme_enrolments WHERE ascend_participant_id = ANY($1::uuid[])`, [ascend.participants]);
  await w.c.query(`DELETE FROM ascend_participants WHERE id = ANY($1::uuid[])`, [ascend.participants]);
  await w.c.query(`DELETE FROM cohorts WHERE id = $1`, [ascend.cohort]);
  await w.c.query(`UPDATE rtt_lessons SET video_id = NULL WHERE id = ANY($1::uuid[])`, [wide.lessons]);
  await w.c.query(`DELETE FROM video_submissions WHERE file_id = ANY($1::uuid[])`, [fileIds]);
  await w.c.query(`DELETE FROM files WHERE id = ANY($1::uuid[])`, [fileIds]);
  await w.cleanup();
  await p.close();
  await closeAppDb();
});

// ── the website and its functions ───────────────────────────────────────────

const PAGES = "../../apps/web/src/app/(authenticated)/rtt";

/** The page as this person's browser gets it, or null for its 404. */
async function page(who: Person, path: string, props: Record<string, unknown>): Promise<string | null> {
  resetRequest({ "x-real-ip": freshIp() });
  request.cookies = { ...who.cookies };
  const { default: Page } = await import(`${PAGES}/${path}`);
  try {
    return decodeEntities((await render(withAppRouter(await Page(props)))).replace(/<!-- -->/g, ""));
  } catch (e) {
    if (String((e as { digest?: unknown }).digest).startsWith("NEXT_HTTP_ERROR_FALLBACK;404")) return null;
    throw e;
  }
}
const subjectPage = (who: Person, id: string) => page(who, "subject/[id]/page.tsx", { params: Promise.resolve({ id }), searchParams: Promise.resolve({}) });
const lessonPage = (who: Person, id: string, lessonId: string) => page(who, "subject/[id]/lesson/[lessonId]/page.tsx", { params: Promise.resolve({ id, lessonId }) });

/** The tick forms of a page: item id and whether it shows as done (its button would undo it). */
const ticksOn = (html: string) => new Map([...html.matchAll(/name="itemId" value="([0-9a-f-]+)"\/>\s*<input type="hidden" name="done" value="(true|false)"/g)].map((m) => [m[1]!, m[2] === "false"]));
const linked = (html: string, pattern: RegExp) => [...new Set([...html.matchAll(pattern)].map((m) => m[1]!))];

const lib = async () => ({
  ...(await import("../../apps/web/src/lib/rtt/scope.ts")),
  ...(await import("../../apps/web/src/lib/rtt/progress.ts")),
  ...(await import("../../apps/web/src/lib/learning/progress.ts")),
});
const appDb = async () => (await import("@gml/db" as string)).db as never;

const ok = <T>(r: Answer<unknown>) => {
  assert.equal(r.status, 200, r.error);
  assert.equal(r.headers.get("cache-control"), "private, no-store");
  return r.body as T;
};
const home = async (who: Person) => ok<RttHomeResponse>(await phone.rtt(who.token));
const subjectOf = async (who: Person, id: string) => ok<RttSubjectResponse>(await phone.rttSubject(who.token, id));
const lessonOf = async (who: Person, id: string) => ok<RttLessonResponse>(await phone.rttLesson(who.token, id));
const said = (r: Answer<unknown>) => `${r.status} ${r.error}`;

// ── tests ───────────────────────────────────────────────────────────────────

test("home: the subjects, order, counts and next activity of the website's functions, for four people", { skip }, async () => {
  const { rttScope, progressBySubject, keptRttSubjects, nextActivity } = await lib();
  const db = await appDb();
  const mine = [wide.id, near.id, near2.id, far.id, retired.id];
  const expected = new Map([
    [a.id, [wide.id, near.id]],
    [b.id, [wide.id, far.id]],
    [both.id, [wide.id, near2.id]],
    [admin.id, mine],
  ]);
  for (const who of shownPeople) {
    const body = await home(who);
    const scope = await rttScope(db, { id: who.id, role: who.role });
    const rows = await progressBySubject(db, who.id, scope.subjectWhere);
    assert.deepEqual(body.subjects.map((s) => s.id), rows.map((r) => r.subjectId), `${who.name}: subjects and order`);
    assert.deepEqual(new Set(body.subjects.map((s) => s.id).filter((id) => mine.includes(id))), new Set(expected.get(who.id)), who.name);
    const hub = await page(who, "page.tsx", { searchParams: Promise.resolve({}) });
    // Open quizzes link to their subject too, so compare as sets.
    assert.deepEqual(new Set(linked(hub!, /href="\/rtt\/subject\/([0-9a-f-]{36})"/g)), new Set(body.subjects.map((s) => s.id)), `${who.name}: the hub page`);
    const kept = new Set(scope.teacherId ? (await keptRttSubjects(db, scope.teacherId)).map((s) => s.id) : []);
    for (const [i, s] of body.subjects.entries()) {
      const { subjectId: _, subjectName, termName, phaseLabel, ...counts } = rows[i]!;
      assert.deepEqual([s.name, s.term, s.phase, s.kept], [subjectName, termName, phaseLabel, kept.has(s.id)], `${who.name}: ${subjectName}`);
      assert.deepEqual(s.progress, scope.isStaff ? null : counts, `${who.name}: counts of ${subjectName}`);
      assert.equal(s.active, s.id !== retired.id);
    }
    const next = await nextActivity(db, { id: who.id, role: who.role });
    if (next === null || next === "done") assert.equal(body.next, next, who.name);
    else {
      const { href, ...rest } = next;
      assert.deepEqual(body.next, { ...rest, ref: next.kind === "reading" ? null : href.split("/").pop() }, who.name);
    }
  }
  // Scenario 9's second half: "Continue" is the lesson after her ticks, as on the website.
  assert.deepEqual((await home(a)).next, { kind: "lesson", subjectId: wide.id, subjectName: `Wide ${w.T}`, title: "Wide gamma", ref: wide.lessons[2] });
  assert.equal((await home(admin)).next, null);
});

test("subject: shown exactly when the page shows it, with its order, ticks and counts", { skip }, async () => {
  for (const who of shownPeople) {
    for (const s of [wide, near, near2, far, retired]) {
      const label = `${who.name}, ${s.id}`;
      const html = await subjectPage(who, s.id);
      const r = await phone.rttSubject(who.token, s.id);
      if (html === null) {
        assert.equal(said(r), "404 not_found", label);
        continue;
      }
      const body = ok<RttSubjectResponse>(r);
      const lessons = body.modules.flatMap((m) => m.lessons);
      assert.deepEqual(body.modules.map((m) => m.title), ["Planning", "Practice", "Nothing yet"], label);
      assert.deepEqual(lessons.map((l) => l.id), s.lessons, label);
      assert.deepEqual(lessons.map((l) => l.id), linked(html, new RegExp(`/rtt/subject/${s.id}/lesson/([0-9a-f-]{36})`, "g")), `${label}: lesson order on the page`);
      assert.deepEqual(new Map([...lessons, ...body.readings].map((i) => [i.id, i.done])), ticksOn(html), `${label}: ticks`);
      assert.deepEqual(body.assessments.map((q) => q.slug), linked(html, /href="\/quizzes\/([^"/]+)/g), `${label}: quizzes`);
      assert.deepEqual(body.scorm.map((x) => x.id), linked(html, /href="\/scorm\/([0-9a-f-]{36})"/g), `${label}: SCORM`);
      // The progress card: lessons, readings, quizzes passed, sessions attended.
      const card = [...html.matchAll(/<dd [^>]*>([^<]*)<\/dd>/g)].map((m) => (m[1]!.match(/\d+/g) ?? []).map(Number));
      const marked = body.sessions.filter((x) => x.attendance !== null);
      assert.deepEqual(
        card,
        [
          [lessons.filter((l) => l.done).length, lessons.length],
          [body.readings.filter((x) => x.done).length, body.readings.length],
          [body.assessments.filter((q) => q.passed).length, body.assessments.length],
          marked.length ? [marked.filter((x) => x.attendance === "present" || x.attendance === "late").length, marked.length] : [],
        ],
        `${label}: the progress card`,
      );
      assert.equal(body.resumeModuleId === null, false, label);
      assert.ok(html.includes(`#module-1`) || html.includes(`#module-2`), label);
    }
  }

  const body = await subjectOf(a, wide.id);
  assert.equal(body.resumeModuleId, body.modules[1]!.id, "module 1 is done: Resume goes to module 2");
  assert.deepEqual(body.readings.map(({ done, ...r }) => [r, done]), [
    [{ id: readingLink, title: "Invented link", kind: "link", url: `https://example.test/${w.T}/1` }, true],
    [{ id: readingPdf, title: "Invented PDF", kind: "pdf", url: null }, false],
  ]);
  assert.deepEqual(body.sessions.map((s) => [s.id, s.link, s.upcoming, s.attendance]), [[sessionId, "https://meet.example.test/abc", true, "late"]], "a cancelled session is off her list");
  assert.deepEqual(body.scorm, [{ id: packageId, title: `Invented package ${w.T}`, kind: "scorm", active: true, status: "not attempted", scoreRaw: null }]);
  assert.deepEqual(body.assessments.map((q) => [q.slug, q.attempts, q.passed, q.spent]), [[quizSlug, 0, false, false]]);
  // Scenario 8: her ASCEND enrolment brings nothing into RTT.
  assert.equal((await home(both)).subjects.some((s) => /ascend/i.test(s.name)), false);
});

test("lesson: the stored Markdown, its place, previous and next, the tick, and the video named only", { skip }, async () => {
  const [l1, l2, l3] = wide.lessons as [string, string, string];
  const body = await lessonOf(a, l1);
  assert.equal(body.body, BODY, "as stored, not HTML");
  assert.deepEqual(
    [body.subjectId, body.moduleSequence, body.moduleTitle, body.position, body.total, body.previousId, body.nextId, body.done],
    [wide.id, 1, "Planning", 1, 3, null, l2, true],
  );
  assert.deepEqual(body.video, { id: videoId, title: "Wide alpha", kind: "video" });
  const last = await lessonOf(a, l3);
  assert.deepEqual([last.position, last.previousId, last.nextId, last.done, last.video, last.body], [3, l2, null, false, null, null]);

  for (const who of shownPeople) {
    for (const s of [wide, near, near2, far, retired]) {
      const html = await lessonPage(who, s.id, s.lessons[1]!);
      const r = await phone.rttLesson(who.token, s.lessons[1]!);
      if (html === null) {
        assert.equal(said(r), "404 not_found", `${who.name}, ${s.id}`);
        continue;
      }
      const lesson = ok<RttLessonResponse>(r);
      assert.ok(html.includes(lesson.title));
      assert.match(html, new RegExp(`href="/rtt/subject/${s.id}/lesson/${lesson.previousId}"[^>]*rel="prev"|rel="prev"[^>]*href="/rtt/subject/${s.id}/lesson/${lesson.previousId}"`));
      assert.match(html, new RegExp(`href="/rtt/subject/${s.id}/lesson/${lesson.nextId}"[^>]*rel="next"|rel="next"[^>]*href="/rtt/subject/${s.id}/lesson/${lesson.nextId}"`));
      // Staff have no tick form on the website.
      if (who !== admin) assert.equal(ticksOn(html).get(lesson.id), lesson.done, `${who.name}: tick`);
    }
  }
});

test("the hash: the same on the subject and the lesson, and it changes only with what the lesson says", { skip }, async () => {
  const [l1, l2] = wide.lessons as [string, string];
  const hashes = async (who: Person) => new Map((await subjectOf(who, wide.id)).modules.flatMap((m) => m.lessons).map((l) => [l.id, l.hash]));
  const before = await hashes(a);
  for (const [id, hash] of before) assert.equal((await lessonOf(a, id)).hash, hash, id);
  assert.deepEqual(await hashes(b), before, "not her ticks");
  const changed = async () => [...(await hashes(a))].filter(([id, hash]) => before.get(id) !== hash).map(([id]) => id);

  await w.c.query(`UPDATE rtt_lessons SET body_md = 'Invented new text' WHERE id = $1`, [l2]);
  assert.deepEqual(await changed(), [l2]);
  await w.c.query(`UPDATE rtt_lessons SET body_md = NULL WHERE id = $1`, [l2]);
  await w.c.query(`UPDATE rtt_lessons SET title = 'Renamed' WHERE id = $1`, [l2]);
  assert.deepEqual(await changed(), [l2]);
  await w.c.query(`UPDATE rtt_lessons SET title = 'Wide beta' WHERE id = $1`, [l2]);
  await w.c.query(`UPDATE rtt_lessons SET video_id = NULL WHERE id = $1`, [l1]);
  assert.deepEqual(await changed(), [l1]);
  await w.c.query(`UPDATE rtt_lessons SET video_id = $2 WHERE id = $1`, [l1, videoId]);
  assert.deepEqual(await changed(), []);
});

test("no answer carries a quiz key, a storage key or a signed link", { skip }, async () => {
  const answers = [await phone.rtt(a.token), await phone.rttSubject(a.token, wide.id), ...(await Promise.all(wide.lessons.map((id) => phone.rttLesson(a.token, id))))];
  for (const r of answers) {
    assert.equal(r.status, 200, r.error);
    assert.doesNotMatch(r.raw, /ZQXWHY|ZQXPROMPT|correct|explanation|zqxkey|m3u8|rtt-readings\/|poster|token=|signature|\/storage\//i);
  }
});

test("refusals: no RTT, unknown and hidden alike, signed out, deactivated, switched off", { skip }, async () => {
  const [l1] = wide.lessons as [string];
  const three = async (token: string | null, subjectId: string, lessonId: string) => [await phone.rtt(token), await phone.rttSubject(token, subjectId), await phone.rttLesson(token, lessonId)];

  // A member login is refused before anything is looked up, as proxy.ts does on /rtt.
  for (const r of await three(outsider.token, wide.id, l1)) assert.equal(said(r), "403 forbidden");
  for (const r of await three(outsider.token, randomUUID(), randomUUID())) assert.equal(said(r), "403 forbidden");
  for (const r of await three(null, wide.id, l1)) assert.equal(said(r), "401 unauthenticated");

  // Scenario 11: hidden (another district, retired) answers byte for byte as unknown does.
  for (const [hidden, unknown] of [
    [await phone.rttSubject(a.token, far.id), await phone.rttSubject(a.token, randomUUID())],
    [await phone.rttSubject(a.token, retired.id), await phone.rttSubject(a.token, "not-an-id")],
    [await phone.rttLesson(a.token, far.lessons[0]!), await phone.rttLesson(a.token, randomUUID())],
    [await phone.rttLesson(a.token, retired.lessons[0]!), await phone.rttLesson(a.token, "not-an-id")],
  ]) {
    assert.equal(said(hidden!), "404 not_found");
    assert.deepEqual([hidden!.status, hidden!.raw], [unknown!.status, unknown!.raw]);
  }

  // Moved away from a subject she never started: it leaves at the next contact.
  const mover = await w.addTeacher("Mover", w.zoneId);
  const moved = await onBoth("mover", mover.user);
  assert.equal((await phone.rttSubject(moved.token, near.id)).status, 200);
  await w.c.query(`UPDATE teachers SET school_id = (SELECT school_id FROM teachers WHERE user_id = $2) WHERE id = $1`, [mover.teacherId, b.id]);
  assert.equal(said(await phone.rttSubject(moved.token, near.id)), "404 not_found");
  assert.equal((await home(moved)).subjects.some((s) => s.id === near.id), false);

  // Deactivated: what every route of the app says, here too.
  await w.c.query(`UPDATE users SET active = false WHERE id = $1`, [moved.id]);
  const bootstrap = said(await phone.bootstrap(moved.token));
  assert.notEqual(bootstrap.slice(0, 3), "200");
  for (const r of await three(moved.token, wide.id, l1)) assert.equal(said(r), bootstrap);

  process.env.APP_API = "off";
  try {
    for (const r of await three(a.token, wide.id, l1)) assert.equal(said(r), "404 not_found");
  } finally {
    process.env.APP_API = "on";
  }
});
