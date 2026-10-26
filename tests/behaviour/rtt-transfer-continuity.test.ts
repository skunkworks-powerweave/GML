// Learning kept after a transfer (spec 172, AP-B; area 1 B), rendered for real.
//
// ── WHAT MUST HOLD ───────────────────────────────────────────────────────────
//
// A teacher is shown the RTT subjects of her CURRENT school's place
// (lib/rtt/scope.ts). Before AP-B a transfer hid every subject of the old
// place, unfinished ones too: a quiz open in a tab could not be submitted, a
// SCORM commit 404'd, a started course could not be finished. Now:
//   - a subject she has STARTED (her own lesson or reading tick, quiz attempt
//     or result, SCORM attempt, teach-back video, or a present or late webinar
//     mark) stays open after any move: a transfer, a correction, or a school
//     edit in the grid;
//   - an old-place subject she never touched, and one added there after the
//     move, stay hidden; a retired subject is hidden even when started; a kept
//     `member` login keeps nothing, and her postings page lists nothing kept;
//   - /rtt marks a kept subject "Started at an earlier school", the postings
//     page lists exactly the kept subjects, and the transfer's and the
//     correction's audit rows carry their ids (keptSubjectIds);
//   - staff place filters still follow her current school.
//
// ── HOW ──────────────────────────────────────────────────────────────────────
//
// The REAL /rtt, subject page, progress tick, quiz runner, history and result
// pages, SCORM commit route, postings page and actions, and the grid's update
// action, through the app's own @gml/db pool, for a small committed programme
// (./_rtt-world.ts): the teacher's school is in zone Z of district D; zone Y
// is in district D2. Only auth() is stubbed.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { signIn, closeAppDb, outcome, form, type TestUser } from "./_server-actions.js";
import { render, renderSync, withAppRouter, openingTags, attr, decodeEntities, elements, request } from "./_ui.js";
import { needsDatabase } from "./_harness.js";
import { rttWorld, type RttWorld } from "./_rtt-world.js";
import { assertDocumented } from "./_teaching-world.js";
import { loadMessages } from "../../apps/web/src/i18n/config.ts";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const APP = "../../apps/web/src/app/(authenticated)";
const QUIZ = `${APP}/quizzes/[slug]`;
const text = (html: string) => decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");
const hrefs = (html: string) => openingTags(html, "a").map((t) => attr(t, "href") ?? "");
const KEPT_CHIP = "Started at an earlier school";
const msg = (locale: "en" | "hi" | "bo", path: string): string => {
  const v = path.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], loadMessages(locale));
  assert.equal(typeof v, "string", `${locale}: ${path} is not a message`);
  return v as string;
};
const thisYear = () => Number(new Intl.DateTimeFormat("en", { timeZone: "Asia/Kolkata", year: "numeric" }).format(new Date()));

// ── The pages and actions ────────────────────────────────────────────────────

async function hub(user: TestUser): Promise<string> {
  signIn(user);
  const { default: RttIndexPage } = await import(`${APP}/rtt/page.tsx`);
  return render(withAppRouter(await RttIndexPage({ searchParams: Promise.resolve({}) })));
}

/** Which of `subjects` /rtt links to, by key; and which of their cards carry the kept chip. */
async function shown(user: TestUser, subjects: Record<string, string>) {
  const html = await hub(user);
  const cards = elements(html, "a");
  const card = (id: string) => cards.find((a) => attr(a.open, "href") === `/rtt/subject/${id}`);
  const keys = Object.entries(subjects);
  return {
    linked: keys.filter(([, id]) => card(id)).map(([k]) => k).sort(),
    chipped: keys.filter(([, id]) => card(id)?.text.includes(KEPT_CHIP)).map(([k]) => k).sort(),
  };
}

async function subjectPage(user: TestUser, id: string) {
  signIn(user);
  const { default: RttSubjectPage } = await import(`${APP}/rtt/subject/[id]/page.tsx`);
  return outcome(async () => render(withAppRouter(await RttSubjectPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) }))));
}

async function tick(user: TestUser, kind: "lesson" | "reading", itemId: string) {
  signIn(user);
  const { markProgressAction } = await import(`${APP}/rtt/subject/[id]/actions.ts`);
  return outcome(() => markProgressAction(form({ kind, itemId, done: "true" })));
}

type AnyEl = { props: Record<string, unknown> };
function findElement(node: unknown, match: (el: AnyEl) => boolean): AnyEl | undefined {
  if (Array.isArray(node)) {
    for (const n of node) {
      const hit = findElement(n, match);
      if (hit) return hit;
    }
  } else if (node && typeof node === "object" && "props" in (node as object)) {
    const el = node as AnyEl;
    if (match(el)) return el;
    return findElement(el.props.children, match);
  }
  return undefined;
}

/** GET /quizzes/<slug>: the attempt the runner was given, or where it went instead. */
async function openRunner(user: TestUser, slug: string) {
  signIn(user);
  const { default: Page } = await import(`${QUIZ}/page.tsx`);
  const res = await outcome(() => Page({ params: Promise.resolve({ slug }), searchParams: Promise.resolve({}) }));
  if (res.kind !== "returned") return { res };
  const runner = findElement(res.value, (el) => typeof el.props.submitAction === "function");
  return { res, attemptId: (runner?.props as { attemptId?: string } | undefined)?.attemptId };
}

/** Submit one attempt; the submission id the result page was given, or the outcome. */
async function submit(user: TestUser, quiz: { slug: string; answers: unknown[] }, attemptId: string) {
  signIn(user);
  const { submitQuizAttempt } = await import(`${QUIZ}/page.tsx`);
  const res = await outcome(() => submitQuizAttempt(quiz.slug, attemptId, quiz.answers as never));
  const submissionId = res.kind === "redirect" ? res.location.match(/\/result\/([0-9a-f-]{36})$/)?.[1] : undefined;
  return { res, submissionId };
}

async function historyText(user: TestUser, slug: string) {
  signIn(user);
  const { default: History } = await import(`${QUIZ}/history/page.tsx`);
  return text(renderSync(await History({ params: Promise.resolve({ slug }), searchParams: Promise.resolve({}) })));
}

async function resultText(user: TestUser, slug: string, submissionId: string) {
  signIn(user);
  const { default: Result } = await import(`${QUIZ}/result/[submissionId]/page.tsx`);
  return text(renderSync(await Result({ params: Promise.resolve({ slug, submissionId }) })));
}

/** A quiz with one question on `subjectId`, and the answers that pass it. */
async function quizOn(w: RttWorld, subjectId: string, maxAttempts?: number) {
  const quiz = await w.quiz(subjectId, { maxAttempts });
  const { rows } = await w.c.query(
    `INSERT INTO quiz_questions (quiz_id, sequence, prompt, options, correct_index) VALUES ($1, 1, 'P', '["a","b"]'::jsonb, 0) RETURNING id`,
    [quiz.id],
  );
  return { ...quiz, answers: [{ questionId: rows[0].id as string, selectedIndex: 0 }] };
}

/** A school in `zoneId`, made by the world (so its cleanup removes it) beside a teacher of its own. */
async function schoolIn(w: RttWorld, zoneId: string, label: string): Promise<string> {
  const other = await w.addTeacher(label, zoneId);
  return (await w.c.query(`SELECT school_id FROM teachers WHERE id = $1`, [other.teacherId])).rows[0].school_id as string;
}

/** The REAL transfer action, as the world's administrator. */
async function transfer(w: RttWorld, toSchoolId: string, teacherId = w.teacherId) {
  signIn(w.admin);
  const { transferAction } = await import(`${APP}/admin/teachers/[id]/postings/actions.ts`);
  const year = String(thisYear());
  const res = await outcome(() => transferAction(form({ teacherId, toSchoolId, leftYear: year, startYear: year })));
  assert.deepEqual(res, { kind: "redirect", location: `/admin/teachers/${teacherId}/postings?done=transferred` });
}

const auditOf = async (w: RttWorld, action: string, teacherId = w.teacherId) =>
  (await w.c.query(`SELECT entity_type, metadata FROM audit_log WHERE action = $1 AND entity_id = $2`, [action, teacherId])).rows as Array<{
    entity_type: string;
    metadata: Record<string, unknown>;
  }>;

async function postingsPage(w: RttWorld, teacherId = w.teacherId): Promise<string> {
  signIn(w.admin);
  const { default: Page } = await import(`${APP}/admin/teachers/[id]/postings/page.tsx`);
  return render(withAppRouter(await Page({ params: Promise.resolve({ id: teacherId }), searchParams: Promise.resolve({}) })));
}

/** The kept-learning card's items, or null when the page has no card. */
function keptCard(html: string): string[] | null {
  const card = html.match(/<section\b[^>]*data-testid="kept-learning"[^>]*>([\s\S]*?)<\/section>/)?.[1];
  return card === undefined ? null : elements(card, "li").map((li) => li.text);
}

// ── Before the move, a tick, the audit and the postings card ─────────────────

test("after a transfer: a started subject stays open with its chip, an untouched or newer old-place subject is hidden, and the move is audited", { skip }, async () => {
  const w = await rttWorld("kept-tick");
  try {
    const s: Record<string, string> = {
      zoneStarted: await w.subject({ name: `Zone Z started ${w.T}`, zoneId: w.zoneId }),
      districtStarted: await w.subject({ name: `District D started ${w.T}`, districtId: w.districtId }),
      everywhere: await w.subject({ name: `Everywhere ${w.T}` }),
      untouched: await w.subject({ name: `Zone Z untouched ${w.T}`, zoneId: w.zoneId }),
      y: await w.subject({ name: `Zone Y ${w.T}`, zoneId: w.zoneYId }),
    };
    const lesson1 = await w.lesson(await w.module(s.zoneStarted!, 1), 1);
    const lesson2 = await w.lesson(await w.module(s.zoneStarted!, 2), 1);
    const reading = await w.reading(s.districtStarted!, 1);
    const everywhereReading = await w.reading(s.everywhere!, 1);
    const untouchedQuiz = await quizOn(w, s.untouched!);

    // At Z: a lesson of one subject, a reading of a district-wide one, and a programme-wide one.
    assert.equal((await tick(w.teacher, "lesson", lesson1)).kind, "redirect");
    assert.equal((await tick(w.teacher, "reading", reading)).kind, "redirect");
    assert.equal((await tick(w.teacher, "reading", everywhereReading)).kind, "redirect");
    assert.deepEqual(await shown(w.teacher, s), { linked: ["districtStarted", "everywhere", "untouched", "zoneStarted"], chipped: [] });
    assert.equal(keptCard(await postingsPage(w)), null, "nothing is kept before a move");

    await transfer(w, await schoolIn(w, w.zoneYId, "Far"));
    s.later = await w.subject({ name: `Zone Z later ${w.T}`, zoneId: w.zoneId });

    assert.deepEqual(await shown(w.teacher, s), {
      linked: ["districtStarted", "everywhere", "y", "zoneStarted"],
      chipped: ["districtStarted", "zoneStarted"],
    }, "her new place, plus what she started; the chip only where her place alone would not show it");
    assert.equal((await subjectPage(w.teacher, s.zoneStarted!)).kind, "returned");
    assert.deepEqual(await subjectPage(w.teacher, s.untouched!), { kind: "notFound" }, "an old-place subject she never touched");
    assert.deepEqual(await subjectPage(w.teacher, s.later), { kind: "notFound" }, "one added to the old place after she left");
    assert.equal((await openRunner(w.teacher, untouchedQuiz.slug)).res.kind, "notFound", "the untouched subject's quiz");

    // She can go on with it.
    assert.deepEqual(await tick(w.teacher, "lesson", lesson2), {
      kind: "redirect",
      location: `/rtt/subject/${s.zoneStarted}?open=2#module-2`,
    });
    assert.equal((await w.c.query(`SELECT count(*)::int AS n FROM rtt_progress WHERE user_id = $1 AND rtt_lesson_id IS NOT NULL`, [w.teacher.id])).rows[0].n, 2);

    // Audited: the transfer's row names what she keeps, and the postings page lists exactly that.
    const [row, ...more] = await auditOf(w, "teacher.posting.transferred");
    assert.equal(more.length, 0);
    assert.deepEqual([...(row!.metadata.keptSubjectIds as string[])].sort(), [s.districtStarted!, s.zoneStarted!].sort());
    // The section's prose names the entity (`teacher`); the row names the keys.
    assert.equal(row!.entity_type, "teacher");
    assertDocumented("teacher.posting.transferred", { metadata: row!.metadata });
    const card = keptCard(await postingsPage(w));
    assert.equal(card?.length, 2, `the card: ${JSON.stringify(card)}`);
    assert.ok(card!.some((li) => li.startsWith(`Zone Z started ${w.T} · started `)));
    assert.ok(card!.some((li) => li.startsWith(`District D started ${w.T} · started `)));
    for (const locale of ["hi", "bo"] as const) {
      request.locale = locale;
      const page = text(await postingsPage(w));
      assert.ok(page.includes(msg(locale, "admin.teacherPostings.kept.title")) && page.includes(msg(locale, "admin.teacherPostings.kept.intro")), `${locale}: the card`);
      assert.ok(!page.includes(msg("en", "admin.teacherPostings.kept.title")), `${locale}: English on the card`);
      assert.ok(text(await hub(w.teacher)).includes(msg(locale, "rtt.hub.keptSubject")), `${locale}: the chip`);
    }
  } finally {
    request.locale = "en";
    await w.cleanup();
  }
});

// ── Quizzes ──────────────────────────────────────────────────────────────────

test("a quiz open at the old school is submitted after the transfer, once; a taken quiz can be retaken while attempts remain", { skip }, async () => {
  const w = await rttWorld("kept-quiz");
  try {
    const during = await quizOn(w, await w.subject({ name: `During ${w.T}`, zoneId: w.zoneId }));
    const taken = await quizOn(w, await w.subject({ name: `Taken ${w.T}`, zoneId: w.zoneId }), 2);

    // Taken once at Z; another opened at Z and still on her screen.
    const first = await openRunner(w.teacher, taken.slug);
    assert.ok((await submit(w.teacher, taken, first.attemptId!)).submissionId, "taken at Z");
    const tab = await openRunner(w.teacher, during.slug);
    assert.ok(tab.attemptId, "opened at Z");

    await transfer(w, await schoolIn(w, w.zoneYId, "Far"));

    // The open runner submits: exactly one submission, its attempt closed, the result readable.
    const late = await submit(w.teacher, during, tab.attemptId!);
    assert.ok(late.submissionId, `the open quiz could not be submitted: ${JSON.stringify(late.res)}`);
    const attempts = await w.c.query(`SELECT closed_at, submission_id FROM quiz_attempts WHERE quiz_id = $1`, [during.id]);
    assert.equal(attempts.rows.length, 1);
    assert.ok(attempts.rows[0].closed_at instanceof Date && attempts.rows[0].submission_id === late.submissionId, "the attempt is closed by that submission");
    assert.equal((await w.c.query(`SELECT count(*)::int AS n FROM quiz_submissions WHERE quiz_id = $1`, [during.id])).rows[0].n, 1);
    assert.match(await resultText(w.teacher, during.slug, late.submissionId!), /100/);

    // The taken one: history lists it and offers a retake; the retake is one new attempt; the cap holds.
    const history = await historyText(w.teacher, taken.slug);
    assert.match(history, /Take quiz again \(1 left\)/);
    const again = await openRunner(w.teacher, taken.slug);
    assert.ok(again.attemptId && again.attemptId !== first.attemptId, "a retake opens a new attempt");
    assert.ok((await submit(w.teacher, taken, again.attemptId!)).submissionId);
    const counts = await w.c.query(
      `SELECT (SELECT count(*)::int FROM quiz_attempts WHERE quiz_id = $1) AS attempts, (SELECT count(*)::int FROM quiz_submissions WHERE quiz_id = $1) AS submissions`,
      [taken.id],
    );
    assert.deepEqual(counts.rows[0], { attempts: 2, submissions: 2 });
    assert.deepEqual((await openRunner(w.teacher, taken.slug)).res, { kind: "redirect", location: `/quizzes/${taken.slug}/history?error=attempts_exhausted` });
    assert.doesNotMatch(await historyText(w.teacher, taken.slug), /Take quiz again/);
  } finally {
    await w.cleanup();
  }
});

// ── SCORM ────────────────────────────────────────────────────────────────────

test("a SCORM module started at the old school still launches, commits and serves its files; an untouched one does not", { skip }, async () => {
  const w = await rttWorld("kept-scorm");
  try {
    const { insertPackage, packageForViewer, servableFile } = await import("../../apps/web/src/lib/scorm/store.ts");
    const db = drizzle(w.c);
    const make = async (subjectId: string) => {
      const id = randomUUID();
      return insertPackage(db, {
        id,
        rttSubjectId: subjectId,
        title: `Pkg ${w.T}`,
        manifestIdentifier: "x",
        launchPath: "index.html",
        launchQuery: "",
        masteryScore: null,
        launchData: null,
        uploadedByUserId: w.admin.id,
        totalBytes: 1,
        files: [{ path: "index.html", objectKey: `${id}/0`, sizeBytes: 1 }],
      });
    };
    const started = await make(await w.subject({ name: `Scorm started ${w.T}`, zoneId: w.zoneId }));
    const untouched = await make(await w.subject({ name: `Scorm untouched ${w.T}`, zoneId: w.zoneId }));
    const { POST } = await import("../../apps/web/src/app/api/scorm/attempts/[id]/route.ts");
    const commit = async (pkgId: string, lessonStatus: string) => {
      signIn(w.teacher);
      const body = { sessionId: randomUUID(), seq: 1, lessonStatus, lessonLocation: "p1", scoreRaw: null, scoreMin: null, scoreMax: null, suspendData: "", exit: "", sessionTimeCs: 100, final: false };
      return (await POST(new Request(`http://app.test/api/scorm/attempts/${pkgId}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ id: pkgId }) })).status;
    };
    const teacher = { id: w.teacher.id, role: "teacher" };

    assert.equal(await commit(started, "incomplete"), 200, "started at Z");
    await transfer(w, await schoolIn(w, w.zoneYId, "Far"));

    assert.ok(await packageForViewer(db, teacher, started), "the started module still launches");
    assert.equal(await commit(started, "completed"), 200);
    assert.equal((await w.c.query(`SELECT lesson_status FROM scorm_attempts WHERE package_id = $1 AND user_id = $2`, [started, w.teacher.id])).rows[0].lesson_status, "completed");
    assert.equal((await servableFile(db, teacher, started, "index.html"))?.objectKey, `${started}/0`, "its files are served");

    assert.equal(await packageForViewer(db, teacher, untouched), null);
    assert.equal(await commit(untouched, "incomplete"), 404);
    assert.equal(await servableFile(db, teacher, untouched, "index.html"), null);
  } finally {
    signIn(null);
    await w.cleanup();
  }
});

// ── Webinar marks, teach-back, and a teacher with no login ───────────────────

test("a present or late mark and a teach-back video keep their subject; an absent mark does not; a teacher without a login keeps by her marks", { skip }, async () => {
  const w = await rttWorld("kept-marks");
  const videoIds: string[] = [];
  const fileIds: string[] = [];
  try {
    const s = {
      present: await w.subject({ name: `Present ${w.T}`, zoneId: w.zoneId }),
      late: await w.subject({ name: `Late ${w.T}`, zoneId: w.zoneId }),
      absent: await w.subject({ name: `Absent ${w.T}`, zoneId: w.zoneId }),
      teachBack: await w.subject({ name: `Teach-back ${w.T}`, zoneId: w.zoneId }),
    };
    let sequence = 0;
    const mark = async (subjectId: string, teacherId: string, status: string) =>
      w.c.query(`INSERT INTO rtt_attendance (rtt_session_id, teacher_id, status, marked_by_user_id) VALUES ($1, $2, $3, $4)`, [
        await w.session(subjectId, { sequence: ++sequence }),
        teacherId,
        status,
        w.admin.id,
      ]);
    await mark(s.present, w.teacherId, "present");
    await mark(s.late, w.teacherId, "late");
    await mark(s.absent, w.teacherId, "absent");
    const file = (
      await w.c.query(
        `INSERT INTO files (bucket, object_key, mime_type, kind, status, owner_user_id) VALUES ('videos-original', $1, 'video/mp4', 'video_original', 'stored', $2) RETURNING id`,
        [`kept/${w.T}.mp4`, w.teacher.id],
      )
    ).rows[0].id as string;
    fileIds.push(file);
    videoIds.push(
      (
        await w.c.query(
          `INSERT INTO video_submissions (file_id, source, status, context_type, context_id, submitted_by_user_id) VALUES ($1, 'direct', 'queued', 'teach_back', $2, $3) RETURNING id`,
          [file, s.teachBack, w.teacher.id],
        )
      ).rows[0].id as string,
    );

    // Fatima: no login, marked present at Z.
    const fatima = await w.addTeacher("Fatima", w.zoneId);
    await w.c.query(`UPDATE teachers SET user_id = NULL WHERE id = $1`, [fatima.teacherId]);
    await mark(s.present, fatima.teacherId, "present");

    const far = await schoolIn(w, w.zoneYId, "Far");
    await transfer(w, far);
    await transfer(w, far, fatima.teacherId);

    assert.deepEqual((await shown(w.teacher, s)).linked, ["late", "present", "teachBack"], "an absent mark is not her learning");
    const { keptRttSubjects } = await import("../../apps/web/src/lib/rtt/scope.ts");
    const db = drizzle(w.c);
    assert.deepEqual((await keptRttSubjects(db, w.teacherId)).map((k) => k.id).sort(), [s.late, s.present, s.teachBack].sort());
    assert.deepEqual((await keptRttSubjects(db, fatima.teacherId)).map((k) => k.id), [s.present], "kept by her mark alone");
    assert.deepEqual((await auditOf(w, "teacher.posting.transferred", fatima.teacherId))[0]?.metadata.keptSubjectIds, [s.present]);
    assert.equal(keptCard(await postingsPage(w, fatima.teacherId))?.length, 1, "her postings page lists it");
  } finally {
    await w.c.query(`DELETE FROM video_submissions WHERE id = ANY($1::uuid[])`, [videoIds]);
    await w.c.query(`DELETE FROM files WHERE id = ANY($1::uuid[])`, [fileIds]);
    await w.cleanup();
  }
});

// ── Retired, and a kept login ────────────────────────────────────────────────

test("a started subject that is retired is hidden; a kept member login keeps nothing", { skip }, async () => {
  const w = await rttWorld("kept-limits");
  try {
    const s = {
      retired: await w.subject({ name: `Retired ${w.T}`, zoneId: w.zoneId }),
      kept: await w.subject({ name: `Kept ${w.T}`, zoneId: w.zoneId }),
    };
    assert.equal((await tick(w.teacher, "reading", await w.reading(s.retired, 1))).kind, "redirect");
    assert.equal((await tick(w.teacher, "reading", await w.reading(s.kept, 1))).kind, "redirect");
    await transfer(w, await schoolIn(w, w.zoneYId, "Far"));
    await w.c.query(`UPDATE rtt_subjects SET active = false WHERE id = $1`, [s.retired]);

    assert.deepEqual((await shown(w.teacher, s)).linked, ["kept"]);
    assert.deepEqual(await subjectPage(w.teacher, s.retired), { kind: "notFound" });
    const { keptRttSubjects, rttScope } = await import("../../apps/web/src/lib/rtt/scope.ts");
    const db = drizzle(w.c);
    assert.deepEqual((await keptRttSubjects(db, w.teacherId)).map((k) => k.id), [s.kept], "the card does not list a retired subject");

    // Her teachers row ends; her login is kept, as `member` (BQ-20). The
    // trigger withdraws her RTT enrolment in the same statement.
    await w.c.query(`UPDATE teachers SET active = false WHERE id = $1`, [w.teacherId]);
    const member = { ...w.teacher, role: "member" };
    assert.deepEqual((await shown(member, s)).linked, []);
    assert.deepEqual(await subjectPage(member, s.kept), { kind: "notFound" });
    const scope = await rttScope(db, member);
    assert.equal(scope.teacherId, null);
    assert.deepEqual(await keptRttSubjects(db, w.teacherId), [], "nothing is kept open to an inactive teacher");
    assert.equal(keptCard(await postingsPage(w)), null, "so her postings page lists nothing");
  } finally {
    await w.cleanup();
  }
});

// ── The other ways a school changes ──────────────────────────────────────────

test("a school edit in the grid and a correction keep started learning too; the correction is audited with it", { skip }, async () => {
  const w = await rttWorld("kept-edit");
  try {
    const s = {
      started: await w.subject({ name: `Started ${w.T}`, zoneId: w.zoneId }),
      untouched: await w.subject({ name: `Untouched ${w.T}`, zoneId: w.zoneId }),
      y: await w.subject({ name: `Zone Y ${w.T}`, zoneId: w.zoneYId }),
      z2: await w.subject({ name: `Zone Z2 ${w.T}`, zoneId: w.zone2Id }),
    };
    assert.equal((await tick(w.teacher, "lesson", await w.lesson(await w.module(s.started, 1), 1))).kind, "redirect");

    // The grid's edit of her school (the posting trigger's path).
    signIn(w.admin);
    const { updateRowAction } = await import(`${APP}/admin/data/[entity]/actions.ts`);
    const saved = await updateRowAction(undefined, form({ entitySlug: "teachers", rowId: w.teacherId, fullName: `Teacher Row ${w.T}`, schoolId: await schoolIn(w, w.zoneYId, "Far") }));
    assert.deepEqual(saved, { ok: true });
    assert.deepEqual(await shown(w.teacher, s), { linked: ["started", "y"], chipped: ["started"] });

    // A correction: she was never at Y, but at a school in zone Z2.
    signIn(w.admin);
    const { correctAction } = await import(`${APP}/admin/teachers/[id]/postings/actions.ts`);
    const z2School = await schoolIn(w, w.zone2Id, "Near");
    assert.deepEqual(await outcome(() => correctAction(form({ teacherId: w.teacherId, schoolId: z2School }))), {
      kind: "redirect",
      location: `/admin/teachers/${w.teacherId}/postings?done=corrected`,
    });
    assert.deepEqual(await shown(w.teacher, s), { linked: ["started", "z2"], chipped: ["started"] });
    const [row] = await auditOf(w, "teacher.posting.corrected");
    assert.deepEqual(row?.metadata.keptSubjectIds, [s.started]);
    assertDocumented("teacher.posting.corrected", { metadata: row!.metadata });
  } finally {
    await w.cleanup();
  }
});

// ── Staff ────────────────────────────────────────────────────────────────────

test("staff place filters follow her current school, kept subjects or not", { skip }, async () => {
  const w = await rttWorld("kept-staff");
  try {
    const started = await w.subject({ name: `Started ${w.T}`, zoneId: w.zoneId });
    const q = await w.quiz(started, { title: `Kept quiz ${w.T}` });
    await w.submission(q.id, w.teacher.id, 70, true);
    await transfer(w, await schoolIn(w, w.zoneYId, "Far"));

    signIn(w.admin);
    const { default: RttProgressPage } = await import(`${APP}/rtt/progress/page.tsx`);
    const view = async (sp: Record<string, string>) =>
      text(await render(withAppRouter(await RttProgressPage({ searchParams: Promise.resolve({ subject: started, ...sp }) }))));
    const her = `Teacher Row ${w.T}`;
    assert.ok((await view({ district: w.district2Id, zone: w.zoneYId })).includes(her), "her result shows under her new place");
    assert.ok(!(await view({ district: w.districtId })).includes(her), "and not under the place she left");
    assert.ok(hrefs(await hub(w.admin)).includes(`/rtt/subject/${started}`), "staff still see every subject");
    assert.doesNotMatch(await hub(w.admin), new RegExp(KEPT_CHIP), "staff are shown no kept chip");
  } finally {
    await w.cleanup();
  }
});
