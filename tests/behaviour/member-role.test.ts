// The `member` role (spec 172, F1-06/F2-04): an administrator can give it, and
// it grants nothing of its own -- a member's dashboard shows none of a
// teacher's records, only her training duties when she holds some.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { request, stubSupabaseServer, render, withAppRouter, decodeEntities } from "./_ui.js";
import { needsDatabase, withClient, tag } from "./_harness.js";
import { fixture, form } from "./_admin-fixture.js";
import { closeAppDb, signIn } from "./_server-actions.js";

stubSupabaseServer();
const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});
const actions = () => import("../../apps/web/src/app/(authenticated)/admin/users/actions.ts");
const dashboard = () => import("../../apps/web/src/app/(authenticated)/dashboard/page.tsx");
const text = (html: string) => decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");

test("a programme admin creates a member login and moves a teacher to member", { skip }, async () => {
  const { createUserAction, setRoleAction } = await actions();
  await withClient(async (c) => {
    const t = tag("member");
    const f = fixture(c, t);
    try {
      signIn({ id: await f.user("programme_admin", "padmin"), role: "programme_admin" });
      const newId = randomUUID();
      f.defer(`DELETE FROM users WHERE id = $1`, [newId]);
      request.supabaseAdmin = {
        auth: { admin: { createUser: async () => ({ data: { user: { id: newId } }, error: null }), deleteUser: async () => ({ data: {}, error: null }) } },
      };
      const r = await createUserAction(undefined, form({ email: `trainer.${t}@example.test`, name: "Trainer", role: "member", password: "long enough pass" }));
      assert.equal(r.error, undefined, JSON.stringify(r));
      assert.equal((await c.query(`SELECT role FROM users WHERE id = $1`, [newId])).rows[0].role, "member");

      const other = await f.user("teacher", "moved");
      const moved = await setRoleAction(undefined, form({ userId: other, role: "member" }));
      assert.equal(moved.error, undefined, JSON.stringify(moved));
      assert.equal((await c.query(`SELECT role FROM users WHERE id = $1`, [other])).rows[0].role, "member");
    } finally {
      request.supabaseAdmin = undefined;
      signIn(null);
      await f.cleanup();
    }
  });
});

test("a member's dashboard shows no teacher records; with a duty it points to Training", { skip }, async () => {
  const { default: Dashboard } = await dashboard();
  await withClient(async (c) => {
    const t = tag("member-dash");
    const f = fixture(c, t);
    try {
      const member = await f.user("member", "trainer");
      signIn({ id: member, role: "member" });
      request.cookies = { "gml-device": "desktop" };
      const before = text(await render(withAppRouter(await Dashboard())));
      assert.doesNotMatch(before, /My uploads|Open quizzes|training sessions? you are staffed on/, "no teacher stats, no duty yet");

      const programme = await f.row("programmes", { code: `T${t.slice(-22)}`, name: `P ${t}`, workflow: "tracking" });
      const cohort = await f.row("cohorts", { programme_id: programme, code: "C1", label: `C1 ${t}` });
      const session = await f.row("rtt_sessions", { programme_id: programme, cohort_id: cohort, sequence: 1, title: `S ${t}`, scheduled_at: new Date(Date.now() + 86_400_000) });
      const role = await f.row("programme_staff", { user_id: member, programme_id: programme, staff_role: "trainer" });
      await f.row("session_staff", { rtt_session_id: session, programme_staff_id: role, user_id: member, responsibility: "trainer" });
      const after = await render(withAppRouter(await Dashboard()));
      assert.match(text(after), /1 training session you are staffed on/);
      assert.ok(after.includes('href="/training"'));
    } finally {
      signIn(null);
      await f.cleanup();
    }
  });
});
