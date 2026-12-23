// The nightly retention job forgets a phone's change after 60 days, and none
// before: a younger one may still be sent again, and its first answer is what
// keeps it from being carried out twice (spec 174, F7).
//
// Executed through the REAL worker (./_worker.ts), in a schema of its own.

import { test } from "node:test";
import assert from "node:assert/strict";
import { needsDatabase, tag } from "./_harness.js";
import { waitFor, withWorkerWorld } from "./_worker.js";

test("the nightly job forgets phone changes older than 60 days, and keeps younger ones", { skip: needsDatabase(), timeout: 90_000 }, async () => {
  await withWorkerWorld(async (w) => {
    const row = async (ago: string) => {
      const [r] = await w.q<{ id: string }>(
        `INSERT INTO ${w.schema}.sync_mutations (id, user_id, device_id, enrolment_id, record_id, kind, digest, result, created_at)
         VALUES (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 'answers', '000', 'accepted', now() - $1::interval) RETURNING id`,
        [ago],
      );
      return r!.id;
    };
    await row("60 days 1 minute");
    await row("200 days");
    const kept = [await row("59 days 23 hours"), await row("0 days")];
    const [job] = await w.q<{ id: string }>(
      `INSERT INTO ${w.schema}.jobs (queue, name, payload, dedupe_key, max_attempts) VALUES ('retention', 'deleteOldNotifications', '{}', $1, 2) RETURNING id`,
      [`retention:${tag("sync")}`],
    );
    const worker = w.spawnWorker();
    const finished = await waitFor(async () => {
      const [j] = await w.q<{ status: string; last_error: string | null }>(`SELECT status, last_error FROM ${w.schema}.jobs WHERE id = $1`, [job!.id]);
      return j && !["queued", "running"].includes(j.status) ? j : null;
    }, 60_000);
    assert.equal(finished?.status, "succeeded", `the retention job did not succeed:\n${finished?.last_error ?? ""}\n${worker.output()}`);
    const left = (await w.q<{ id: string }>(`SELECT id FROM ${w.schema}.sync_mutations`)).map((r) => r.id);
    assert.deepEqual(left.sort(), kept.sort());
  });
});
