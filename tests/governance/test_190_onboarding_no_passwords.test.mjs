// Bulk onboarding never carries a password (spec 172, AP-I).
//
// A login the onboarding makes gets a random password that exists only inside
// the call that creates it: it is not stored, logged, returned, audited or
// reported, so nobody can sign in with it until an administrator sets a first
// password on Users at handover. A file with a column named like a password is
// refused whole. Only `member` logins are made; the page and the action are
// for administrators, and the library checks the role again. Pinned by source
// text; executed in tests/behaviour/ascend-onboarding.test.ts, which also
// searches every output for the generated password.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(import.meta.url), "..", "..", "..");
const read = (rel) => readFileSync(resolve(root, rel), "utf8");
const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

const LIB = "apps/web/src/lib/programmes/onboarding.ts";
const ACCOUNTS = "apps/web/src/lib/accounts.ts";
const DIR = "apps/web/src/app/(authenticated)/admin/programmes/onboarding";

test("the generated password is made inside the call that creates the login, and goes nowhere else", () => {
  const src = strip(read(LIB));
  assert.match(
    src,
    /createAuthLogin\(deps\.admin, \{[^}]*password: randomBytes\(32\)\.toString\("base64url"\) \}\)/,
    "the password must be random and passed straight into createAuthLogin, never held in a variable",
  );
  const mentions = src.match(/\bpassword\b/gi) ?? [];
  assert.equal(
    mentions.length,
    1,
    "onboarding.ts may name a password only where it makes one: not in a type, a report, an audit row, a log or a return value",
  );
  assert.doesNotMatch(src, /console\.\w+\([^)]*made\b/, "nothing about the new login is logged");
});

test("lib/accounts.ts hands the password to GoTrue and to nothing else", () => {
  const src = strip(read(ACCOUNTS));
  const uses = src.match(/\binput\.password\b/g) ?? [];
  assert.equal(uses.length, 1, "the password is read once, for createUser");
  assert.match(src, /password: input\.password,/);
  for (const call of src.match(/console\.\w+\([^;]*\);/g) ?? []) {
    assert.doesNotMatch(call, /password|input/, `a log line must not carry the input: ${call}`);
  }
});

test("a file with a column named like a password is refused whole", () => {
  const src = strip(read(LIB));
  assert.match(src, /export const PASSWORD_HEADER = \/pass\(word\)\?\|pwd\|secret\/i;/);
  assert.match(src, /header\.some\(\(h\) => PASSWORD_HEADER\.test\(h\)\)\) return \{ error: t\("onboarding\.error\.passwordColumn"\)/);
});

test("only member logins are made, and an existing login's role is never changed", () => {
  const src = strip(read(LIB));
  const upserts = src.match(/upsertProfile\([^)]*\)/g) ?? [];
  assert.equal(upserts.length, 1, "one profile write, for the login this row made");
  assert.match(upserts[0], /role: "member"/);
  assert.doesNotMatch(src, /\.update\(users\)/, "onboarding never updates an existing login");
});

test("the page and its actions are for administrators; the library checks again, and only a super admin applies a list", () => {
  assert.match(read(`${DIR}/page.tsx`), /await requireRole\(\["programme_admin", "super_admin"\]\)/);
  const actions = strip(read(`${DIR}/actions.ts`));
  assert.equal(actions.match(/export async function/g)?.length, actions.match(/await requireRole\(\["programme_admin", "super_admin"\]\)/g)?.length, "every action asks for the role");
  const [check, apply] = strip(read(LIB)).split("export async function checkOnboardingFile")[1].split("export async function onboardParticipants");
  assert.match(check, /if \(!hasAnyRole\(actor\.role, ADMIN_ROLES\)\) return result\(/);
  assert.match(apply, /if \(!\(await onlySuperAdmin\(actor, "onboarding"/);
  assert.match(strip(read("apps/web/src/lib/ascend/super-admin-only.ts")), /if \(actor\.role === "super_admin"\) return true;/);
  for (const f of ["page.tsx", "actions.ts", "onboarding-form.tsx"]) {
    assert.doesNotMatch(strip(read(`${DIR}/${f}`)), /\bpassword\b/i, `${f} has no password to show or send`);
  }
});
