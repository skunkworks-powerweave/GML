// Governance for spec 172 (AP-J): programme completion is decided in SQL, by
// _post/025, for every writer.
//
// Its constraint triggers run at the writer's commit, so they must be
// DEFERRABLE INITIALLY DEFERRED; none of its functions may be run by PUBLIC
// (the data API roles would otherwise complete or sweep anyone); the automatic
// writer never waits for the enrolment and never fails a writer's save; and it
// counts marks, phase records and attempts (her own submission only where the
// task needs no review), never progress a learner ticks herself. The worker's
// nightly job runs the sweep, isolated from the purges beside it.
// The behaviour is executed in tests/behaviour/completion-rules-sql.test.ts
// and worker-completion-sweep.test.ts.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(import.meta.url), "..", "..", "..");
const read = (p) => readFileSync(resolve(root, p), "utf8").replace(/\r\n/g, "\n");
const sqlCode = (src) => src.replace(/--.*$/gm, "");
const tsCode = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
const POST = sqlCode(read("packages/db/src/migrations/_post/025_completion_rules.sql"));
const WORKER = tsCode(read("apps/worker/src/index.ts"));

/** `name(arg types)` of every function the file creates, e.g. `apply_programme_completion(uuid, boolean)`. */
function createdFunctions(src) {
  return [...src.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)\(([^)]*)\)/g)].map(([, name, args]) => {
    const types = args
      .split(",")
      .map((a) => a.trim())
      .filter(Boolean)
      .map((a) => a.replace(/\s+DEFAULT\s+.*$/i, "").split(/\s+/).slice(1).join(" "));
    return `${name}(${types.join(", ")})`;
  });
}

test("_post/025 revokes EXECUTE from PUBLIC on every function it creates", () => {
  const fns = createdFunctions(POST);
  assert.deepEqual(fns.sort(), [
    "apply_programme_completion(uuid, boolean)",
    "completion_recheck()",
    "completion_rule_activated()",
    "completion_rule_status(uuid[], timestamptz)",
    "programme_completion_sweep(uuid, uuid)",
    "programme_enrolment_reopen_revokes()",
  ]);
  for (const fn of fns) {
    assert.ok(POST.includes(`REVOKE EXECUTE ON FUNCTION public.${fn} FROM PUBLIC;`), `no REVOKE EXECUTE for ${fn}`);
  }
});

test("its constraint triggers run at commit: DEFERRABLE INITIALLY DEFERRED, on the evidence and on the rules", () => {
  const triggers = [...POST.matchAll(/CREATE CONSTRAINT TRIGGER (\w+)\s+AFTER [\s\S]*? ON public\.(\w+)\s+([\s\S]*?)EXECUTE FUNCTION/g)];
  assert.deepEqual(
    triggers.map(([, name, table]) => `${table}.${name}`).sort(),
    [
      "assignment_submissions.completion_recheck_submission",
      "completion_rules.completion_rule_activated",
      "enrolment_phases.completion_recheck_phase",
      "programme_enrolments.completion_recheck_enrolment",
      "rtt_attendance.completion_recheck_attendance",
    ],
  );
  for (const [, name, , rest] of triggers) {
    assert.match(rest, /^DEFERRABLE INITIALLY DEFERRED\s/, `${name} is not deferred to the commit`);
  }
  assert.doesNotMatch(POST, /NOT DEFERRABLE|INITIALLY IMMEDIATE/);
  // Each is dropped first, so the file can run again.
  for (const [, name, table] of triggers) {
    assert.ok(POST.includes(`DROP TRIGGER IF EXISTS ${name} ON public.${table};`), `${name} is not dropped first`);
  }
});

test("the automatic writer never waits for the enrolment, never fails the writer, and never completes an administrator's own enrolment", () => {
  const apply = POST.slice(POST.indexOf("FUNCTION public.apply_programme_completion("), POST.indexOf("FUNCTION public.completion_recheck("));
  assert.match(apply, /FOR NO KEY UPDATE OF pe SKIP LOCKED;/);
  assert.match(apply, /u\.role IN \('programme_admin', 'super_admin'\)/);
  assert.match(apply, /v_status <> 'active'/, "only an active enrolment completes automatically");
  const recheck = POST.slice(POST.indexOf("FUNCTION public.completion_recheck("), POST.indexOf("FUNCTION public.programme_enrolment_reopen_revokes("));
  assert.match(recheck, /BEGIN\s+PERFORM public\.apply_programme_completion\(v_id, true\);\s+EXCEPTION WHEN OTHERS THEN\s+RAISE WARNING/);
  const sweep = POST.slice(POST.indexOf("FUNCTION public.programme_completion_sweep("), POST.indexOf("FUNCTION public.completion_rule_activated("));
  assert.match(sweep, /BEGIN\s+v_recorded := v_recorded \+ public\.apply_programme_completion\(v_id, false\);\s+EXCEPTION WHEN OTHERS THEN\s+RAISE WARNING/);
});

test("completion counts marks, phases and attempts, never what a learner ticks herself, and writes no certification", () => {
  const status = POST.slice(POST.indexOf("FUNCTION public.completion_rule_status("), POST.indexOf("FUNCTION public.apply_programme_completion("));
  const tables = [...new Set([...status.matchAll(/\bpublic\.(\w+)\b(?!\()/g)].map((m) => m[1]))].sort();
  assert.deepEqual(tables, [
    "assignment_submissions",
    "assignments",
    "completion_rule_items",
    "completion_rules",
    "enrolment_phases",
    "programme_enrolments",
    "rtt_attendance",
    "rtt_sessions",
  ]);
  assert.doesNotMatch(POST, /\bcertifications\b/);
});

test("the worker's nightly job runs the sweep last, in its own try", () => {
  assert.match(WORKER, /import \{ sweepProgrammeCompletion \} from "@gml\/db\/scripts\/completion";/);
  const pkg = JSON.parse(read("packages/db/package.json"));
  assert.equal(pkg.exports["./scripts/completion"], "./src/scripts/completion.ts");
  const arm = WORKER.slice(WORKER.indexOf('case "deleteOldNotifications":'), WORKER.indexOf("default:", WORKER.indexOf('case "deleteOldNotifications":')));
  assert.match(arm, /try \{\s+const c = await sweepProgrammeCompletion\(db\);[\s\S]*?\} catch \(err\) \{\s+log\.error\("completion: sweep failed"/);
  for (const purge of ["deleteOldNotifications(", "pruneRateLimits(", "pruneExpiredGateGrants("]) {
    assert.ok(arm.indexOf(purge) < arm.indexOf("sweepProgrammeCompletion("), `the sweep runs after ${purge}`);
  }
  const script = tsCode(read("packages/db/src/scripts/completion.ts"));
  assert.match(script, /SELECT programme_completion_sweep\(\) AS n/);
});

test("the checks would catch a regression", () => {
  assert.deepEqual(createdFunctions("CREATE OR REPLACE FUNCTION public.f(p_a uuid DEFAULT NULL, p_b timestamptz) RETURNS"), [
    "f(uuid, timestamptz)",
  ]);
  assert.doesNotMatch("DEFERRABLE INITIALLY IMMEDIATE\n", /^DEFERRABLE INITIALLY DEFERRED\s/);
});
