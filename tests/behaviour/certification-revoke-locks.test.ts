// Revoking a certification while its holder's role is edited or staffed: no
// deadlock (spec 172 review DB-5; the lock order is in _post/022's header).
//
// The revoke action used to lock the certification and then, through the
// database's follow-up, the roles on it; a role's own edit locks its row first
// and reaches the certification afterwards (programme_staff_certified), so the
// two met head-on and Postgres aborted one with 40P01 (the revoke reported
// error=failed). Both now go role first, then certification.
//
// The real revoke action runs against a held role row, so its first lock is
// where it waits; the other writer then does what the grid does (lock the row,
// then write every field) or what staffing a session does.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "pg";
import { DATABASE_URL, needsDatabase, withClient, tag } from "./_harness.js";
import { fixture, form, redirectOf } from "./_admin-fixture.js";
import { closeAppDb, signIn } from "./_server-actions.js";
import { day, trainingWorld } from "./_training-admin-world.js";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});
const revokeActions = () => import("../../apps/web/src/app/(authenticated)/admin/certifications/[id]/revoke/actions.ts");
type PgError = { code?: string; constraint?: string };

/** Resolve with `p`, or fail the test rather than hang if a deadlock is not broken. */
const within = <T>(ms: number, p: Promise<T>) =>
  Promise.race([p, new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`still waiting after ${ms} ms`)), ms).unref())]);

/**
 * Wait until `n` backends are waiting, directly or behind another waiter, on
 * the session with this pid (a second waiter for one row queues behind the first).
 */
async function waitBlockedBy(c: Client, pid: number, n: number): Promise<void> {
  const until = Date.now() + 10_000;
  while (Date.now() < until) {
    const { rows } = await c.query(
      `WITH RECURSIVE waiting(pid) AS (
         SELECT pid FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))
         UNION
         SELECT a.pid FROM pg_stat_activity a JOIN waiting w ON w.pid = ANY(pg_blocking_pids(a.pid))
       ) SELECT count(*)::int AS n FROM waiting`,
      [pid],
    );
    if (rows[0].n >= n) return;
    await new Promise((done) => setTimeout(done, 50));
  }
  assert.fail(`${n} backend(s) never started waiting on the held role`);
}

async function world(c: Client, t: string) {
  const f = fixture(c, t);
  const w = await trainingWorld(f, t);
  const dolkar = await w.teacherOf("Dolkar");
  const cert = await w.certify(dolkar, { certified_on: day(-60) });
  const role = await w.staff(dolkar.user, "indigenous_trainer", { certification_id: cert, valid_from: day(-30) });
  f.defer("DELETE FROM session_staff WHERE programme_staff_id = $1", [role]);
  return { f, w, dolkar, cert, role, here: `/admin/certifications/${cert}/revoke` };
}

test("DB-5: a revoke and a grid-style edit of the role resting on the certification do not deadlock", { skip }, async () => {
  const { revokeCertificationAction } = await revokeActions();
  await withClient(async (c) => {
    const grid = new Client({ connectionString: DATABASE_URL });
    await grid.connect();
    const { f, w, cert, role, here } = await world(c, tag("lock-edit"));
    try {
      const gridPid = (await grid.query("SELECT pg_backend_pid() AS pid")).rows[0].pid as number;
      // The grid's update: the row is locked first, ...
      await grid.query("BEGIN");
      await grid.query("SELECT 1 FROM programme_staff WHERE id = $1 FOR UPDATE", [role]);
      signIn({ id: w.admin, role: "programme_admin" });
      const revoking = redirectOf(revokeCertificationAction(form({ certificationId: cert, reason: "Left the programme" })));
      await waitBlockedBy(c, gridPid, 1);

      // ... then every field is written, the start date changed.
      let gridError: PgError | undefined;
      try {
        await grid.query("UPDATE programme_staff SET staff_role = staff_role, valid_from = $2 WHERE id = $1", [role, day(-31)]);
        await grid.query("COMMIT");
      } catch (err) {
        gridError = err as PgError;
        await grid.query("ROLLBACK").catch(() => undefined);
      }
      const redirect = await within(20_000, revoking);

      assert.equal(gridError?.code, undefined, `the edit was aborted: ${gridError?.code}`);
      assert.equal(redirect, `${here}?done=revoked`, "the revoke reported a failure (a deadlock aborts it with 40P01)");
      const row = (await c.query("SELECT valid_from::text AS valid_from, revoked_at, revoke_reason FROM programme_staff WHERE id = $1", [role])).rows[0];
      assert.deepEqual([row.valid_from, row.revoked_at !== null, row.revoke_reason], [day(-31), true, "certification revoked"]);
    } finally {
      signIn(null);
      await grid.query("ROLLBACK").catch(() => undefined);
      await grid.end();
      await f.cleanup();
    }
  });
});

test("DB-5: a revoke and the staffing of a session by the role resting on the certification do not deadlock", { skip }, async () => {
  const { revokeCertificationAction } = await revokeActions();
  await withClient(async (c) => {
    const holder = new Client({ connectionString: DATABASE_URL });
    const staffing = new Client({ connectionString: DATABASE_URL });
    await holder.connect();
    await staffing.connect();
    const { f, w, dolkar, cert, role, here } = await world(c, tag("lock-duty"));
    try {
      const session = await w.session(5);
      const holderPid = (await holder.query("SELECT pg_backend_pid() AS pid")).rows[0].pid as number;
      await holder.query("BEGIN");
      await holder.query("SELECT 1 FROM programme_staff WHERE id = $1 FOR UPDATE", [role]);
      signIn({ id: w.admin, role: "programme_admin" });
      const revoking = redirectOf(revokeCertificationAction(form({ certificationId: cert, reason: "Left the programme" })));
      await waitBlockedBy(c, holderPid, 1);
      const duty = staffing
        .query("INSERT INTO session_staff (rtt_session_id, programme_staff_id, user_id, responsibility) VALUES ($1, $2, $3, 'trainer')", [session, role, dolkar.user])
        .then(
          () => undefined,
          (err: PgError) => err,
        );
      await waitBlockedBy(c, holderPid, 2);
      await holder.query("COMMIT");

      const [redirect, dutyError] = await within(20_000, Promise.all([revoking, duty]));
      assert.equal(redirect, `${here}?done=revoked`, "the revoke reported a failure (a deadlock aborts it with 40P01)");
      // Either order is right (the duty is refused, or placed and then removed); a deadlock is not.
      assert.ok(dutyError === undefined || dutyError.constraint === "session_staff_consistent", `the staffing failed with ${dutyError?.code}`);
      const live = (await c.query("SELECT 1 FROM session_staff WHERE programme_staff_id = $1 AND removed_at IS NULL", [role])).rowCount;
      assert.equal(live, 0, "no duty survives the revoke");
    } finally {
      signIn(null);
      await holder.query("ROLLBACK").catch(() => undefined);
      await holder.end();
      await staffing.end();
      await f.cleanup();
    }
  });
});
