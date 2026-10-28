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
// _post/026 has the sweep also check every live automatic completion, so a
// lapse no write could see is flagged by the next night (L-14). In _post/027 a
// record keeps what counted for her (the phases, her cohort's tasks, the
// sessions held), and the one lapse check both call judges it over those by her
// own records alone, whatever was done to the rule or its sessions since (gate-9
// finding completion#0). In the app,
// lib/programmes/completion.ts asks a reason for either outcome, names no
// certification, and locks the enrolment before it writes a completion row.
// The behaviour is executed in tests/behaviour/completion-rules-sql.test.ts,
// worker-completion-sweep.test.ts and programme-auto-completion.test.ts.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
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

// ── The app (J3) and the lapse backstop (_post/026, L-14) ─────────────────────

const POST_026 = sqlCode(read("packages/db/src/migrations/_post/026_completion_lapse_sweep.sql"));
const COMPLETION_TS = tsCode(read("apps/web/src/lib/programmes/completion.ts"));

/** The body of `export async function name(` up to the next top-level export. */
const fnBody = (src, name) => {
  const at = src.indexOf(`export async function ${name}(`);
  assert.ok(at >= 0, `${name} is not in lib/programmes/completion.ts`);
  const next = src.indexOf("\nexport ", at + 1);
  return src.slice(at, next < 0 ? undefined : next);
};

test("_post/026 replaces the sweep under a lock timeout, revokes EXECUTE from PUBLIC, and isolates each evaluation in both its passes", () => {
  assert.match(POST_026, /^SET LOCAL lock_timeout = '5s';$/m);
  const fns = createdFunctions(POST_026);
  assert.deepEqual(fns, ["programme_completion_sweep(uuid, uuid)"], "the same function and signature: an older image calls it as before");
  for (const fn of fns) assert.ok(POST_026.includes(`REVOKE EXECUTE ON FUNCTION public.${fn} FROM PUBLIC;`), `no REVOKE EXECUTE for ${fn}`);
  assert.match(POST_026, /BEGIN\s+v_recorded := v_recorded \+ public\.apply_programme_completion\(v_id, false\);\s+EXCEPTION WHEN OTHERS THEN\s+RAISE WARNING/);
  // The lapse pass: every live automatic completion, flagged and audited as _post/025 does, a failure skipping only it.
  const lapses = POST_026.slice(POST_026.indexOf("FROM public.enrolment_completions c"));
  assert.match(lapses, /c\.method = 'auto' AND c\.revoked_at IS NULL/);
  assert.match(lapses, /'programme_enrolment\.completion_restored' ELSE 'programme_enrolment\.completion_lapsed'/);
  assert.match(lapses, /EXCEPTION WHEN OTHERS THEN\s+RAISE WARNING '\[completion\] enrolment % not evaluated: %', v_c\.enrolment_id, SQLERRM;/);
  // Not for a changed rule: an item added since, or other recorded requirements.
  assert.match(lapses, /i\.created_at > c\.created_at/);
  assert.match(lapses, /v_c\.evidence #>> '\{sessions,required\}'/);
  assert.match(POST_026, /RAISE EXCEPTION '\[_post\/026\]/, "a raising self-check");
  assert.doesNotMatch(POST_026, /\b(DROP|ALTER) (TABLE|COLUMN|FUNCTION)\b|\bcertifications\b/, "expand-only");
});

test("lib/programmes/completion.ts: a reason for either outcome and for a revocation, no certification, and every completion write after the enrolment's lock", () => {
  assert.doesNotMatch(COMPLETION_TS, /\bcertifications?\b/i, "completion never names a certification");
  const record = fnBody(COMPLETION_TS, "recordCompletion");
  // The guard is the outcome's own: no outcome, no reason.
  assert.match(record, /const reason = input\.reason\?\.trim\(\)\.slice\(0, 240\) \|\| null;\s+if \(!reason\) return \{ ok: false, error: "reason_required" \};/);
  assert.doesNotMatch(record, /outcome === "not_completed" && !reason/);
  const revoke = fnBody(COMPLETION_TS, "revokeCompletion");
  assert.match(revoke, /if \(!reason\) return \{ ok: false, error: "revoke_reason_required" \};/);
  // L-14: the enrolment row FOR UPDATE before any completion row is written or changed.
  assert.match(COMPLETION_TS, /async function lockEnrolment\([\s\S]*?\.for\("update", \{ of: programmeEnrolments \}\)/);
  for (const [name, body, write] of [
    ["recordCompletion", record, ".insert(enrolmentCompletions)"],
    ["revokeCompletion", revoke, ".update(enrolmentCompletions)"],
  ]) {
    const lock = body.indexOf("await lockEnrolment(");
    assert.ok(lock >= 0 && lock < body.indexOf(write), `${name} writes a completion before it locks the enrolment`);
  }
  // No other app file writes completion rows.
  const writers = [];
  const walk = (dir) => {
    for (const e of readdirSync(resolve(root, dir), { withFileTypes: true })) {
      const p = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(p);
      else if (/\.tsx?$/.test(e.name) && /(insert|update|delete)\(enrolmentCompletions\)|(INSERT INTO|UPDATE|DELETE FROM) enrolment_completions/i.test(tsCode(read(p)))) writers.push(p);
    }
  };
  walk("apps/web/src");
  assert.deepEqual(writers, ["apps/web/src/lib/programmes/completion.ts"]);
});

test("the cohort page's reason says it is needed either way (L-5), in English", () => {
  const en = JSON.parse(read("apps/web/src/i18n/locales/en/admin.json")).cohort;
  assert.doesNotMatch(en.reason, /not completed/i);
  assert.doesNotMatch(en.error.reason_required, /not completed/i);
});

// ── A record keeps what it was made under (_post/027, gate-9 finding completion#0) ──

const POST_027 = sqlCode(read("packages/db/src/migrations/_post/027_completion_lapse_guard.sql"));

test("_post/027: a record keeps what counted for her, and one lapse check both callers use judges it over that by her own records", () => {
  assert.match(POST_027, /^SET LOCAL lock_timeout = '5s';$/m);
  const fns = createdFunctions(POST_027);
  assert.deepEqual(fns.sort(), [
    "apply_programme_completion(uuid, boolean)",
    "completion_requirements_status(uuid, uuid[], uuid[], uuid[], int)",
    "completion_rule_requirements(uuid, uuid, timestamptz)",
    "programme_completion_lapse(uuid, uuid, boolean, jsonb)",
    "programme_completion_sweep(uuid, uuid)",
  ], "apply and the sweep keep their signatures: an older image calls them as before");
  for (const fn of fns) assert.ok(POST_027.includes(`REVOKE EXECUTE ON FUNCTION public.${fn} FROM PUBLIC;`), `no REVOKE EXECUTE for ${fn}`);
  const body = (name, next) =>
    POST_027.slice(POST_027.indexOf(`FUNCTION public.${name}(`), next ? POST_027.indexOf(`FUNCTION public.${next}(`) : POST_027.indexOf("REVOKE EXECUTE"));
  const counted = body("completion_rule_requirements", "completion_requirements_status");
  const status = body("completion_requirements_status", "programme_completion_lapse");
  const lapse = body("programme_completion_lapse", "apply_programme_completion");
  const apply = body("apply_programme_completion", "programme_completion_sweep");
  const sweep = body("programme_completion_sweep");

  // What counts for her, as completion_rule_status counts it: every listed phase, her cohort's
  // tasks, her cohort's sessions that were held (the behaviour file compares the two).
  assert.match(counted, /LANGUAGE sql STABLE/);
  for (const [key, col] of [["phaseIds", "i.phase_id"], ["assignmentIds", "a.id"], ["rttSessionIds", "ss.id"]]) {
    assert.ok(counted.includes(`'${key}', coalesce(jsonb_agg(${col} ORDER BY ${col}) FILTER (WHERE ${col} IS NOT NULL), '[]'::jsonb)`), `no ${key}`);
  }
  assert.match(counted, /JOIN public\.completion_rule_items i ON i\.rule_id = p_rule/);
  assert.match(counted, /LEFT JOIN public\.assignments a ON a\.id = i\.assignment_id AND \(a\.cohort_id IS NULL OR a\.cohort_id = e\.cohort_id\)/);
  assert.match(counted, /LEFT JOIN public\.rtt_sessions ss ON ss\.id = i\.rtt_session_id AND ss\.status <> 'cancelled' AND \(ss\.cohort_id IS NULL OR ss\.cohort_id = e\.cohort_id\)\s+AND \(ss\.status = 'held' OR \(ss\.status = 'scheduled' AND ss\.scheduled_at < p_now\)\)/);

  // Apply records it, read in the same statement (snapshot) as the figures it was met by.
  assert.match(apply, /public\.completion_rule_requirements\(p_enrolment, s\.rule_id, now\(\)\) AS requirements\s+FROM public\.completion_rule_status\(ARRAY\[p_enrolment\], now\(\)\) s\s+JOIN public\.completion_rules cr ON cr\.id = s\.rule_id\s+WHERE cr\.active/);
  assert.match(apply, /v_figures \|\| jsonb_build_object\('requirements', v_st\.requirements\)\)/);
  assert.match(apply, /'evidence', v_figures\)/, "the audit row keeps the figures, as documented");

  // Judged by her own records alone: nothing about a session, a cohort or the rule is read again,
  // and a recorded session was held, so held is required.
  assert.match(status, /LANGUAGE sql STABLE/);
  assert.doesNotMatch(status, /rtt_sessions|cohort_id|scheduled_at|completion_rule/, "the check reads an item's status, date or cohort, or the rule, again");
  assert.match(status, /a\.rtt_session_id = x\.id AND a\.status IN \('present', 'late'\)/);
  assert.match(status, /FROM r, \(SELECT DISTINCT unnest\(p_sessions\) AS id\) x/);
  assert.match(status, /ep\.phase_id = x\.id AND ep\.status IN \('completed', 'exempt'\)/);
  assert.match(status, /sb\.assignment_id = x\.id AND sb\.enrolment_id = r\.enrolment_id\s+AND \(sb\.status = 'approved' OR \(sb\.status = 'submitted' AND NOT a\.requires_review\)\)/);
  assert.match(status, /SELECT s\.required, s\.required, s\.attended,/);
  assert.match(status, /s\.attended \* 100 >= p_pct \* s\.required/);

  // Lapsed exactly while neither the rule as it is now nor what she was recorded on is met.
  assert.match(lapse, /IF p_met THEN\s+v_lapsed := false;/);
  assert.match(lapse, /ELSIF jsonb_typeof\(v_c\.evidence -> 'requirements'\) = 'object' THEN\s+SELECT st\.\* INTO v_was\s+FROM public\.completion_requirements_status\(p_enrolment,/);
  for (const key of ["phaseIds", "assignmentIds", "rttSessionIds"]) assert.ok(lapse.includes(`v_c.evidence #> '{requirements,${key}}'`), `the check ignores ${key}`);
  assert.match(lapse, /\(v_c\.evidence ->> 'minAttendancePct'\)::int\) st;\s+v_lapsed := NOT coalesce\(v_was\.met, true\);/);
  // A record from before requirements were kept: the old guess, and left as it is when the rule changed.
  assert.match(lapse, /ELSIF NOT EXISTS \(SELECT 1 FROM public\.completion_rule_items i WHERE i\.rule_id = p_rule AND i\.created_at > v_c\.created_at\)/);
  for (const k of ["{sessions,required}", "{phases,required}", "{tasks,required}"]) {
    assert.ok(lapse.includes(`AND (v_c.evidence #>> '${k}')::int IS NOT DISTINCT FROM (p_figures #>> '${k}')::int`), `the old guess does not compare ${k}`);
  }
  assert.match(lapse, /ELSE\s+v_lapsed := v_c\.lapsed;\s+END IF;/);
  // One flag-or-clear write, serialised by the record's row lock, audited as _post/025 did.
  assert.match(lapse, /WHERE c\.id = v_c\.id AND c\.revoked_at IS NULL AND \(c\.lapsed_at IS NOT NULL\) <> v_lapsed;/);
  assert.match(lapse, /'programme_enrolment\.completion_lapsed' ELSE 'programme_enrolment\.completion_restored'/);

  // Both callers use it, and neither decides a lapse itself, so they cannot drift apart.
  assert.match(apply, /IF p_check_lapse THEN\s+PERFORM public\.programme_completion_lapse\(p_enrolment, v_st\.rule_id, v_st\.met, v_figures\);\s+END IF;/);
  assert.match(sweep, /PERFORM public\.programme_completion_lapse\(v_c\.enrolment_id, v_c\.rule_id, v_st\.met, jsonb_build_object\(/);
  for (const [name, src] of [["apply_programme_completion", apply], ["programme_completion_sweep", sweep]]) {
    assert.doesNotMatch(src, /lapsed_at|completion_lapsed|completion_restored/, `${name} decides a lapse itself`);
  }
  // Everything else as _post/025 and 026 had it.
  assert.match(apply, /FOR NO KEY UPDATE OF pe SKIP LOCKED;/);
  assert.match(apply, /u\.role IN \('programme_admin', 'super_admin'\)/);
  assert.match(apply, /v_status <> 'active'/);
  assert.match(sweep, /BEGIN\s+v_recorded := v_recorded \+ public\.apply_programme_completion\(v_id, false\);\s+EXCEPTION WHEN OTHERS THEN\s+RAISE WARNING/);
  assert.match(sweep, /c\.method = 'auto' AND c\.revoked_at IS NULL/);
  assert.match(sweep, /EXCEPTION WHEN OTHERS THEN\s+RAISE WARNING '\[completion\] enrolment % not evaluated: %', v_c\.enrolment_id, SQLERRM;/);
  assert.match(POST_027, /RAISE EXCEPTION '\[_post\/027\]/, "a raising self-check");
  assert.doesNotMatch(POST_027, /\b(DROP|ALTER) (TABLE|COLUMN|FUNCTION)\b|\bcertifications\b/, "expand-only");
});

test("the checks would catch a regression", () => {
  assert.deepEqual(createdFunctions("CREATE OR REPLACE FUNCTION public.f(p_a uuid DEFAULT NULL, p_b timestamptz) RETURNS"), [
    "f(uuid, timestamptz)",
  ]);
  assert.doesNotMatch("DEFERRABLE INITIALLY IMMEDIATE\n", /^DEFERRABLE INITIALLY DEFERRED\s/);
});
