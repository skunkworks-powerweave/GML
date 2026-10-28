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
//
// It also pins the uploader rule in lib/authz.ts (gate-9 finding identity#0).
// A kept login is a member, and the video APIs sit outside the proxy, so the
// "your own upload" shortcut must not outlive her record: it holds for a
// legacy role, and for a member only on the WhatsApp clip credited to her and
// attached to nothing (decisions.md BQ-20), in all four places that read it.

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
const AUTHZ = read("lib/authz.ts");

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

/** The uploader shortcut written anywhere but its two helpers. */
const OWN_UPLOAD = /submittedByUserId (?:===|!==) actor\.id|eq\(videoSubmissions\.submittedByUserId, actor\.id\)/;

test("a login keeps her own uploads only while she holds their surface: a legacy role, or a WhatsApp clip credited to her", () => {
  const keeps = body(AUTHZ, "function uploaderKeeps(", "}");
  assert.match(keeps, /return hasAnyRole\(actor\.role, LEGACY_ROLES\) \|\| \(video\.contextType === "generic" && video\.source === "whatsapp"\);/);
  const kept = body(AUTHZ, "function ownUploadsKept(", "}");
  assert.match(kept, /if \(hasAnyRole\(actor\.role, LEGACY_ROLES\)\) return own;/);
  assert.match(kept, /return and\(own, eq\(videoSubmissions\.contextType, "generic"\), eq\(videoSubmissions\.source, "whatsapp"\)\) as SQL;/);

  assert.match(body(AUTHZ, "export async function assertCanAccessVideo(", "}"), /\n {2}if \(uploaderKeeps\(actor, video\)\) return video;\n/, "the single-video check");
  assert.match(body(AUTHZ, "export async function videoGateRequired(", "}"), /\n {2}if \(uploaderKeeps\(actor, video\)\) return null;\n/, "the section gate");
  assert.match(body(AUTHZ, "export async function videoVisibilityFilter(", "}"), /const clauses: SQL\[\] = \[ownUploadsKept\(actor\)\];/, "the /videos list");
  assert.match(body(AUTHZ, "export async function lockedVideoScope(", "}"), /return or\(ownUploadsKept\(actor\), notInArray\(/, "the locked-section scope");
  assert.doesNotMatch(AUTHZ.replace(keeps, "").replace(kept, ""), OWN_UPLOAD, "no other uploader shortcut");
});

test("the checks would catch a regression", () => {
  assert.ok(!CALLS.test("const [row] = await db.select({ role: users.role })"));
  assert.ok(/\busers\.role\b/.test(".selectDistinct({ id: users.id, role: users.role })"));
  // The shortcut as it stood before identity#0 was closed, in the single-video check and the list predicate.
  assert.ok(OWN_UPLOAD.test("if (video.submittedByUserId && video.submittedByUserId === actor.id) return video;"));
  assert.ok(OWN_UPLOAD.test("const clauses: SQL[] = [eq(videoSubmissions.submittedByUserId, actor.id)];"));
});
