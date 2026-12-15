// A mentor's "needs attention" list (lib/learning/attention.ts, /mentorship/attention).
//
//   - only a mentor's own ACTIVE pairings (not paused ones, not another mentor's,
//     not an inactive teacher), and only for a mentor login: every other role gets null / 404;
//   - never started, then idle past 30 days, then recently active; a mentee with no login is
//     listed with no flag; the lesson count is hers alone and equals her own bar;
//   - the Home to-do counts the flagged ones and only while the mentorship section is unlocked.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { stubSupabaseServer, render, withAppRouter, decodeEntities } from "./_ui.js";
import { closeAppDb, signIn, outcome } from "./_server-actions.js";
import { needsDatabase } from "./_harness.js";
import { appDb } from "./_review-world.js";
import { rttWorld } from "./_rtt-world.js";

stubSupabaseServer();
const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});
const lib = () => import("../../apps/web/src/lib/learning/attention.ts");
const page = () => import("../../apps/web/src/app/(authenticated)/mentorship/attention/page.tsx");
const dashboard = () => import("../../apps/web/src/app/(authenticated)/dashboard/page.tsx");
const text = (html: string) => decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");
const NOW = new Date();
const ago = (days: number) => new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000).toISOString();

test("menteeAttention: own active mentees, never started then idle then recent; others are not shown; non-mentors get nothing", { skip }, async () => {
  const { menteeAttention } = await lib();
  const w = await rttWorld("att-lib");
  const extra: string[] = [];
  try {
    const s = await w.subject({ zoneId: w.zoneId, name: `Subj ${w.T}` });
    const m = await w.module(s, 1, "Planning");
    const a = await w.lesson(m, 1, "A"), b = await w.lesson(m, 2, "B");
    // The world's own mentee (w.teacher) has done nothing. Three more mentees of the same mentor.
    const idle = await w.addTeacher("Idle");
    const fresh = await w.addTeacher("Fresh");
    const paused = await w.addTeacher("Paused");
    const gone = await w.addTeacher("Gone");
    const stranger = await w.addTeacher("Stranger");
    const mentorRow = (await w.c.query(`SELECT id FROM mentors WHERE user_id = $1`, [w.mentor.id])).rows[0].id as string;
    const pair = async (teacherId: string, status: string, mentor = mentorRow) =>
      extra.push((await w.c.query(`INSERT INTO mentor_pairings (mentor_id, teacher_id, status, started_at) VALUES ($1, $2, $3, now() - interval '30 days') RETURNING id`, [mentor, teacherId, status])).rows[0].id as string);
    await pair(idle.teacherId, "active");
    await pair(fresh.teacherId, "active");
    await pair(paused.teacherId, "paused");
    await pair(gone.teacherId, "active");
    await w.c.query(`UPDATE teachers SET active = false WHERE id = $1`, [gone.teacherId]);
    // Another mentor's mentee.
    const other = await w.user("OtherMentor", "mentor");
    const otherRow = (await w.c.query(`INSERT INTO mentors (user_id, name, base_location) VALUES ($1, $2, 'Leh') RETURNING id`, [other.id, `Other Mentor Row ${w.T}`])).rows[0].id as string;
    await pair(stranger.teacherId, "active", otherRow);
    try {
      const tick = (user: string, lesson: string, when: string) => w.c.query(`INSERT INTO rtt_progress (user_id, rtt_lesson_id, completed_at) VALUES ($1, $2, $3)`, [user, lesson, when]);
      await tick(idle.user.id, a, ago(45));
      await tick(fresh.user.id, a, ago(2));
      await tick(fresh.user.id, b, ago(1));
      await tick(paused.user.id, a, ago(100));

      const rows = (await menteeAttention(appDb(), { id: w.mentor.id, role: "mentor" }, NOW))!;
      const mine = rows.filter((r) => [`Teacher Row ${w.T}`, `Idle Row ${w.T}`, `Fresh Row ${w.T}`, `Paused Row ${w.T}`, `Gone Row ${w.T}`, `Stranger Row ${w.T}`].includes(r.name));
      assert.deepEqual(mine.map((r) => r.name), [`Teacher Row ${w.T}`, `Idle Row ${w.T}`, `Fresh Row ${w.T}`], "never started, then idle, then recent; not paused, inactive or another mentor's");
      assert.deepEqual(mine.map((r) => r.flags), [["never_started"], ["idle"], []]);
      assert.deepEqual(mine.map((r) => [r.lessonsDone, r.lessonsTotal]).slice(1), [[1, 2], [2, 2]], "her own count of the lessons she is shown");
      assert.equal(mine[1]!.lastActivity!.toISOString().slice(0, 10), ago(45).slice(0, 10));

      // Activity outside the subjects she is shown does not count: a quiz of a school subject, a tick in a retired subject.
      const lonely = await w.addTeacher("Lonely");
      await pair(lonely.teacherId, "active");
      const retired = await w.subject({ zoneId: w.zoneId, active: false });
      const rm = await w.module(retired, 1, "Old"); const rl = await w.lesson(rm, 1, "Old lesson");
      await tick(lonely.user.id, rl, ago(1));
      const classSubject = (await w.c.query(`INSERT INTO subjects (name, code) VALUES ($1, $2) RETURNING id`, [`Class subject ${w.T}`, `CS${w.T}`.slice(0, 16)])).rows[0].id as string;
      const loose = (await w.c.query(`INSERT INTO quizzes (slug, title, subject_id, pass_threshold, active) VALUES ($1, 'Loose', $2, 50, true) RETURNING id`, [`loose-${w.T}`, classSubject])).rows[0].id as string;
      await w.c.query(`INSERT INTO quiz_submissions (quiz_id, user_id, score, passed) VALUES ($1, $2, 90, true)`, [loose, lonely.user.id]);
      try {
        const l = (await menteeAttention(appDb(), { id: w.mentor.id, role: "mentor" }, NOW))!.find((r) => r.teacherId === lonely.teacherId)!;
        assert.deepEqual({ flags: l.flags, last: l.lastActivity }, { flags: ["never_started"], last: null }, "only the subjects she is shown count");
      } finally {
        await w.c.query(`DELETE FROM quiz_submissions WHERE quiz_id = $1`, [loose]);
        await w.c.query(`DELETE FROM quizzes WHERE id = $1`, [loose]);
        await w.c.query(`DELETE FROM subjects WHERE id = $1`, [classSubject]);
      }

      // A mentee with no login: listed, no flag, nothing to count.
      const nl = await w.addTeacher("NoLogin");
      await w.c.query(`UPDATE teachers SET user_id = NULL WHERE id = $1`, [nl.teacherId]);
      await pair(nl.teacherId, "active");
      const row = (await menteeAttention(appDb(), { id: w.mentor.id, role: "mentor" }, NOW))!.find((r) => r.teacherId === nl.teacherId)!;
      assert.deepEqual({ login: row.hasLogin, flags: row.flags, total: row.lessonsTotal }, { login: false, flags: [], total: 0 });

      // Not a mentor login: nothing at all, whoever she is. A mentor whose record is inactive has an empty list.
      for (const u of [w.admin, w.teacher, w.observer]) assert.equal(await menteeAttention(appDb(), { id: u.id, role: u.role }, NOW), null, u.role);
      assert.equal(await menteeAttention(appDb(), { id: other.id, role: "member" }, NOW), null);
      await w.c.query(`UPDATE mentors SET active = false WHERE id = $1`, [mentorRow]);
      assert.deepEqual(await menteeAttention(appDb(), { id: w.mentor.id, role: "mentor" }, NOW), []);
    } finally {
      await w.c.query(`DELETE FROM mentor_pairings WHERE id = ANY($1::uuid[])`, [extra]);
      await w.c.query(`DELETE FROM mentors WHERE id = $1`, [otherRow]);
    }
  } finally {
    await w.cleanup();
  }
});

test("the page is a mentor's alone; Home counts the flagged mentees only while the mentorship section is unlocked", { skip }, async () => {
  const Page = await page();
  const Home = await dashboard();
  const w = await rttWorld("att-page");
  try {
    const s = await w.subject({ zoneId: w.zoneId, name: `Subj ${w.T}` });
    const m = await w.module(s, 1, "Planning");
    await w.lesson(m, 1, "A");
    const open = async (u: { id: string; role: string } | null) => {
      signIn(u);
      return outcome(async () => render(withAppRouter(await Page.default())));
    };
    const o = (await open({ id: w.mentor.id, role: "mentor" })) as { kind: string; value: string };
    assert.equal(o.kind, "returned", JSON.stringify(o).slice(0, 200));
    assert.match(o.value, /data-attention/);
    assert.ok(o.value.includes(`data-mentee="${w.teacherId}"`));
    assert.match(text(o.value), /Not started/);
    assert.ok(!/score|pass mark|rank/i.test(text(o.value)), "no score text");
    assert.ok(o.value.includes(`href="/mentorship/${(await w.c.query(`SELECT id FROM mentor_pairings WHERE teacher_id = $1`, [w.teacherId])).rows[0].id}"`), "links to the pairing");
    for (const u of [w.admin, w.teacher, w.observer]) assert.equal((await open({ id: u.id, role: u.role })).kind, "notFound", `${u.role} gets a 404`);
    assert.equal((await open(null)).kind, "redirect");

    const home = async () => {
      signIn({ id: w.mentor.id, role: "mentor" });
      const r = await outcome(async () => render(withAppRouter(await Home.default({ searchParams: Promise.resolve({}) }))));
      assert.equal(r.kind, "returned", JSON.stringify(r).slice(0, 200));
      return text((r as { value: string }).value);
    };
    assert.doesNotMatch(await home(), /mentees? needs? a word/, "section locked: no row");
    await w.grant(w.mentor.id, "mentorship");
    assert.match(await home(), /1 of your mentees needs a word/, "unlocked: the flagged mentee is counted");
  } finally {
    signIn(null);
    await w.cleanup();
  }
});
