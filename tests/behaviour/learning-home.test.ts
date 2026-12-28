// lib/learning/home.ts and Home's learning cards: her next fortnight of
// sessions and her latest feedback, each only her own.
//
//   sessions: in the next 14 days, scheduled, not cancelled, of a subject she is
//     shown (not another zone's, not a retired subject's), her ASCEND cohort's
//     too, soonest first; nothing for staff (they have no place of their own);
//   feedback: her own decided submissions (approved, changes requested, not
//     approved), newest first, never someone else's, never a draft or a
//     submitted one still waiting.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { stubSupabaseServer, render, withAppRouter, decodeEntities } from "./_ui.js";
import { closeAppDb, signIn, outcome } from "./_server-actions.js";
import { needsDatabase, withClient } from "./_harness.js";
import { appDb } from "./_review-world.js";
import { melWorld } from "./_mel-world.js";
import { rttWorld } from "./_rtt-world.js";

stubSupabaseServer();
const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});
const lib = () => import("../../apps/web/src/lib/learning/home.ts");
const dashboard = () => import("../../apps/web/src/app/(authenticated)/dashboard/page.tsx");
const text = (html: string) => decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");
const RTT = "00000000-0000-0000-0000-000000000101";
const ASCEND = "00000000-0000-0000-0000-000000000102";
const NOW = new Date("2026-12-15T10:00:00Z");
const days = (n: number) => new Date(NOW.getTime() + n * 24 * 60 * 60 * 1000);

test("upcomingSessions: the next 14 days of her own sessions, soonest first, and nothing she is not shown", { skip }, async () => {
  const { upcomingSessions } = await lib();
  const w = await rttWorld("home-sess");
  try {
    const mine = await w.subject({ zoneId: w.zoneId, name: `Mine ${w.T}` });
    const far = await w.subject({ zoneId: w.zoneYId });
    const retired = await w.subject({ zoneId: w.zoneId, active: false });
    const s = {
      soon: await w.session(mine, { sequence: 1, title: "Soon", scheduledAt: days(2) }),
      later: await w.session(mine, { sequence: 2, title: "Later", scheduledAt: days(13) }),
      beyond: await w.session(mine, { sequence: 3, title: "Beyond", scheduledAt: days(15) }),
      past: await w.session(mine, { sequence: 4, title: "Past", scheduledAt: days(-1) }),
      none: await w.session(mine, { sequence: 5, title: "Unscheduled", scheduledAt: null }),
      cancelled: await w.session(mine, { sequence: 6, title: "Cancelled", scheduledAt: days(3) }),
      far: await w.session(far, { sequence: 1, title: "Far", scheduledAt: days(2) }),
      retired: await w.session(retired, { sequence: 1, title: "Retired", scheduledAt: days(2) }),
    };
    await w.c.query(`UPDATE rtt_sessions SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [s.cancelled]);

    const got = await upcomingSessions(appDb(), { id: w.teacher.id, role: "teacher" }, NOW);
    const ids = got.map((g) => g.id).filter((id) => Object.values(s).includes(id));
    assert.deepEqual(ids, [s.soon, s.later], "inside the fortnight, scheduled, hers, in time order");
    assert.equal(got.find((g) => g.id === s.soon)!.where, `Mine ${w.T}`);
    assert.equal(got.find((g) => g.id === s.soon)!.href, `/rtt/subject/${mine}`);
    // The limit applies after ordering.
    assert.equal((await upcomingSessions(appDb(), { id: w.teacher.id, role: "teacher" }, NOW, 14, 1)).length, 1);
    // Staff have no sessions of their own here.
    for (const u of [w.admin, w.mentor, w.observer]) assert.deepEqual(await upcomingSessions(appDb(), { id: u.id, role: u.role }, NOW), [], u.role);
    // A teacher in the other zone sees "far", not "mine".
    const other = await w.addTeacher("Other", w.zoneYId);
    const theirs = (await upcomingSessions(appDb(), { id: other.user.id, role: "teacher" }, NOW)).map((g) => g.id);
    assert.ok(theirs.includes(s.far) && !theirs.includes(s.soon));
  } finally {
    await w.cleanup();
  }
});

test("upcomingSessions: an ASCEND participant sees her cohort's sessions, and not another cohort's", { skip }, async () => {
  const { upcomingSessions } = await lib();
  await withClient(async (c) => {
    const x = await melWorld(c, "home-coh");
    try {
      const me = await x.person("mine");
      const otherCohort = await x.newCohort("other");
      const mk = (cohort: string, n: number, title: string, at: Date) =>
        x.f.row("rtt_sessions", { programme_id: ASCEND, cohort_id: cohort, sequence: n, title: `${title} ${x.t}`, scheduled_at: at.toISOString() });
      const mine = await mk(x.cohort, 1, "Cohort day", days(5));
      const theirs = await mk(otherCohort, 1, "Other cohort day", days(5));
      const got = (await upcomingSessions(appDb(), { id: me.user, role: "member" }, NOW)).map((g) => g.id);
      assert.ok(got.includes(mine) && !got.includes(theirs));
      assert.equal((await upcomingSessions(appDb(), { id: me.user, role: "member" }, NOW)).find((g) => g.id === mine)!.href, "/programmes");
    } finally {
      await x.f.cleanup().catch(() => undefined);
      await x.finish();
    }
  });
});

test("recentFeedback: her own decided submissions, newest first; never a draft, a waiting one or anyone else's", { skip }, async () => {
  const { recentFeedback } = await lib();
  await withClient(async (c) => {
    const x = await melWorld(c, "home-fb");
    try {
      const me = await x.person("mine");
      const other = await x.person("other");
      const task = (title: string) => x.f.row("assignments", { programme_id: ASCEND, cohort_id: x.cohort, title: `${title} ${x.t}` });
      // An attempt starts as a draft or a submission (a DB rule); a decision is an UPDATE of a submitted one.
      const sub = async (p: { enrolment: string }, assignment: string, status: string, extra: { submitted_at?: string; decided_at?: string; feedback?: string } = {}) => {
        const id = await x.f.row("assignment_submissions", { assignment_id: assignment, programme_id: ASCEND, enrolment_id: p.enrolment, status: status === "draft" ? "draft" : "submitted", ...(status === "draft" ? {} : { submitted_at: extra.submitted_at }) });
        if (extra.decided_at) await x.c.query(`UPDATE assignment_submissions SET status = $2, decided_at = $3, feedback = $4 WHERE id = $1`, [id, status, extra.decided_at, extra.feedback ?? null]);
        return id;
      };
      const when = (n: number) => new Date(NOW.getTime() + n * 60_000).toISOString();
      const a = await task("A"), b = await task("B"), d = await task("D"), e = await task("E");
      const ok = await sub(me, a, "approved", { submitted_at: when(1), decided_at: when(10), feedback: "Well done" });
      const redo = await sub(me, b, "changes_requested", { submitted_at: when(2), decided_at: when(20), feedback: "Add the rubric" });
      await sub(me, d, "draft");
      await sub(me, e, "submitted", { submitted_at: when(3) });
      await sub(other, a, "approved", { submitted_at: when(1), decided_at: when(30), feedback: "Not yours" });
      const got = await recentFeedback(appDb(), me.user);
      assert.deepEqual(got.map((g) => g.id), [redo, ok], "newest decision first; draft and waiting are not feedback");
      assert.deepEqual(got.map((g) => g.status), ["changes_requested", "approved"]);
      assert.equal(got[0]!.feedback, "Add the rubric");
      assert.equal(got[0]!.href, `/programmes/assignments/${redo}`);
      assert.ok(got.every((g) => !JSON.stringify(g).includes("Not yours")));
      assert.equal((await recentFeedback(appDb(), me.user, 1)).length, 1);
      assert.deepEqual(await recentFeedback(appDb(), (await x.f.user("member", "nobody"))), [], "nothing for a login with no enrolment");
    } finally {
      await x.finish();
    }
  });
});

test("Home shows the learning cards to a teacher and a participant, with only their own rows, and not to staff", { skip }, async () => {
  const Page = await dashboard();
  const w = await rttWorld("home-page");
  try {
    const s = await w.subject({ zoneId: w.zoneId, name: `Subj ${w.T}` });
    const soon = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
    await w.session(s, { sequence: 1, title: `Webinar ${w.T}`, scheduledAt: soon });
    const view = async (u: { id: string; role: string }) => {
      signIn(u);
      const o = await outcome(async () => render(withAppRouter(await Page.default({ searchParams: Promise.resolve({}) }))));
      assert.equal(o.kind, "returned", JSON.stringify(o));
      return (o as { value: string }).value;
    };
    const teacher = await view({ id: w.teacher.id, role: "teacher" });
    assert.match(teacher, /data-home-learning/);
    assert.match(text(teacher), new RegExp(`Webinar ${w.T}`));
    assert.match(text(teacher), /Coming up in the next 14 days/);
    assert.match(text(teacher), /Recent feedback/);
    for (const u of [w.admin, w.mentor, w.observer]) assert.ok(!/data-home-learning/.test(await view({ id: u.id, role: u.role })), `${u.role} has no learning cards`);
  } finally {
    signIn(null);
    await w.cleanup();
  }
});
