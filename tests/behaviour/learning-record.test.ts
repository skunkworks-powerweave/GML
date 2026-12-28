// My record (lib/learning/record.ts, /record) and the observation lifecycle timeline
// (lib/observation/timeline.ts).
//
//   - everything is the signed-in person's own: another teacher's ticks, quizzes and observation
//     cycles never appear, and nothing takes an id from the request;
//   - Mentorship and Observation are "locked" without their section grant, and a locked section reads
//     nothing (the page says so and offers the unlock); with the grant they show her mentor and cycles;
//   - the learning numbers equal her own progress bars, the quiz list her own attempts;
//   - the timeline says who and when for each step, marks the first step not yet done as "next", a
//     pending sign-off as "next" and a sent-back one as "needs attention", and never carries what was
//     written in a form;
//   - no score, pass mark or rank is shown anywhere on the page.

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
const rec = () => import("../../apps/web/src/lib/learning/record.ts");
const tl = () => import("../../apps/web/src/lib/observation/timeline.ts");
const page = () => import("../../apps/web/src/app/(authenticated)/record/page.tsx");
const text = (html: string) => decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");

type W = Awaited<ReturnType<typeof rttWorld>>;
async function cycle(w: W, teacherId: string, observer: string | null, code: string) {
  const id = (await w.c.query(`INSERT INTO observation_cycles (code, teacher_id, observer_id, kind, status, scheduled_at) VALUES ($1, $2, $3, 'developmental', 'nominated', now() + interval '3 days') RETURNING id`, [code, teacherId, observer])).rows[0].id as string;
  return id;
}
async function dropCycles(w: W, ids: string[]) {
  if (!ids.length) return;
  await w.c.query(`DELETE FROM approvals WHERE item_type = 'observation_signoff' AND item_id = ANY($1::uuid[])`, [ids]);
  await w.c.query(`DELETE FROM observation_evidence WHERE cycle_id = ANY($1::uuid[])`, [ids]);
  await w.c.query(`DELETE FROM observation_forms WHERE cycle_id = ANY($1::uuid[])`, [ids]);
  await w.c.query(`DELETE FROM observation_cycles WHERE id = ANY($1::uuid[])`, [ids]);
}

test("timeline: who and when per step; the first step not done is next; sign-off pending is next, sent back needs attention; no form text", { skip }, async () => {
  const { cycleTimelines } = await tl();
  const w = await rttWorld("rec-tl");
  const cycles: string[] = [];
  try {
    const c = await cycle(w, w.teacherId, w.observer.id, `OBS-TL-${w.T}`);
    cycles.push(c);
    const states = async () => Object.fromEntries((await cycleTimelines(appDb(), [c])).get(c)!.events.map((e) => [e.key, e.state]));

    // Nominated and scheduled (a time was set); nothing else yet: the pre-form is next.
    assert.deepEqual(await states(), { nominated: "done", scheduled: "done", pre: "current", observed: "todo", post: "todo", signoff: "todo" });

    await w.c.query(`INSERT INTO observation_forms (cycle_id, kind, responses, submitted_by_user_id) VALUES ($1, 'pre', '{"secret":"PRIVATE-PRE-TEXT"}', $2)`, [c, w.teacher.id]);
    await w.c.query(`INSERT INTO observation_evidence (cycle_id, caption) VALUES ($1, 'a')`, [c]);
    assert.deepEqual(await states(), { nominated: "done", scheduled: "done", pre: "done", observed: "current", post: "todo", signoff: "todo" });

    await w.c.query(`INSERT INTO observation_forms (cycle_id, kind, responses, submitted_by_user_id) VALUES ($1, 'observer', '{"secret":"PRIVATE-OBS-TEXT"}', $2)`, [c, w.observer.id]);
    await w.c.query(`INSERT INTO observation_forms (cycle_id, kind, responses, submitted_by_user_id) VALUES ($1, 'post', '{"secret":"PRIVATE-POST-TEXT"}', $2)`, [c, w.teacher.id]);
    assert.deepEqual(await states(), { nominated: "done", scheduled: "done", pre: "done", observed: "done", post: "done", signoff: "todo" });

    // Sign-off requested: waiting is the next step. Sent back: needs attention. Approved: done.
    await w.c.query(`INSERT INTO approvals (item_type, item_id, status, submitted_by_user_id) VALUES ('observation_signoff', $1, 'pending', $2)`, [c, w.teacher.id]);
    assert.equal((await states()).signoff, "current");
    await w.c.query(`UPDATE approvals SET status = 'changes_requested', decided_at = now(), decided_by_user_id = $2, comment = 'PRIVATE-COMMENT' WHERE item_id = $1`, [c, w.mentor.id]);
    assert.equal((await states()).signoff, "attention");
    await w.c.query(`INSERT INTO approvals (item_type, item_id, status, submitted_by_user_id, submitted_at) VALUES ('observation_signoff', $1, 'pending', $2, now() + interval '1 minute')`, [c, w.teacher.id]);
    await w.c.query(`UPDATE approvals SET status = 'approved', decided_at = now() + interval '2 minutes', decided_by_user_id = $2 WHERE item_id = $1 AND status = 'pending'`, [c, w.mentor.id]);
    assert.equal((await states()).signoff, "done");

    const events = (await cycleTimelines(appDb(), [c])).get(c)!.events;
    const byKey = Object.fromEntries(events.map((e) => [e.key, e]));
    assert.equal(byKey.pre!.by, w.teacher.name, "who did the pre-form");
    assert.equal(byKey.observed!.by, w.observer.name, "who scored it");
    assert.deepEqual(byKey.observed!.detail, { evidence: 1 });
    assert.deepEqual(byKey.signoff!.detail, { decision: "approved" });
    assert.ok(!JSON.stringify(events).includes("PRIVATE"), "no form text and no approver comment");
  } finally {
    await dropCycles(w, cycles);
    await w.cleanup();
  }
});

test("myRecord: her own rows only; Mentorship and Observation are locked without their grant, and show her own with it", { skip }, async () => {
  const { myRecord } = await rec();
  const w = await rttWorld("rec-lib");
  const cycles: string[] = [];
  try {
    const s = await w.subject({ zoneId: w.zoneId, name: `Subj ${w.T}` });
    const m = await w.module(s, 1, "Planning");
    const l1 = await w.lesson(m, 1, "A");
    await w.lesson(m, 2, "B");
    const q = await w.quiz(s, { title: `Quiz ${w.T}` });
    const stranger = await w.addTeacher("Stranger");
    await w.c.query(`INSERT INTO rtt_progress (user_id, rtt_lesson_id) VALUES ($1, $2)`, [w.teacher.id, l1]);
    await w.c.query(`INSERT INTO rtt_progress (user_id, rtt_lesson_id) VALUES ($1, $2)`, [stranger.user.id, l1]);
    await w.submission(q.id, w.teacher.id, 40, false);
    await w.submission(q.id, w.teacher.id, 80, true);
    await w.submission(q.id, stranger.user.id, 10, false);
    cycles.push(await cycle(w, w.teacherId, w.observer.id, `OBS-A-${w.T}`));
    cycles.push(await cycle(w, stranger.teacherId, w.observer.id, `OBS-B-${w.T}`));

    const mine = await myRecord(appDb(), { id: w.teacher.id, role: "teacher" });
    assert.equal(mine.hasTeacher, true);
    assert.deepEqual(mine.learning!.subjects.filter((x) => x.subjectId === s).map((x) => [x.lessonsDone, x.lessonsTotal]), [[1, 2]], "her own ticks, not the other teacher's");
    assert.deepEqual(mine.quizzes.map((x) => [x.title, x.attempts, x.passed]), [[`Quiz ${w.T}`, 2, true]]);
    assert.equal(mine.mentorship, "locked");
    assert.equal(mine.observation, "locked", "no cycle, not even a count, without the grant");

    await w.grant(w.teacher.id, "mentorship");
    await w.grant(w.teacher.id, "observation");
    const open = await myRecord(appDb(), { id: w.teacher.id, role: "teacher" });
    assert.ok(Array.isArray(open.mentorship) && open.mentorship.length === 1, "her one active mentor");
    assert.ok(Array.isArray(open.observation));
    assert.deepEqual((open.observation as Array<{ code: string }>).map((x) => x.code), [`OBS-A-${w.T}`], "her own cycle, never the other teacher's");

    // A login with no teacher row has nothing from the two gated sections.
    const member = await w.user("Member", "member");
    const none = await myRecord(appDb(), { id: member.id, role: "member" });
    assert.deepEqual({ t: none.hasTeacher, l: none.learning, m: none.mentorship, o: none.observation, q: none.quizzes.length }, { t: false, l: null, m: null, o: null, q: 0 });
    // A mentor who is not a teacher sees none of her mentee's record through this page.
    const asMentor = await myRecord(appDb(), { id: w.mentor.id, role: "mentor" });
    assert.deepEqual({ t: asMentor.hasTeacher, l: asMentor.learning, o: asMentor.observation }, { t: false, l: null, o: null });
  } finally {
    await dropCycles(w, cycles);
    await w.cleanup();
  }
});

test("the page: her sections, locked ones offer the unlock, unlocked ones show her cycle's timeline; no score text; a login with nothing sees an empty page", { skip }, async () => {
  const Page = await page();
  const w = await rttWorld("rec-page");
  const cycles: string[] = [];
  try {
    const s = await w.subject({ zoneId: w.zoneId, name: `Subj ${w.T}` });
    const m = await w.module(s, 1, "Planning");
    const l = await w.lesson(m, 1, "A");
    await w.lesson(m, 2, "B");
    await w.c.query(`INSERT INTO rtt_progress (user_id, rtt_lesson_id) VALUES ($1, $2)`, [w.teacher.id, l]);
    cycles.push(await cycle(w, w.teacherId, w.observer.id, `OBS-P-${w.T}`));
    const open = async (u: { id: string; role: string } | null) => {
      signIn(u);
      return outcome(async () => render(withAppRouter(await Page.default())));
    };

    const first = (await open({ id: w.teacher.id, role: "teacher" })) as { kind: string; value: string };
    assert.equal(first.kind, "returned", JSON.stringify(first).slice(0, 200));
    assert.match(first.value, /data-section="learning"/);
    assert.match(text(first.value), /1 of 2 lessons marked done by you/);
    assert.match(first.value, /role="progressbar"/);
    assert.match(first.value, /data-locked="mentorship"/);
    assert.match(first.value, /data-locked="observation"/);
    assert.ok(first.value.includes("/gate/observation?next=%2Frecord"), "the unlock returns here");
    assert.ok(!first.value.includes(`OBS-P-${w.T}`), "locked: the cycle code is not even rendered");
    assert.match(first.value, /data-record-visibility/, "says who else can see what");

    await w.grant(w.teacher.id, "observation");
    await w.grant(w.teacher.id, "mentorship");
    const second = (await open({ id: w.teacher.id, role: "teacher" })) as { kind: string; value: string };
    assert.equal(second.kind, "returned");
    assert.ok(second.value.includes(`OBS-P-${w.T}`));
    assert.match(second.value, /data-timeline/);
    assert.match(text(second.value), /Pre-observation form/);
    assert.doesNotMatch(second.value, /data-locked=/);
    for (const html of [first.value, second.value]) assert.ok(!/score|pass mark|rank/i.test(text(html)), "no score text");

    const member = await w.user("Member", "member");
    const empty = (await open({ id: member.id, role: "member" })) as { kind: string; value: string };
    assert.equal(empty.kind, "returned");
    assert.match(text(empty.value), /There is nothing to show yet/);
    assert.equal((await open(null)).kind, "redirect");
  } finally {
    signIn(null);
    await dropCycles(w, cycles);
    await w.cleanup();
  }
});
