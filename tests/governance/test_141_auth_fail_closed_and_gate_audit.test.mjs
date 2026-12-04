// Governance test for spec 141 — auth fail-closed + gate audit emission.
//
// Workflow Run 13 audit-closure HIGH severity bundle. Covers:
//   - recordAudit signature change (Promise<void> → Promise<boolean>) so
//     security-critical callers can detect a degraded audit channel.
//   - auth.ts: Redis-down on the rate-limit path now fails CLOSED (return
//     null) AND emits a SEVERE auth.rate_limit.redis_down audit row. The
//     previous silent fail-open catch is gone.
//   - gate/[slug]/actions.ts: every verifyGate path now audits.
//     `gate.attempt.success` on success, `gate.attempt.fail` on both the
//     rate-limit-exceeded and wrong-password paths, and a SEVERE
//     `gate.rate_limit.redis_down` row on the Redis fault path. The
//     Redis-down branch fails CLOSED with a generic outage string.
//   - No metadata block in either file leaks the plaintext password.
//   - docs/audit-actions.md documents both new actions.
//   - All five spec-kit files exist under specs/141-…/.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { message } from "./_i18n.mjs";

const root = resolve(fileURLToPath(import.meta.url), "..", "..", "..");
const read = (p) => readFileSync(resolve(root, p), "utf8");

const AUDIT_PATH = "apps/web/src/lib/audit.ts";
const AUTH_PATH = "apps/web/src/auth.ts";
const GATE_PATH = "apps/web/src/app/gate/[slug]/actions.ts";
const DOCS_PATH = "docs/audit-actions.md";

// Comment stripper used by greps that must not be fooled by an explanatory
// comment that names a forbidden token.
const stripComments = (src) =>
  src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^[ \t]*\/\/.*$/gm, "")
    .replace(/[^\n]*\/\/.*$/gm, "");

test("spec 141 — recordAudit returns Promise<boolean> instead of Promise<void>", () => {
  const src = read(AUDIT_PATH);
  // Signature
  assert.match(
    src,
    /export async function recordAudit\(\s*input:\s*AuditInput\s*\)\s*:\s*Promise<boolean>/,
    "recordAudit must declare a Promise<boolean> return type",
  );
  // Both terminals exist
  assert.match(src, /return true;/, "happy path must return true");
  assert.match(src, /return false;/, "failure path must return false");
  // The console.error fallback is still in place — best-effort logging
  // remains the contract; the boolean is the *additional* signal.
  assert.match(src, /console\.error\(\s*"\[audit\] failed to insert"/);
});

test("spec 141 — recordAudit accepts optional userId + ipOverride overrides", () => {
  const src = read(AUDIT_PATH);
  // Type declaration
  assert.match(src, /userId\?:\s*string/);
  assert.match(src, /ipOverride\?:\s*string/);
  // Usage in the body — the override is honoured before falling back to
  // request scope.
  assert.match(src, /input\.userId/);
  assert.match(src, /input\.ipOverride/);
});

test("spec 141 — auth.ts throttles sign-in itself, and the throttle fails CLOSED", () => {
  const src = read(AUTH_PATH);

  // CORRECTED. This test used to require that auth.ts call NO local limiter,
  // on the premise that "Supabase Auth throttles sign-in centrally". It does,
  // per client IP -- and every GoTrue call is made by the app server, so it
  // sees one client for the whole deployment: unlimited guessing where it
  // applies no limit, one shared bucket where it does (F79, reproduced with 35
  // unthrottled wrong passwords; tests/behaviour/auth-sign-in.test.ts executes
  // the fix). The Redis hang that motivated the old assertion is gone too:
  // lib/rate-limit.ts is a single Postgres statement that rejects promptly.
  //
  // What spec 141 established still holds, now on the login path: a limiter
  // fault must DENY, never allow.
  const code = stripComments(src);
  assert.match(code, /rateLimit\(/, "password sign-in must be throttled by the application");
  assert.match(
    code,
    /async function signInAllowed[\s\S]*?try \{[\s\S]*?rateLimit\([\s\S]*?\} catch \{\s*return "unavailable";/,
    "a throwing limiter must answer 'unavailable' (deny), not let the attempt through",
  );
  // NARROWED (F88). This used to forbid recordAudit anywhere in auth.ts. The
  // property it protected is that auth() -- the session reader called on
  // every render -- has no side effects. That still holds. But "no audit rows
  // from auth.ts" also meant sign-out was never audited, and the audit log is a
  // hard requirement; signOut() is not called on render, and is the one place
  // here that records a row.
  const authFn = code.slice(code.indexOf("export async function auth("), code.indexOf("export const RECOVERY_WINDOW_SECONDS"));
  assert.ok(authFn.length > 0 && !/recordAudit|audit"\)/.test(authFn), "auth() must not write audit rows");
  const calls = code.match(/recordAudit\(/g) ?? [];
  const inSignOut = code.slice(code.indexOf("export async function signOut(")).match(/recordAudit\(/g) ?? [];
  assert.equal(calls.length, inSignOut.length, "the only audit write in auth.ts is the sign-out");
});

test("spec 141 — sign-in failures are indistinguishable to the caller", () => {
  const src = read(AUTH_PATH);
  // No account-existence oracle. Whether the address is unknown or the password
  // is wrong, the caller gets one string. The single exception is the
  // hook-refused case, which is safe: reaching it requires already holding the
  // correct password.
  //
  // UPDATED SHAPE, same invariant. signInWithPassword now returns a CODE that
  // the login page translates (the English literal reached Hindi and Bhoti
  // screens untranslated), so the single shared answer is the fallback code
  // "invalid_credentials". GoTrue's user_banned must NOT get a code of its
  // own: GoTrue checks the ban before the password, so a distinct answer
  // would tell anyone which addresses are deactivated accounts.
  assert.match(
    src,
    /return "invalid_credentials";\s*\}/,
    "the generic credential failure must be a single shared code, returned as the fallback",
  );
  assert.doesNotMatch(
    stripComments(src),
    /user_banned/,
    "a banned account must not be distinguishable from a wrong password",
  );
});

test("spec 141 — the remaining rateLimit callers still fail CLOSED", () => {
  // The property spec 141 established is preserved where a local limiter is
  // still the control: the section gate, and the outbound-email actions.
  for (const [path, label] of [
    [GATE_PATH, "gate verification"],
    ["apps/web/src/app/login/email-actions.ts", "email send"],
  ]) {
    const src = read(path);
    assert.match(src, /rateLimit\(/, `${label} must be rate limited`);
    assert.match(
      src,
      /catch[\s\S]{0,400}?(return false|SERVICE_UNAVAILABLE|ok:\s*false)/,
      `${label} must deny on limiter failure, not allow — an attacker who can ` +
        `partition the limiter would otherwise unlock unbounded attempts`,
    );
  }
});

test("spec 141 — gate actions.ts imports recordAudit and declares SERVICE_UNAVAILABLE", () => {
  const src = read(GATE_PATH);
  assert.match(src, /import\s*\{\s*recordAudit\s*\}\s*from\s*"@\/lib\/audit"/);
  // The generic outage copy lives in one named constant so it can't
  // accidentally diverge from the auth-side string. The constant is the
  // message's key; the words are home.gate.serviceUnavailable, in the user's
  // language.
  assert.match(src, /SERVICE_UNAVAILABLE\s*=\s*"serviceUnavailable"/);
  assert.equal(message("home.gate.serviceUnavailable"), "Service temporarily unavailable.");
});

test("spec 141 — verifyGate emits gate.attempt.success on the success path", () => {
  const src = read(GATE_PATH);
  assert.match(src, /action:\s*"gate\.attempt\.success"/);
  assert.match(src, /entityType:\s*"section_gate"/);
  // Metadata schema for the success row.
  const successMatch = src.match(
    /action:\s*"gate\.attempt\.success"[\s\S]*?metadata:\s*\{([\s\S]*?)\}/,
  );
  assert.ok(successMatch, "success-path metadata block must exist");
  assert.match(successMatch[1], /slug/);
  assert.match(successMatch[1], /attemptCount/);
  assert.match(successMatch[1], /rateLimited/);
});

test("spec 141 — verifyGate emits gate.attempt.fail on the wrong-password path with reason", () => {
  const src = read(GATE_PATH);
  // Both fail audits are gate.attempt.fail; we need to assert wrong_password
  // is one of the reasons emitted.
  assert.match(src, /action:\s*"gate\.attempt\.fail"/);
  assert.match(src, /reason:\s*"wrong_password"/);
  assert.match(src, /reason:\s*"rate_limit_exceeded"/);
});

test("spec 141 — verifyGate rate-limit Redis-down branch FAILS CLOSED and audits", () => {
  const src = read(GATE_PATH);
  // SEVERE audit row tagged with the documented action name.
  assert.match(src, /action:\s*"gate\.rate_limit\.redis_down"/);
  // Severity tag for ops alerting.
  const severeBlock = src.match(
    /action:\s*"gate\.rate_limit\.redis_down"[\s\S]*?metadata:\s*\{([\s\S]*?)\}/,
  );
  assert.ok(severeBlock, "redis-down metadata block must exist");
  assert.match(severeBlock[1], /severity:\s*"SEVERE"/);
  // Generic outage response — no leak of the failure mode to the user.
  assert.match(src, /error:\s*t\(SERVICE_UNAVAILABLE\)/);
  // The old fail-open rationale comment is gone.
  const code = stripComments(src);
  assert.doesNotMatch(
    code,
    /fail open/i,
    "the fail-open rationale comment must be replaced",
  );
});

test("spec 141 — gate actions.ts never includes plaintext password in audit metadata", () => {
  const src = read(GATE_PATH);
  const metadataBlocks = src.match(/metadata:\s*\{[\s\S]*?\}/g) ?? [];
  assert.ok(metadataBlocks.length >= 3, "expected at least 3 metadata blocks (success, fail, redis_down)");
  for (const block of metadataBlocks) {
    assert.doesNotMatch(
      block,
      /\bpassword\b/,
      `gate metadata must not contain a plaintext password reference: ${block}`,
    );
    assert.doesNotMatch(
      block,
      /\bplaintext\b/,
      `gate metadata must not contain a plaintext field: ${block}`,
    );
    assert.doesNotMatch(
      block,
      /passwordHash/,
      `gate metadata must not include the password hash: ${block}`,
    );
  }
});

test("spec 141 — docs/audit-actions.md lists the live rate-limit outage action with spec 141 cross-ref", () => {
  const src = read(DOCS_PATH);
  assert.match(src, /gate\.rate_limit\.redis_down/);
  // CORRECTED (F89). auth.rate_limit.redis_down was required here too, but
  // nothing has emitted it since sign-in moved to Supabase: a documented
  // action that cannot occur sends an operator looking for rows that do not
  // exist. A sign-in limiter fault is refused, not audited (auth.ts
  // signInAllowed). test_audit_actions_auth_doc.test.mjs now compares the
  // auth.* rows with the code both ways.
  assert.doesNotMatch(src, /auth\.rate_limit\.redis_down/);
  assert.match(src, /141/);
});

test("spec 141 — all five spec-kit files exist under specs/141-auth-fail-closed-and-gate-audit/", () => {
  const SPEC_DIR = "specs/141-auth-fail-closed-and-gate-audit";
  for (const name of ["spec.md", "plan.md", "research.md", "quickstart.md", "tasks.md"]) {
    assert.ok(
      existsSync(resolve(root, SPEC_DIR, name)),
      `${SPEC_DIR}/${name} must exist`,
    );
  }
});
