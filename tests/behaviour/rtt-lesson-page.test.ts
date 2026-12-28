// The lesson page /rtt/subject/[id]/lesson/[lessonId], rendered for real against
// Postgres, and the mark-done action it posts to.
//
// What this pins (plan s.7, s.10, must-pass 2/3):
//   - a teacher sees the lesson, its place ("Lesson 2 of 3"), the module bar and
//     Previous / Next in teaching order across modules; the last lesson says so
//     and leads back to the subject;
//   - the lesson must belong to the subject in the URL, the subject must be one
//     rttScope shows her: another zone she never began, a retired subject, a
//     malformed id, a lesson of another subject are all 404;
//   - a subject she started before moving is still readable (AP-B);
//   - staff read it with no tick; a member and an anonymous visitor get nothing;
//   - the action ticks, comes back to the lesson only when asked to, and the page
//     then shows it done; undo removes it; and an out-of-scope tick is a 404 that
//     writes nothing.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { signIn, closeAppDb, outcome, form, type TestUser } from "./_server-actions.js";
import { render, withAppRouter, decodeEntities } from "./_ui.js";
import { needsDatabase } from "./_harness.js";
import { rttWorld, type RttWorld } from "./_rtt-world.js";

const skip = needsDatabase();
after(closeAppDb);

const lessonPage = () => import("../../apps/web/src/app/(authenticated)/rtt/subject/[id]/lesson/[lessonId]/page.tsx");
const actions = () => import("../../apps/web/src/app/(authenticated)/rtt/subject/[id]/actions.ts");
const text = (html: string) => decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");

async function open(user: TestUser | null, subjectId: string, lessonId: string) {
  signIn(user);
  const { default: Page } = await lessonPage();
  return outcome(async () => render(withAppRouter(await Page({ params: Promise.resolve({ id: subjectId, lessonId }) }))));
}
const html = (o: Awaited<ReturnType<typeof open>>) => {
  assert.equal(o.kind, "returned", JSON.stringify(o));
  return (o as { value: string }).value;
};
const asTeacher = (w: RttWorld): TestUser => ({ id: w.teacher.id, role: "teacher" });
const hrefs = (page: string) => [...page.matchAll(/href="([^"]*)"/g)].map((m) => decodeEntities(m[1]!));
const hasForm = (page: string) => /name="itemId"/.test(page);

/** A subject with module 1 (two lessons) and module 2 (one), the lessons in teaching order. */
async function course(w: RttWorld, opts: Parameters<RttWorld["subject"]>[0] = { zoneId: w.zoneId }) {
  const s = await w.subject(opts);
  const m1 = await w.module(s, 1, "Planning");
  const m2 = await w.module(s, 2, "Practice");
  const a = await w.lesson(m1, 1, "Alpha lesson");
  const b = await w.lesson(m1, 2, "Beta lesson");
  const c = await w.lesson(m2, 1, "Gamma lesson");
  await w.c.query(`UPDATE rtt_lessons SET body_md = $2 WHERE id = $1`, [a, "First line\nSecond line <b>not markup</b>"]);
  return { s, a, b, c };
}

test("a teacher sees the lesson, its place, the module bar, and Previous / Next across modules", { skip }, async () => {
  const w = await rttWorld("lesson-view");
  try {
    const k = await course(w);
    const first = html(await open(asTeacher(w), k.s, k.a));
    const t1 = text(first);
    assert.match(t1, /Alpha lesson/);
    assert.match(t1, /Module 1: Planning/);
    assert.match(t1, /Lesson 1 of 3/);
    assert.match(t1, /0 of 2 lessons marked done by you/, "the bar is the module's lessons only");
    assert.match(t1, /First line/);
    assert.ok(first.includes("&lt;b&gt;not markup&lt;/b&gt;"), "the body is text, never markup");
    assert.ok(!/<b>not markup/.test(first));
    assert.match(t1, /Mark done/);
    assert.ok(!hrefs(first).some((h) => h.endsWith(`/lesson/${k.a}`) && /rel="prev"/.test(first)), "no Previous on the first lesson");
    assert.ok(!/rel="prev"/.test(first));
    assert.ok(hrefs(first).includes(`/rtt/subject/${k.s}/lesson/${k.b}`), "Next goes to the second lesson");
    assert.ok(/progressbar/.test(first), "the module bar is announced as a progressbar");

    // Across the module boundary: Beta -> Gamma; Gamma has Previous and no Next.
    const mid = html(await open(asTeacher(w), k.s, k.b));
    assert.match(text(mid), /Lesson 2 of 3/);
    assert.ok(hrefs(mid).includes(`/rtt/subject/${k.s}/lesson/${k.a}`) && hrefs(mid).includes(`/rtt/subject/${k.s}/lesson/${k.c}`));
    const last = html(await open(asTeacher(w), k.s, k.c));
    const t3 = text(last);
    assert.match(t3, /Module 2: Practice/);
    assert.match(t3, /Lesson 3 of 3/);
    assert.match(t3, /That was the last lesson of this subject\./);
    assert.match(t3, /Back to subject/);
    assert.ok(!/rel="next"/.test(last));
    assert.match(t3, /This lesson has no written content yet\./, "a lesson with no body says so");
  } finally {
    signIn(null);
    await w.cleanup();
  }
});

test("the lesson must be this subject's, and the subject one she is shown: everything else is 404", { skip }, async () => {
  const w = await rttWorld("lesson-scope");
  try {
    const home = await course(w);
    const far = await course(w, { zoneId: w.zoneYId }); // another zone she never began
    const retired = await course(w, { zoneId: w.zoneId, active: false });
    const t = asTeacher(w);

    assert.equal((await open(t, home.s, far.a)).kind, "notFound", "a lesson of another subject under this subject's URL");
    assert.equal((await open(t, far.s, far.a)).kind, "notFound", "another zone's subject she never began");
    assert.equal((await open(t, retired.s, retired.a)).kind, "notFound", "a retired subject");
    assert.equal((await open(t, "not-a-uuid", home.a)).kind, "notFound");
    assert.equal((await open(t, home.s, "not-a-uuid")).kind, "notFound");
    assert.equal((await open(t, home.s, randomUUID())).kind, "notFound", "no such lesson");
    assert.equal((await open(t, randomUUID(), home.a)).kind, "notFound", "no such subject");

    // A subject she STARTED stays readable after she moves to another zone (AP-B); one she never started goes.
    await w.c.query(`INSERT INTO rtt_progress (user_id, rtt_lesson_id) VALUES ($1, $2)`, [w.teacher.id, home.a]);
    const moved = await w.addTeacher("Mover", w.zoneYId);
    const school = (await w.c.query(`SELECT school_id FROM teachers WHERE id = $1`, [moved.teacherId])).rows[0].school_id as string;
    await w.c.query(`UPDATE teachers SET school_id = $2 WHERE id = $1`, [w.teacherId, school]);
    const untouched = await course(w); // her OLD zone, never started
    assert.equal((await open(t, home.s, home.b)).kind, "returned", "kept after the move");
    assert.equal((await open(t, untouched.s, untouched.a)).kind, "notFound", "not started, no longer her place");
    assert.equal((await open(t, far.s, far.a)).kind, "returned", "her new place");
  } finally {
    signIn(null);
    await w.cleanup();
  }
});

test("staff read the lesson with no tick; an admin also sees a retired subject; a member and anonymous get nothing", { skip }, async () => {
  const w = await rttWorld("lesson-staff");
  try {
    const home = await course(w);
    const retired = await course(w, { zoneId: w.zoneId, active: false });
    for (const u of [w.admin, w.mentor, w.observer]) {
      const page = html(await open({ id: u.id, role: u.role }, home.s, home.a));
      assert.ok(!hasForm(page), `${u.role} has no mark-done form`);
      // The preview: the learner's button is there but inert, so a click posts nothing.
      assert.match(page, /<button[^>]*type="button"[^>]*disabled[^>]*>\s*Mark done/, `${u.role} sees the action switched off`);
      assert.match(page, /data-preview/);
      assert.match(text(page), /You are viewing this lesson as staff/);
      assert.match(text(page), /Alpha lesson/);
    }
    assert.equal((await open({ id: w.admin.id, role: "programme_admin" }, retired.s, retired.a)).kind, "returned", "an administrator sees a retired subject");
    for (const u of [w.mentor, w.observer]) assert.equal((await open({ id: u.id, role: u.role }, retired.s, retired.a)).kind, "notFound", `${u.role} does not see a retired subject`);

    const member = await w.user("Member", "member");
    assert.equal((await open({ id: member.id, role: "member" }, home.s, home.a)).kind, "notFound", "a member with no RTT place is shown nothing");
    const anon = await open(null, home.s, home.a);
    assert.deepEqual(anon, { kind: "redirect", location: "/login" });
  } finally {
    signIn(null);
    await w.cleanup();
  }
});

test("marking from the lesson comes back to it and the page shows it done; undo removes it; out of scope writes nothing", { skip }, async () => {
  const { markProgressAction } = await actions();
  const w = await rttWorld("lesson-mark");
  try {
    const home = await course(w);
    const far = await course(w, { zoneId: w.zoneYId });
    const ticks = async (id: string) => Number((await w.c.query(`SELECT count(*) FROM rtt_progress WHERE rtt_lesson_id = $1 AND user_id = $2`, [id, w.teacher.id])).rows[0].count);
    signIn(asTeacher(w));

    // From the lesson page: back to the lesson.
    const done = await outcome(() => markProgressAction(form({ kind: "lesson", itemId: home.a, done: "true", from: "lesson" })));
    assert.deepEqual(done, { kind: "redirect", location: `/rtt/subject/${home.s}/lesson/${home.a}` });
    assert.equal(await ticks(home.a), 1);
    const after = text(html(await open(asTeacher(w), home.s, home.a)));
    assert.match(after, /1 of 2 lessons marked done by you/);
    assert.match(after, /Undo/);
    assert.match(after, /Done/);

    // Without `from` it goes where it always went (the subject's module).
    const plain = await outcome(() => markProgressAction(form({ kind: "lesson", itemId: home.b, done: "true" })));
    assert.equal(plain.kind, "redirect");
    assert.match((plain as { location: string }).location, new RegExp(`^/rtt/subject/${home.s}\\?open=1#module-1$`));

    // `from` cannot send her anywhere else: the path is built on the server.
    const evil = await outcome(() => markProgressAction(form({ kind: "lesson", itemId: home.c, done: "true", from: "https://evil.example/" })));
    assert.match((evil as { location: string }).location, new RegExp(`^/rtt/subject/${home.s}\\?open=2`));

    // Undo.
    const undone = await outcome(() => markProgressAction(form({ kind: "lesson", itemId: home.a, done: "false", from: "lesson" })));
    assert.deepEqual(undone, { kind: "redirect", location: `/rtt/subject/${home.s}/lesson/${home.a}` });
    assert.equal(await ticks(home.a), 0);

    // A lesson of a subject she is not shown: 404, nothing written.
    assert.equal((await outcome(() => markProgressAction(form({ kind: "lesson", itemId: far.a, done: "true", from: "lesson" })))).kind, "notFound");
    assert.equal(await ticks(far.a), 0);
    // A lesson that does not exist.
    assert.equal((await outcome(() => markProgressAction(form({ kind: "lesson", itemId: randomUUID(), done: "true" })))).kind, "notFound");
    // Anonymous.
    signIn(null);
    assert.deepEqual(await outcome(() => markProgressAction(form({ kind: "lesson", itemId: home.a, done: "true" }))), { kind: "redirect", location: "/login" });
    assert.equal(await ticks(home.a), 0);
  } finally {
    signIn(null);
    await w.cleanup();
  }
});
