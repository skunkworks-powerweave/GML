// The staff workspace, the training observation form and the merged menu
// (spec 172, RT-18/RT-19/RT-20) -- through the real pages and server action.
//
// /training lists only the login's own live duties, with what each lets her
// do: a trainer on an RTT session also reads its material (RT-21). The
// observation form is the staffed observer's alone; a draft can be saved
// again, a submission is final, and each write is audited in its transaction.
// A reviewer sees how many attempts wait for her review (AP-E); nobody else
// sees a count. The menu gains Training only with a live programme role, and
// is otherwise exactly what it was.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { signIn, outcome, form, closeAppDb, type TestUser } from "./_server-actions.js";
import { render, withAppRouter, decodeEntities, openingTags, attr } from "./_ui.js";
import { needsDatabase, withClient, tag } from "./_harness.js";
import { fixture } from "./_admin-fixture.js";
import { rttWorld, type RttWorld } from "./_rtt-world.js";
import { reviewWorld, type Who } from "./_review-world.js";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const RTT = "00000000-0000-0000-0000-000000000101";
const workspace = () => import("../../apps/web/src/app/(authenticated)/training/page.tsx");
const observePage = () => import("../../apps/web/src/app/(authenticated)/training/observe/[sessionId]/page.tsx");
const observeActions = () => import("../../apps/web/src/app/(authenticated)/training/observe/[sessionId]/actions.ts");
const nav = () => import("../../apps/web/src/config/nav.ts");
const text = (html: string) => decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");

async function page(who: TestUser, load: () => Promise<unknown>) {
  signIn(who);
  return outcome(async () => render(withAppRouter(await (load as () => Promise<React.ReactElement>)())));
}
const html = (r: Awaited<ReturnType<typeof page>>) => {
  assert.equal(r.kind, "returned", JSON.stringify(r));
  return String((r as { value: unknown }).value);
};

type Staffed = { staffIds: string[]; dutyIds: string[] };

/** A programme role and a duty on `sessionId` for `who`; recorded for cleanup. */
async function staff(w: RttWorld, rec: Staffed, who: TestUser, role: string, duty: string, sessionId: string) {
  const { rows } = await w.c.query(
    `INSERT INTO programme_staff (user_id, programme_id, staff_role, valid_from) VALUES ($1, $2, $3, current_date - 30) RETURNING id`,
    [who.id, RTT, role],
  );
  rec.staffIds.push(rows[0].id);
  const d = await w.c.query(
    `INSERT INTO session_staff (rtt_session_id, programme_staff_id, user_id, responsibility) VALUES ($1, $2, $3, $4) RETURNING id`,
    [sessionId, rows[0].id, who.id, duty],
  );
  rec.dutyIds.push(d.rows[0].id);
  return d.rows[0].id as string;
}

async function withWorld(body: (w: RttWorld, rec: Staffed) => Promise<void>) {
  const w = await rttWorld("trainws");
  const rec: Staffed = { staffIds: [], dutyIds: [] };
  try {
    await body(w, rec);
  } finally {
    signIn(null);
    await w.c.query(`DELETE FROM training_observations WHERE observer_session_staff_id = ANY($1)`, [rec.dutyIds]);
    await w.c.query(`DELETE FROM rtt_attendance WHERE marked_by_user_id IN (SELECT user_id FROM session_staff WHERE id = ANY($1))`, [rec.dutyIds]);
    await w.c.query(`DELETE FROM session_staff WHERE id = ANY($1)`, [rec.dutyIds]);
    await w.c.query(`DELETE FROM programme_staff WHERE id = ANY($1)`, [rec.staffIds]);
    await w.cleanup();
  }
}

test("the menu gains Training only with a live programme role, and is otherwise unchanged for every role", async () => {
  const { navFor, sidebarFor, tabsFor, NAV_BY_ROLE, TABS_BY_ROLE, PRIMARY_NAV, PRIMARY_TABS } = await nav();
  for (const role of Object.keys(NAV_BY_ROLE) as Array<keyof typeof NAV_BY_ROLE>) {
    // No grant: exactly the redesign's menus -- its primary destinations where the role has them.
    assert.equal(navFor(role), NAV_BY_ROLE[role], `${role}: no grant, the same whole menu (/menu)`);
    const primary = PRIMARY_NAV[role];
    assert.deepEqual(sidebarFor(role), primary ? [{ section: "primary", items: primary }] : NAV_BY_ROLE[role], `${role}: the same sidebar`);
    assert.equal(tabsFor(role), PRIMARY_TABS[role] ?? TABS_BY_ROLE[role], `${role}: no grant, the same tabs`);

    // A grant adds its entry before More / Menu, and nothing else moves.
    const items = sidebarFor(role, { training: true }).flatMap((s) => s.items);
    assert.deepEqual(items.filter((i) => i.id === "training").map((i) => i.href), ["/training"], `${role}: Training in the sidebar`);
    if (primary) assert.equal(items.at(-1)!.id, primary.at(-1)!.id, `${role}: More stays last`);
    else assert.deepEqual(navFor(role, { training: true }).slice(1), NAV_BY_ROLE[role].slice(1), `${role}: only the first section changes`);
    const tabs = tabsFor(role, { programmes: true, training: true }).map((t) => t.id);
    assert.deepEqual(tabs.slice(-3, -1), ["my-programmes", "training"], `${role}: My programmes and Training before the last tab`);
    assert.ok(navFor(role, { programmes: true }).flatMap((s) => s.items).some((i) => i.href === "/programmes"), `${role}: a participant gets My programmes in /menu`);
  }
  // An administrator's Programmes (/admin/programmes) belongs to the role; a participant's My programmes (/programmes) to a grant. Two items.
  for (const role of ["super_admin", "programme_admin"] as const) {
    assert.ok(NAV_BY_ROLE[role].flatMap((s) => s.items).some((i) => i.id === "admin-programmes" && i.href === "/admin/programmes"), `${role}: Programmes with no grant`);
    const granted = sidebarFor(role, { programmes: true }).flatMap((s) => s.items);
    assert.deepEqual(granted.filter((i) => i.id === "admin-programmes" || i.id === "my-programmes").map((i) => [i.id, i.href]).sort(), [["admin-programmes", "/admin/programmes"], ["my-programmes", "/programmes"]], `${role}: both, distinct`);
  }
  assert.deepEqual(
    NAV_BY_ROLE.member.flatMap((s) => s.items).map((i) => i.href),
    ["/dashboard", "/inbox", "/settings"],
    "a member without duties: home, inbox, settings",
  );
});

test("/training lists her own live duties with what each allows, and nothing else", { skip }, async () => {
  await withWorld(async (w, rec) => {
    const subject = await w.subject();
    const s1 = await w.session(subject, { sequence: 1, title: `Webinar ${w.T}`, scheduledAt: new Date(Date.now() + 86_400_000) });
    const s2 = await w.session(subject, { sequence: 2, title: `Other ${w.T}`, scheduledAt: new Date(Date.now() + 2 * 86_400_000) });
    const trainer = await w.user("Trainer", "member");
    const assistant = await w.user("Helper", "member");
    const observer = await w.user("Watcher", "member");
    const helper = await w.user("Support", "member");
    const nobody = await w.user("Nobody", "member");
    const other = await w.user("Elsewhere", "member");
    await staff(w, rec, trainer, "trainer", "trainer", s1);
    await staff(w, rec, assistant, "assistant_trainer", "assistant_trainer", s1);
    await staff(w, rec, observer, "training_observer", "training_observer", s1);
    await staff(w, rec, helper, "support", "support", s1);
    await staff(w, rec, other, "trainer", "trainer", s2);
    const workspaceOf = async (who: TestUser) => html(await page(who, async () => (await workspace()).default()));

    const mine = await workspaceOf(trainer);
    assert.deepEqual(openingTags(mine, "li").map((t) => attr(t, "data-session-id")).filter(Boolean), [s1], "only her session");
    // AP-D: GML administrators record attendance; a trainer and an assistant view it.
    for (const [who, label] of [[trainer, "a trainer"], [assistant, "an assistant"]] as const) {
      const ws = await workspaceOf(who);
      assert.ok(ws.includes(`href="/attendance/${s1}"`), `${label} views the attendance`);
      assert.match(text(ws), /View attendance/, `${label}: the link says so`);
      assert.doesNotMatch(text(ws), /Take attendance/, `${label}: nothing offers to take it`);
    }
    assert.ok(!mine.includes(`/training/observe/${s1}`), "but does not observe");
    const watcher = await workspaceOf(observer);
    assert.ok(watcher.includes(`href="/training/observe/${s1}"`), "an observer observes");
    assert.ok(!watcher.includes(`href="/attendance/${s1}"`), "but has no attendance link");
    assert.ok(!(await workspaceOf(helper)).includes(`href="/attendance/${s1}"`), "nor has support");
    assert.match(text(html(await page(nobody, async () => (await workspace()).default()))), /You have no training duties at the moment/);
  });
});

test("only the staffed observer writes an observation; a draft saves again, a submission is final and audited", { skip }, async () => {
  await withWorld(async (w, rec) => {
    const subject = await w.subject();
    const s = await w.session(subject, { sequence: 1, title: `Session ${w.T}`, scheduledAt: new Date(Date.now() + 86_400_000) });
    const trainer = await w.user("Trainer", "member");
    const observer = await w.user("Watcher", "member");
    const helper = await w.user("Helper", "member");
    const trainerDuty = await staff(w, rec, trainer, "trainer", "trainer", s);
    await staff(w, rec, observer, "training_observer", "training_observer", s);
    const supportDuty = await staff(w, rec, helper, "support", "support", s);
    const open = (who: TestUser) =>
      page(who, async () =>
        (await observePage()).default({ params: Promise.resolve({ sessionId: s }), searchParams: Promise.resolve({}) }),
      );
    const post = async (who: TestUser, fields: Record<string, string>) => {
      signIn(who);
      const { saveObservationAction } = await observeActions();
      return outcome(() => saveObservationAction(form({ sessionId: s, ...fields })));
    };
    const back = `/training/observe/${s}`;

    assert.deepEqual(await open(trainer), { kind: "notFound" }, "the trainer cannot open the form");
    assert.deepEqual(await post(trainer, { observedId: trainerDuty, deliveryFeedback: "x" }), { kind: "notFound" });
    const form1 = html(await open(observer));
    assert.deepEqual(openingTags(form1, "section").map((t) => attr(t, "data-observed-id")).filter(Boolean), [trainerDuty], "the trainer, not the support duty");

    assert.deepEqual(await post(observer, { observedId: supportDuty, deliveryFeedback: "x" }), { kind: "redirect", location: `${back}?error=invalid` });
    assert.deepEqual(await post(observer, { observedId: trainerDuty, intent: "submit" }), { kind: "redirect", location: `${back}?error=empty` });
    assert.deepEqual(await post(observer, { observedId: trainerDuty, deliveryFeedback: "Clear voice", intent: "save" }), { kind: "redirect", location: `${back}?saved=1` });
    assert.deepEqual(
      await post(observer, { observedId: trainerDuty, deliveryFeedback: "Clear voice", recommendations: "More pair work", intent: "submit" }),
      { kind: "redirect", location: `${back}?submitted=1` },
    );
    const rows = (await w.c.query(`SELECT id, status, recommendations FROM training_observations WHERE observed_session_staff_id = $1`, [trainerDuty])).rows;
    assert.equal(rows.length, 1, "one observation of her, saved then submitted");
    assert.equal(rows[0].status, "submitted");
    assert.equal(rows[0].recommendations, "More pair work");
    const audit = (await w.c.query(`SELECT action FROM audit_log WHERE entity_id = $1 ORDER BY created_at`, [rows[0].id])).rows.map((r) => r.action);
    assert.deepEqual(audit, ["training.observation.saved", "training.observation.submitted"]);
    assert.deepEqual(await post(observer, { observedId: trainerDuty, deliveryFeedback: "Changed", intent: "save" }), { kind: "redirect", location: `${back}?error=submitted` });
    assert.match(text(html(await open(observer))), /Submitted .*More pair work/, "shown read-only once submitted");
  });
});

test("the material link appears for a trainer on an RTT session whose subject is active, and for no other duty (RT-21)", { skip }, async () => {
  await withWorld(async (w, rec) => {
    const f = fixture(w.c, w.T);
    try {
      const soon = new Date(Date.now() + 86_400_000);
      const s = await w.session(await w.subject(), { sequence: 1, title: `Webinar ${w.T}`, scheduledAt: soon });
      const retired = await w.session(await w.subject({ active: false }), { sequence: 1, title: `Retired ${w.T}`, scheduledAt: soon });
      const trainer = await w.user("Trainer", "member");
      await staff(w, rec, trainer, "trainer", "trainer", s);
      await staff(w, rec, trainer, "trainer", "trainer", retired);
      // A cohort session of a tracking programme: a trainer duty, and no RTT material.
      const programme = await f.row("programmes", { code: `W${w.T.slice(-22)}`, name: `Tracking ${w.T}`, workflow: "tracking" });
      const cohort = await f.row("cohorts", { programme_id: programme, code: "C1", label: `C1 ${w.T}` });
      const cohortSession = await f.row("rtt_sessions", { programme_id: programme, cohort_id: cohort, sequence: 1, title: `Cohort ${w.T}`, scheduled_at: soon });
      const role = await f.row("programme_staff", { user_id: trainer.id, programme_id: programme, staff_role: "trainer" });
      await f.row("session_staff", { rtt_session_id: cohortSession, programme_staff_id: role, user_id: trainer.id, responsibility: "trainer" });
      const workspaceOf = async (who: TestUser) => html(await page(who, async () => (await workspace()).default()));

      const mine = await workspaceOf(trainer);
      assert.deepEqual(openingTags(mine, "li").map((t) => attr(t, "data-session-id")).filter(Boolean).sort(), [s, retired, cohortSession].sort(), "all three duties are listed");
      assert.deepEqual(
        openingTags(mine, "a").map((t) => attr(t, "href")).filter((h) => h?.startsWith("/training/material/")),
        [`/training/material/${s}`],
        "the material of the RTT session only: not a retired subject's, not a cohort session's",
      );
      assert.match(text(mine), /Session material/);
      for (const [role, duty] of [["assistant_trainer", "assistant_trainer"], ["training_observer", "training_observer"], ["support", "support"]] as const) {
        const who = await w.user(role.replace(/_/g, ""), "member");
        await staff(w, rec, who, role, duty, s);
        assert.ok(!(await workspaceOf(who)).includes("/training/material/"), `${duty}: no material link`);
      }
    } finally {
      await f.cleanup();
    }
  });
});

test("a reviewer sees how many attempts wait for her review, linked to her queue; nobody else sees a count (AP-E)", { skip }, async () => {
  await withClient(async (c) => {
    const w = await reviewWorld(c, tag("trainrv"));
    try {
      const plain: Who = { id: await w.f.user("member", "plain"), role: "member" };
      await w.role(plain.id, w.c1, { reviews_submissions: false });
      const second: Who = { id: await w.f.user("member", "second"), role: "member" };
      await w.enrol(second.id, w.c1, "Second");
      const queue = `href="/approvals?type=assignment_submission"`;
      const workspaceOf = async (who: Who) => html(await page(who, async () => (await workspace()).default()));

      await w.attempt(w.dolma);
      const mine = await workspaceOf(w.trainer);
      assert.ok(mine.includes(queue), "her queue of attempts");
      assert.match(text(mine), /1 submission waits for your review/);
      await w.attempt(second);
      assert.match(text(await workspaceOf(w.trainer)), /2 submissions wait for your review/, "read on each request");
      const c2 = await workspaceOf(w.c2Trainer);
      assert.ok(c2.includes(queue), "a reviewer with nothing waiting keeps the link");
      assert.match(text(c2), /No submissions wait for your review/, "C1's attempts are not counted for C2's reviewer");

      for (const [who, label] of [
        [plain, "a trainer whose role does not review"],
        [w.admin, "an administrator (her queue is the Approvals item)"],
        [w.dolma, "the participant who sent one"],
      ] as const) {
        const ws = await workspaceOf(who);
        assert.ok(!ws.includes("/approvals"), `${label}: no link`);
        assert.doesNotMatch(text(ws), /for your review/, `${label}: no count`);
      }
      await c.query(`UPDATE programme_staff SET revoked_at = now(), revoke_reason = 't' WHERE id = $1`, [w.trainerRole]);
      assert.doesNotMatch(text(await workspaceOf(w.trainer)), /for your review/, "a revoked reviewer: no count on the next request");
    } finally {
      signIn(null);
      await w.cleanup();
    }
  });
});
