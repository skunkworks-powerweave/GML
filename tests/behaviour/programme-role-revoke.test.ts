// Revoking a programme role now (spec 172, RT-16): the action needs a reason,
// revokes and audits in one transaction, and the database removes the role's
// session duties from today on, keeping past ones.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { needsDatabase, withClient, tag } from "./_harness.js";
import { fixture, form, redirectOf } from "./_admin-fixture.js";
import { closeAppDb, signIn } from "./_server-actions.js";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});
const DAY = 86_400_000;

test("a role is revoked with a reason, its future duties go, its past ones stay, and it is audited", { skip }, async () => {
  const { revokeProgrammeRoleAction } = await import("../../apps/web/src/app/(authenticated)/admin/programme-staff/[id]/revoke/actions.ts");
  await withClient(async (c) => {
    const t = tag("role-revoke");
    const f = fixture(c, t);
    try {
      const programme = await f.row("programmes", { code: `T${t.slice(-22)}`, name: `P ${t}`, workflow: "tracking" });
      const cohort = await f.row("cohorts", { programme_id: programme, code: "C1", label: `C1 ${t}` });
      const session = (n: number) =>
        f.row("rtt_sessions", { programme_id: programme, cohort_id: cohort, sequence: Math.abs(n), title: `S${n} ${t}`, scheduled_at: new Date(Date.now() + n * DAY) });
      const [past, soon] = [await session(-2), await session(3)];
      const trainer = await f.user("member", "trainer");
      const role = await f.row("programme_staff", { user_id: trainer, programme_id: programme, staff_role: "trainer", valid_from: "2026-01-01" });
      for (const s of [past, soon]) await f.row("session_staff", { rtt_session_id: s, programme_staff_id: role, user_id: trainer, responsibility: "trainer" });
      const PAGE = `/admin/programme-staff/${role}/revoke`;
      const revoke = (fields: Record<string, string>, who: { id: string; role: string }) => {
        signIn(who);
        return redirectOf(revokeProgrammeRoleAction(form({ programmeStaffId: role, ...fields })));
      };
      const admin = { id: await f.user("programme_admin", "pa"), role: "programme_admin" };

      assert.equal(await revoke({ reason: "" }, admin), `${PAGE}?error=reason`);
      assert.equal(await revoke({ reason: "Left" }, { id: trainer, role: "member" }), "/forbidden");
      assert.equal(await revoke({ reason: "Moved to another district" }, admin), `${PAGE}?done=revoked`);
      const live = (await c.query(`SELECT rtt_session_id FROM session_staff WHERE programme_staff_id = $1 AND removed_at IS NULL`, [role])).rows;
      assert.deepEqual(live.map((r) => r.rtt_session_id), [past], "the future duty is removed, the past one kept");
      const audit = (await c.query(`SELECT metadata FROM audit_log WHERE action = 'programme_staff.revoked' AND entity_id = $1`, [role])).rows;
      assert.equal(audit.length, 1);
      assert.equal(audit[0].metadata.removedDuties, 1);
      assert.equal(await revoke({ reason: "again" }, admin), `${PAGE}?error=alreadyRevoked`);
      void soon;
    } finally {
      signIn(null);
      await f.cleanup();
    }
  });
});
