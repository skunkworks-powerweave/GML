// What a teacher whose teachers row is inactive but who keeps a live grant is
// OFFERED, and what her RTT lookups see (spec 172, BQ-20).
//
// auth() keeps her session as a "member" and flags it (SessionUser.recordInactive;
// the lock-out rule and that role are in role-deactivation-live-grants.test.ts).
// The menu and dashboard are then those of a member -- no teacher surface --
// with Training from her programme role, the dashboard audit row says why its
// role is member, and the RTT lookups that read her teachers row must treat the
// inactive row as absent.
//
// Executed: the real (authenticated) layout, /menu, the dashboard, rttScope
// and attendanceOf, against the test database, signed in through the stub that
// answers with the session auth() gives her.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { h, render, request, withAppRouter, openingTags, attr, decodeEntities } from "./_ui.js";
import { needsDatabase, withClient, tag } from "./_harness.js";
import { fixture } from "./_admin-fixture.js";
import { closeAppDb, signIn } from "./_server-actions.js";
import { rttWorld } from "./_rtt-world.js";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const webRequire = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const appDb = () => (webRequire("@gml/db") as typeof import("@gml/db")).db;
const layout = () => import("../../apps/web/src/app/(authenticated)/layout.tsx");
const menu = () => import("../../apps/web/src/app/(authenticated)/menu/page.tsx");
const dashboard = () => import("../../apps/web/src/app/(authenticated)/dashboard/page.tsx");
const text = (html: string) => decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");
const hrefs = (html: string) => new Set(openingTags(html, "a").map((a) => attr(a, "href")));

/** A teacher login with a school, a teachers row and a live trainer role. */
async function trainer(c: import("pg").Client, f: ReturnType<typeof fixture>, t: string, active: boolean) {
  const district = await f.row("districts", { name: `D ${t}`, code: t.slice(-12) });
  const zone = await f.row("zones", { district_id: district, name: `Z ${t}` });
  const school = await f.row("schools", { zone_id: zone, name: `S ${t}`, code: `s${t.slice(-11)}` });
  const user = await f.user("teacher", "dolkar");
  const teacher = await f.row("teachers", { school_id: school, full_name: `Dolkar ${t}`, user_id: user, active });
  const programme = await f.row("programmes", { code: `T${t.slice(-22)}`, name: `P ${t}`, workflow: "tracking" });
  const cohort = await f.row("cohorts", { programme_id: programme, code: "C1", label: `C1 ${t}` });
  await f.row("programme_staff", { user_id: user, programme_id: programme, staff_role: "trainer" });
  return { user, teacher, programme, cohort, c };
}

test("her menu is the base role's plus Training, on the desktop sidebar, the phone tabs and /menu; an active teacher's is unchanged", { skip }, async () => {
  const { default: Layout } = await layout();
  const { default: Menu } = await menu();
  await withClient(async (c) => {
    const t = tag("bq20-nav");
    const f = fixture(c, t);
    try {
      const w = await trainer(c, f, t, false);
      // The redesigned teacher shell offers destinations (/teaching, not /teaching/classes);
      // /menu is her whole NAV_BY_ROLE. Hrefs only: no class or label is asserted.
      const shell = async (device: "desktop" | "mobile") => {
        request.cookies = { "gml-device": device };
        return hrefs(await render(withAppRouter(await Layout({ children: h("p", null, "page") }))));
      };
      const teacherPages = ["/teaching", "/teaching/classes", "/teaching/marks", "/rtt", "/observation", "/mentorship", "/uploads", "/repo", "/forms"];

      signIn({ id: w.user, role: "member", recordInactive: true });
      const sidebar = await shell("desktop");
      for (const keep of ["/dashboard", "/inbox", "/training"]) assert.ok(sidebar.has(keep), `${keep} stays`);
      for (const gone of teacherPages) assert.ok(!sidebar.has(gone), `${gone} is not offered`);

      const tabs = await shell("mobile");
      for (const keep of ["/dashboard", "/inbox", "/training", "/menu"]) assert.ok(tabs.has(keep), `${keep} stays on the phone tabs`);
      for (const gone of teacherPages) assert.ok(!tabs.has(gone), `${gone} is not a phone tab`);

      request.cookies = { "gml-device": "mobile" };
      const phone = hrefs(await render(withAppRouter(await Menu())));
      assert.ok(phone.has("/training") && !phone.has("/teaching/classes") && !phone.has("/mentorship"), "the phone menu agrees");

      signIn({ id: w.user, role: "teacher" });
      const active = await shell("desktop");
      for (const keep of ["/teaching", "/rtt", "/mentorship", "/training"]) assert.ok(active.has(keep), `${keep}: an active teacher keeps hers`);
      const activeTabs = await shell("mobile");
      for (const keep of ["/teaching", "/rtt", "/training"]) assert.ok(activeTabs.has(keep), `${keep}: and her phone tabs`);
      request.cookies = { "gml-device": "mobile" };
      const activeMenu = hrefs(await render(withAppRouter(await Menu())));
      for (const keep of ["/teaching/classes", "/mentorship", "/training"]) assert.ok(activeMenu.has(keep), `${keep}: and her whole menu`);
    } finally {
      signIn(null);
      await f.cleanup();
    }
  });
});

test("her dashboard shows none of a teacher's cards, and an active teacher's still does", { skip }, async () => {
  const { default: Dashboard } = await dashboard();
  await withClient(async (c) => {
    const t = tag("bq20-dash");
    const f = fixture(c, t);
    try {
      const w = await trainer(c, f, t, false);
      request.cookies = { "gml-device": "desktop" };
      signIn({ id: w.user, role: "member", recordInactive: true });
      assert.doesNotMatch(text(await render(withAppRouter(await Dashboard()))), /My uploads|Open quizzes/);
      signIn({ id: w.user, role: "teacher" });
      assert.match(text(await render(withAppRouter(await Dashboard()))), /My uploads/);

      // The audit row is written after the render (void): wait for both.
      let rows: Array<{ metadata: unknown }> = [];
      for (let i = 0; i < 40 && rows.length < 2; i++) {
        rows = (await c.query(`SELECT metadata FROM audit_log WHERE user_id = $1 AND action = 'dashboard.viewed' ORDER BY created_at, id`, [w.user])).rows;
        if (rows.length < 2) await new Promise((r) => setTimeout(r, 50));
      }
      assert.deepEqual(
        rows.map((r) => r.metadata),
        [{ role: "member", recordInactive: true }, { role: "teacher" }],
        "the first view says why its role is member; an active teacher's row is unchanged",
      );
    } finally {
      signIn(null);
      await f.cleanup();
    }
  });
});

test("an inactive teachers row is no place and no attendance for her RTT pages", { skip }, async () => {
  const { rttScope } = await import("../../apps/web/src/lib/rtt/scope.ts");
  const { attendanceOf } = await import("../../apps/web/src/lib/rtt/progress.ts");
  const w = await rttWorld("bq20rtt");
  try {
    const session = await w.session(await w.subject(), { sequence: 1 });
    await w.c.query(`INSERT INTO rtt_attendance (rtt_session_id, teacher_id, status) VALUES ($1, $2, 'present')`, [session, w.teacherId]);
    const db = appDb() as never;
    const actor = { id: w.teacher.id, role: "teacher" };

    assert.ok((await rttScope(db, actor)).place, "an active teacher has her place");
    assert.equal((await attendanceOf(db, w.teacher.id, [session])).get(session), "present");

    await w.c.query("UPDATE teachers SET active = false WHERE id = $1", [w.teacherId]);
    assert.equal((await rttScope(db, actor)).place, null, "inactive: as with no teacher record");
    assert.equal((await attendanceOf(db, w.teacher.id, [session])).size, 0, "and none of her attendance");
  } finally {
    await w.c.query(`DELETE FROM rtt_attendance WHERE teacher_id = $1`, [w.teacherId]);
    await w.cleanup();
  }
});
