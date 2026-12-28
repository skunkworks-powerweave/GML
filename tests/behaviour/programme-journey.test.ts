// The ASCEND journey on /programmes (lib/programmes/journey.ts), and the
// assignment to-do an RTT teacher now gets on Home.
//
//   - the journey is derived from her own records: a step is done only when its
//     own record says so, the first step still to do is the active one, a
//     questionnaire step names its task state and never a score;
//   - /programmes renders it as an ordered list with exactly one current step;
//   - an RTT-only teacher has no /programmes (404, unchanged) but her open
//     assignment now appears on Home and leads to /programmes/assignments.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { stubSupabaseServer, render, withAppRouter, decodeEntities } from "./_ui.js";
import { closeAppDb, signIn, outcome } from "./_server-actions.js";
import { needsDatabase, withClient } from "./_harness.js";
import { melWorld } from "./_mel-world.js";
import { rttWorld } from "./_rtt-world.js";

stubSupabaseServer();
const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});
const journey = () => import("../../apps/web/src/lib/programmes/journey.ts");
const page = () => import("../../apps/web/src/app/(authenticated)/programmes/page.tsx");
const todos = () => import("../../apps/web/src/app/(authenticated)/dashboard/programme-todos.ts");
const text = (html: string) => decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");
const RTT = "00000000-0000-0000-0000-000000000101";

const states = (steps: Array<{ key: string; state: string }>) => steps.map((s) => `${s.key}:${s.state}`);

test("ascendJourney: done only by its own record, one active step, no score, ended enrolments skip what is left", async () => {
  const { ascendJourney } = await journey();
  const base = { enrolmentStatus: "active" as const, phaseStatuses: [] as string[] };
  const tk = (consent: string, baseline?: string, endline?: string) => [
    { key: "consent", state: consent },
    ...(baseline ? [{ key: "baseline", state: baseline }] : []),
    ...(endline ? [{ key: "endline", state: endline }] : []),
  ];

  // Just enrolled: only the first step is done; consent is the one to do.
  assert.deepEqual(states(ascendJourney({ ...base, tasks: tk("not_started", "consent_needed") })), [
    "enrolled:done", "consent:active", "baseline:todo", "sessions:todo", "endline:todo", "completion:todo",
  ]);
  // Consent sent, awaiting verification: still the consent step, with that state as the hint.
  const waiting = ascendJourney({ ...base, tasks: tk("awaiting_verification", "consent_needed") });
  assert.deepEqual(waiting[1], { key: "consent", state: "active", hint: { task: "awaiting_verification" } });
  // Verified, baseline open: the baseline is next.
  const open = ascendJourney({ ...base, tasks: tk("verified", "not_started") });
  assert.deepEqual(states(open).slice(0, 3), ["enrolled:done", "consent:done", "baseline:active"]);
  assert.deepEqual(open[2]!.hint, { task: "not_started" });
  // Baseline submitted; sessions under way (1 of 2 phases): the sessions step is active and says how far.
  const mid = ascendJourney({ ...base, phaseStatuses: ["completed", "in_progress"], tasks: tk("verified", "submitted", "not_yet_available") });
  assert.deepEqual(states(mid), ["enrolled:done", "consent:done", "baseline:done", "sessions:active", "endline:todo", "completion:todo"]);
  assert.deepEqual(mid[3]!.hint, { phases: { done: 1, total: 2 } });
  assert.deepEqual(mid[4]!.hint, { task: "not_yet_available" });
  // An exempt phase counts as closed; every phase closed is a done step; the endline is then next.
  const phasesDone = ascendJourney({ ...base, phaseStatuses: ["completed", "exempt"], tasks: tk("verified", "submitted", "not_started") });
  assert.deepEqual(states(phasesDone).slice(3), ["sessions:done", "endline:active", "completion:todo"]);
  // A LATER record never finishes an EARLIER step: an endline submitted with no baseline leaves the baseline to do.
  const odd = ascendJourney({ ...base, tasks: tk("verified", "not_started", "submitted") });
  assert.deepEqual(states(odd).slice(2, 5), ["baseline:active", "sessions:todo", "endline:done"]);
  // Completed: every step done.
  assert.deepEqual(states(ascendJourney({ enrolmentStatus: "completed", phaseStatuses: [], tasks: tk("verified", "submitted", "submitted") })).filter((s) => !s.endsWith(":done")), []);
  // Not completed: nothing is active, what was never done is skipped, the end says why.
  const nc = ascendJourney({ enrolmentStatus: "not_completed", phaseStatuses: ["completed", "incomplete"], tasks: tk("verified", "submitted") });
  assert.deepEqual(states(nc), ["enrolled:done", "consent:done", "baseline:done", "sessions:skipped", "endline:skipped", "completion:skipped"]);
  assert.deepEqual(nc[5]!.hint, { status: "not_completed" });
  assert.ok(!nc.some((s) => s.state === "active"), "an ended enrolment has no current step");
  // No step ever carries a number but its phase count: nothing resembling a score.
  assert.ok(![...open, ...mid, ...nc].some((s) => s.hint && JSON.stringify(s.hint).match(/score|pass|rank|percent/i)));
});

test("/programmes shows her journey as an ordered list with one current step", { skip }, async () => {
  const P = await page();
  await withClient(async (c) => {
    const x = await melWorld(c, "jr-page");
    try {
      const me = await x.person("jo");
      await x.consent(me, "verified");
      const render_ = async (user: { id: string; role: string }) => {
        signIn(user);
        return outcome(async () => render(withAppRouter(await P.default())));
      };
      const out = (await render_({ id: me.user, role: "member" })) as { kind: string; value: string };
      assert.equal(out.kind, "returned");
      const html = out.value;
      assert.match(html, /data-journey/);
      const j = html.slice(html.indexOf("data-journey"), html.indexOf("data-mel-tasks"));
      assert.equal((j.match(/aria-current="step"/g) ?? []).length, 1, "exactly one current step");
      assert.equal((j.match(/<li\b/g) ?? []).length, 6, "six steps");
      const t = text(j);
      assert.match(t, /Your ASCEND journey/);
      assert.ok(t.indexOf("Enrolled") < t.indexOf("Consent form") && t.indexOf("Consent form") < t.indexOf("Baseline questionnaire") && t.indexOf("Baseline questionnaire") < t.indexOf("Sessions and phases") && t.indexOf("Sessions and phases") < t.indexOf("Endline questionnaire") && t.indexOf("Endline questionnaire") < t.indexOf("Completion"));
      assert.ok(!/score|pass mark|rank|percent|%/i.test(t), "no score text in the journey");
    } finally {
      signIn(null);
      await x.finish();
    }
  });
});

test("an RTT teacher's open assignment reaches her Home and leads to the assignments page", { skip }, async () => {
  const { programmeTodos } = await todos();
  const { getTranslations } = await import("next-intl/server");
  const w = await rttWorld("jr-todo");
  try {
    const t = await getTranslations("home.dashboard");
    // The programme-wide assignment of the RTT programme (every enrolled teacher's), requiring no review.
    const id = (await w.c.query(`INSERT INTO assignments (programme_id, title, requires_review) VALUES ($1, $2, true) RETURNING id`, [RTT, `Lesson plan ${w.T}`])).rows[0].id as string;
    try {
      const mine = await programmeTodos(t, w.teacher.id, () => "d");
      const row = mine.find((r) => r.id.endsWith(`:${id}`));
      assert.ok(row, JSON.stringify(mine));
      assert.equal(row!.href, "/programmes/assignments");
      assert.match(row!.text, new RegExp(`Lesson plan ${w.T}`));
      // Staff with no enrolment get nothing from it.
      assert.deepEqual((await programmeTodos(t, w.observer.id, () => "d")).filter((r) => r.id.endsWith(`:${id}`)), []);
    } finally {
      await w.c.query(`DELETE FROM assignments WHERE id = $1`, [id]);
    }
  } finally {
    await w.cleanup();
  }
});

test("the RTT hub links to My assignments for a teacher who has some, and for nobody else", { skip }, async () => {
  const { default: Hub } = await import("../../apps/web/src/app/(authenticated)/rtt/page.tsx");
  const w = await rttWorld("jr-hub");
  try {
    const hub = async (user: { id: string; role: string }) => {
      signIn(user);
      const o = await outcome(async () => render(withAppRouter(await Hub({ searchParams: Promise.resolve({}) }))));
      assert.equal(o.kind, "returned");
      return (o as { value: string }).value;
    };
    const link = (html: string) => /href="\/programmes\/assignments"/.test(html);
    const teacher = { id: w.teacher.id, role: "teacher" };
    assert.equal(link(await hub(teacher)), false, "none to do, no link");
    const id = (await w.c.query(`INSERT INTO assignments (programme_id, title, requires_review) VALUES ($1, $2, true) RETURNING id`, [RTT, `Plan ${w.T}`])).rows[0].id as string;
    try {
      assert.equal(link(await hub(teacher)), true, "an assignment of her programme: linked");
      assert.match(text(await hub(teacher)), /My assignments/);
      assert.equal(link(await hub({ id: w.admin.id, role: "programme_admin" })), false, "staff have no enrolment of their own");
      assert.equal(link(await hub({ id: w.mentor.id, role: "mentor" })), false);
    } finally {
      await w.c.query(`DELETE FROM assignments WHERE id = $1`, [id]);
    }
  } finally {
    signIn(null);
    await w.cleanup();
  }
});
