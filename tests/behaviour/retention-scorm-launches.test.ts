// The nightly retention job removes what is kept of a module opened from a phone
// (WP 7.5) after a day, and nothing younger: a window opened this morning is
// still within its four hours.
//
// Executed through the REAL worker (./_worker.ts), in a schema of its own.

import { test } from "node:test";
import assert from "node:assert/strict";
import { needsDatabase, tag } from "./_harness.js";
import { waitFor, withWorkerWorld } from "./_worker.js";

test("the nightly job removes openings older than a day, and keeps younger ones", { skip: needsDatabase(), timeout: 90_000 }, async () => {
  await withWorkerWorld(async (w) => {
    const row = async (ago: string) => {
      const [r] = await w.q<{ ticket_hash: string }>(
        `INSERT INTO ${w.schema}.scorm_launches (ticket_hash, user_id, auth_session_id, package_id, created_at, expires_at)
         VALUES (encode(sha256(gen_random_uuid()::text::bytea), 'hex'), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), now() - $1::interval, now() - $1::interval)
         RETURNING ticket_hash`,
        [ago],
      );
      return r!.ticket_hash;
    };
    await row("1 day 1 minute");
    await row("30 days");
    const kept = [await row("23 hours 59 minutes"), await row("0 days")];
    const [job] = await w.q<{ id: string }>(
      `INSERT INTO ${w.schema}.jobs (queue, name, payload, dedupe_key, max_attempts) VALUES ('retention', 'deleteOldNotifications', '{}', $1, 2) RETURNING id`,
      [`retention:${tag("scorm")}`],
    );
    const worker = w.spawnWorker();
    const finished = await waitFor(async () => {
      const [j] = await w.q<{ status: string; last_error: string | null }>(`SELECT status, last_error FROM ${w.schema}.jobs WHERE id = $1`, [job!.id]);
      return j && !["queued", "running"].includes(j.status) ? j : null;
    }, 60_000);
    assert.equal(finished?.status, "succeeded", `the retention job did not succeed:\n${finished?.last_error ?? ""}\n${worker.output()}`);
    const left = (await w.q<{ ticket_hash: string }>(`SELECT ticket_hash FROM ${w.schema}.scorm_launches`)).map((r) => r.ticket_hash);
    assert.deepEqual(left.sort(), kept.sort());
  });
});
