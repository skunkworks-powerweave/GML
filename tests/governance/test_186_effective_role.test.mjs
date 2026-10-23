// Governance for spec 172 (BQ-20, approved as AP-C): one login, many
// responsibilities, and ONE rule for what that login is now.
//
// effectiveRole (apps/web/src/lib/training/access.ts) decides whether a login
// is open and with which role: a teacher or mentor whose own record is
// deactivated is a "member" while a responsibility stands and locked once none
// does; a member is locked once every responsibility she held has ended. auth()
// (actorStatus), sign-in (signInRecord) and the WhatsApp sender lookup
// (resolveSender) must all ask it. The WhatsApp webhook used to read users.role
// and ignore the record, so a locked or kept login was still checked as a
// teacher there. This pins the three call sites by source text; the behaviour
// is executed in tests/behaviour/role-deactivation-live-grants.test.ts and
// whatsapp-sender.test.ts.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(import.meta.url), "..", "..", "..");
const read = (p) => readFileSync(resolve(root, "apps/web/src", p), "utf8").replace(/\r\n/g, "\n");
const AUTH = read("auth.ts");
const ROUTE = read("app/api/webhooks/whatsapp/route.ts");
const ACCESS = read("lib/training/access.ts");

/** The source from `start` to the first line that is exactly `end`. */
function body(src, start, end) {
  const from = src.indexOf(start);
  assert.notEqual(from, -1, `not found: ${start}`);
  const to = src.indexOf(`\n${end}\n`, from);
  assert.notEqual(to, -1, `no end for: ${start}`);
  return src.slice(from, to);
}

const CALLS = /\beffectiveRole\(db, /;

test("effectiveRole is defined once, in lib/training/access.ts, over grantState", () => {
  assert.match(ACCESS, /export async function effectiveRole\(db: Db, id: string\)/);
  assert.match(body(ACCESS, "export async function effectiveRole(", "}"), /await grantState\(db, id\)/);
  assert.doesNotMatch(AUTH, /function effectiveRole|hasLiveGrant/, "auth.ts asks access.ts, it keeps no rule of its own");
});

test("auth() and sign-in ask effectiveRole", () => {
  assert.match(body(AUTH, "export const actorStatus = cache(", "});"), CALLS, "actorStatus");
  assert.match(body(AUTH, "async function signInRecord(", "}"), CALLS, "signInRecord");
  assert.match(AUTH, /import \{ effectiveRole \} from "@\/lib\/training\/access";/);
});

test("the WhatsApp sender acts with her effective role, never users.role", () => {
  const sender = body(ROUTE, "async function resolveSender(", "}");
  assert.match(sender, CALLS, "resolveSender");
  assert.match(sender, /return status \? \{ id: rows\[0\]!\.id, role: status\.role \} : null;/, "a locked login is no sender");
  assert.doesNotMatch(ROUTE, /\busers\.role\b/, "the route never reads the stored role");
});

test("the checks would catch a regression", () => {
  assert.ok(!CALLS.test("const [row] = await db.select({ role: users.role })"));
  assert.ok(/\busers\.role\b/.test(".selectDistinct({ id: users.id, role: users.role })"));
});
