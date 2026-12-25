// The nightly retention job deletes the one-time codes of ASCEND participants (spec 175) that ended unused more than 90 days
// ago, and nothing else: a used or uncertain one is the proof that the first activation is over.
//
// Executed through the REAL worker (./_worker.ts), in a schema of its own, with the real table's rule about deleting.

import { test } from "node:test";
import assert from "node:assert/strict";
import { needsDatabase, tag } from "./_harness.js";
import { waitFor, withWorkerWorld } from "./_worker.js";

test("the nightly job removes codes that ended unused more than 90 days ago, and keeps every other one", { skip: needsDatabase(), timeout: 90_000 }, async () => {
  await withWorkerWorld(async (w) => {
    const table = `${w.schema}.ascend_sign_in_codes`;
    await w.q(`CREATE TRIGGER rules BEFORE DELETE ON ${table} FOR EACH ROW EXECUTE FUNCTION public.ascend_sign_in_code_rules()`);
    /** Issued so many days ago, for three days; `end` sets the columns that say how it ended. */
    const code = async (days: number, end = "") => {
      const [r] = await w.q<{ id: string }>(
        `INSERT INTO ${table} (participant_id, user_id, purpose, code_hash, issued_at, expires_at)
         VALUES (gen_random_uuid(), gen_random_uuid(), 'first', 'invented', now() - $1::int * interval '1 day', now() - ($1::int - 3) * interval '1 day') RETURNING id`,
        [days],
      );
      if (end) await w.q(`UPDATE ${table} SET ${end} WHERE id = $1`, [r!.id]);
      return r!.id;
    };
    const held = "reserved_at = issued_at, reservation_id = gen_random_uuid()";
    await code(94);
    await code(94, "cancelled_at = now() - interval '91 days'");
    const kept = [
      await code(1),
      await code(92),
      await code(94, "cancelled_at = now() - interval '89 days'"),
      await code(200, `${held}, used_at = issued_at`),
      await code(200, `${held}, uncertain_at = issued_at`),
      await code(200, held),
    ];
    const [job] = await w.q<{ id: string }>(
      `INSERT INTO ${w.schema}.jobs (queue, name, payload, dedupe_key, max_attempts) VALUES ('retention', 'deleteOldNotifications', '{}', $1, 2) RETURNING id`,
      [`retention:${tag("codes")}`],
    );
    const worker = w.spawnWorker();
    const finished = await waitFor(async () => {
      const [j] = await w.q<{ status: string; last_error: string | null }>(`SELECT status, last_error FROM ${w.schema}.jobs WHERE id = $1`, [job!.id]);
      return j && !["queued", "running"].includes(j.status) ? j : null;
    }, 60_000);
    assert.equal(finished?.status, "succeeded", `the retention job did not succeed:\n${finished?.last_error ?? ""}\n${worker.output()}`);
    assert.deepEqual((await w.q<{ id: string }>(`SELECT id FROM ${table}`)).map((r) => r.id).sort(), kept.sort());
  });
});
