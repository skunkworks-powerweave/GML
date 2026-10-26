// The worker's nightly job runs programme completion's sweep (spec 172, AP-J), executed.
//
// Completion is evaluated at the commit of every write to the evidence
// (_post/025). What no write announces is time passing: a required session
// whose date goes by with every mark already taken. The sweep in the nightly
// retention job is what completes her then. It runs last in that job and in
// its own try, so a failing sweep is logged and neither fails the job nor
// stops its purges.
//
// Executed through the REAL worker (./_worker.ts) on the job
// scheduleDailyWork() enqueues. The worker's search path puts its world's
// schema first, so its purges touch only the world's copies; the sweep's
// function resolves the same way, to public's unless the world defines its own.

import { test } from "node:test";
import assert from "node:assert/strict";
import type { Client } from "pg";
import { needsDatabase, withClient, tag } from "./_harness.js";
import { fixture } from "./_admin-fixture.js";
import { withWorkerWorld, waitFor, type WorkerWorld } from "./_worker.js";

const skip = needsDatabase();

/** Run the nightly retention job through a real worker; the job row and the worker's output. */
async function nightlyJob(w: WorkerWorld) {
  const [job] = await w.q<{ id: string }>(
    `INSERT INTO ${w.schema}.jobs (queue, name, payload, dedupe_key, max_attempts)
     VALUES ('retention', 'deleteOldNotifications', '{}', $1, 2) RETURNING id`,
    [`retention:${tag("sweep")}`],
  );
  const worker = w.spawnWorker();
  const finished = await waitFor(async () => {
    const [j] = await w.q<{ status: string; last_error: string | null }>(`SELECT status, last_error FROM ${w.schema}.jobs WHERE id = $1`, [job!.id]);
    return j && !["queued", "running"].includes(j.status) ? j : null;
  }, 60_000);
  return { finished, worker };
}

/** A tracking programme whose one participant meets its rule once a scheduled session's time has passed. */
async function timePassingWorld(c: Client, t: string) {
  const f = fixture(c, t);
  const programme = await f.row("programmes", { code: `W${t.slice(-22)}`, name: `Sweep ${t}`, workflow: "tracking" });
  const cohort = await f.row("cohorts", { programme_id: programme, code: "C1", label: `C1 ${t}` });
  const admin = await f.user("programme_admin", "pa");
  const participant = await f.row("ascend_participants", { full_name: `Learner ${t}`, institution_kind: "na" });
  const enrolment = await f.row("programme_enrolments", { programme_id: programme, cohort_id: cohort, ascend_participant_id: participant });
  const session = await f.row("rtt_sessions", {
    programme_id: programme,
    cohort_id: cohort,
    sequence: 1,
    title: `Webinar ${t}`,
    scheduled_at: new Date(Date.now() + 3_600_000),
  });
  // The administrator marks her present (AP-D) while the session is still to come.
  await c.query(`INSERT INTO rtt_attendance (rtt_session_id, enrolment_id, status, marked_by_user_id) VALUES ($1, $2, 'present', $3)`, [
    session,
    enrolment,
    admin,
  ]);
  const rule = await f.row("completion_rules", { programme_id: programme, label: `Rule ${t}`, closes_enrolment: true, min_attendance_pct: 100 });
  await c.query(`INSERT INTO completion_rule_items (rule_id, programme_id, rtt_session_id) VALUES ($1, $2, $3)`, [rule, programme, session]);
  await c.query(`UPDATE completion_rules SET active = true WHERE id = $1`, [rule]);
  const completions = async () =>
    (await c.query(`SELECT method, rule_id FROM enrolment_completions WHERE enrolment_id = $1`, [enrolment])).rows as { method: string; rule_id: string }[];
  const cleanup = async () => {
    await c.query(`SET session_replication_role = replica`);
    try {
      await c.query(`DELETE FROM enrolment_completions WHERE programme_id = $1`, [programme]);
      await c.query(`DELETE FROM completion_rule_items WHERE programme_id = $1`, [programme]);
      await c.query(`DELETE FROM rtt_attendance WHERE rtt_session_id = $1`, [session]);
      await f.cleanup();
    } finally {
      await c.query(`SET session_replication_role = origin`);
    }
  };
  return { enrolment, session, rule, completions, cleanup };
}

test(
  "the nightly job's sweep completes an enrolment whose required session's time passed with no write",
  { skip, timeout: 120_000 },
  async () => {
    await withClient(async (c) => {
      const world = await timePassingWorld(c, tag("sweep-time"));
      try {
        assert.deepEqual(await world.completions(), [], "turning the rule on found the session still to be held");
        // Time passes: the session is behind us now, and nobody writes a mark, an attempt or a phase.
        await c.query(`UPDATE rtt_sessions SET scheduled_at = now() - interval '1 hour' WHERE id = $1`, [world.session]);
        assert.deepEqual(await world.completions(), []);

        await withWorkerWorld(async (w) => {
          const { finished, worker } = await nightlyJob(w);
          assert.equal(finished?.status, "succeeded", `the nightly job did not succeed:\n${finished?.last_error ?? ""}\n${worker.output()}`);
          const logged = /\[info\] completion: sweep \{"recorded":\d+\}/;
          assert.ok(await waitFor(async () => logged.test(worker.output()), 5000), `no sweep in the job:\n${worker.output()}`);
        });
        // Recorded by this worker's sweep, or by another file's that ran meanwhile: the same record.
        assert.deepEqual(await world.completions(), [{ method: "auto", rule_id: world.rule }]);
        const { rows } = await c.query(`SELECT status FROM programme_enrolments WHERE id = $1`, [world.enrolment]);
        assert.equal(rows[0].status, "completed");
      } finally {
        await world.cleanup();
      }
    });
  },
);

test(
  "a failing sweep is logged, and neither fails the nightly job nor stops its purges",
  { skip, timeout: 120_000 },
  async () => {
    await withWorkerWorld(async (w) => {
      // The world's own programme_completion_sweep, found first on the worker's search path.
      await w.q(`CREATE FUNCTION ${w.schema}.programme_completion_sweep(p_cohort uuid DEFAULT NULL, p_rule uuid DEFAULT NULL) RETURNS int
                 LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'completion is unavailable'; END $$`);
      const [stale] = await w.q<{ id: string }>(
        `INSERT INTO ${w.schema}.section_gate_grants (user_id, gate_slug, granted_at, expires_at, ip)
         VALUES (gen_random_uuid(), 'observation', now() - interval '3 days', now() - interval '3 days' + interval '8 hours', '203.0.113.7')
         RETURNING id`,
      );
      const { finished, worker } = await nightlyJob(w);
      assert.equal(finished?.status, "succeeded", `a failing sweep failed the nightly job:\n${finished?.last_error ?? ""}\n${worker.output()}`);
      assert.deepEqual(await w.q(`SELECT 1 FROM ${w.schema}.section_gate_grants WHERE id = $1`, [stale!.id]), [], "the purges ran");
      const logged = /\[error\] completion: sweep failed \{"err":"[^"]*completion is unavailable/;
      assert.ok(await waitFor(async () => logged.test(worker.output()), 5000), `the failure was not logged:\n${worker.output()}`);
      assert.ok(worker.alive(), "and the worker carries on");
    });
  },
);
