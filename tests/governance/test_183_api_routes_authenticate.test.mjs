// Governance for spec 172 (task F1-07, requirement IA-04): every route handler
// authenticates.
//
// proxy.ts has no /api policy and its matcher skips several /api paths, so an
// API route is protected by its own code or not at all. A new route (or a new
// method added to an old one) that forgets the call is open to the internet.
// This pins that, by source text, per exported HTTP handler:
//
//   - the handler calls auth(), requireApiSession() or requireApiRole()
//     (form-drafts wraps auth() in a local requireSession()), or
//   - it is a bare 405 stub (an unsupported method that answers method_not_allowed), or
//   - its file is in PUBLIC_BY_DESIGN below, with the reason.
//
// A new route therefore fails here until it authenticates or is added to the
// list on purpose. Source text cannot show that the result is USED (a 401 on a
// null session); the executed API 401/403 matrix is the other half of F1-07.
// Routes are scanned across apps/web/src/app, not only /api, so /auth/* is covered.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(import.meta.url), "..", "..", "..");
const APP = resolve(root, "apps/web/src/app");

// Path relative to apps/web/src/app -> why it is deliberately unauthenticated.
const PUBLIC_BY_DESIGN = {
  "api/health/route.ts":
    "Docker HEALTHCHECK and the load balancer probe it with no session; the proxy matcher excludes it. Liveness/readiness only, per-check details are omitted in production.",
  "api/ping/route.ts":
    "Spec 003 contract sample: returns a static { pong, ts, spec } payload and reads no data.",
  // WP 7.5, the browser window the phone app opens for a SCORM module: it has no website session, and takes none.
  // Who may: lib/scorm/launch.ts; executed by tests/behaviour/scorm-app.test.ts and scorm-app-elsewhere.test.ts.
  "api/scorm/open/route.ts":
    "The one-time ticket in the address is the credential (60 seconds, used once, made for a signed-in phone); it is traded here for a cookie for one module.",
  "api/scorm/app/[id]/content/[...path]/route.ts":
    "launchViewer(): the window's own cookie, for this module only, with the account and the module checked again on every request; 401 otherwise.",
  "api/scorm/app/[id]/attempts/route.ts":
    "launchViewer(): the window's own cookie, for this module only, plus the same-origin check; 401 otherwise.",
  "api/webhooks/whatsapp/route.ts":
    "Meta's callback carries no cookies. GET answers the hub.verify_token handshake; POST refuses everything without a valid x-hub-signature-256 HMAC over the raw body (401, or 503 when unconfigured). The proxy matcher excludes it.",
  "auth/callback/route.ts":
    "Landing point of an emailed PKCE link: the one-time code is the credential, and it is exchanged for a session here. `next` is validated by safeInternalPath.",
  "auth/confirm/route.ts":
    "Landing point of an emailed token_hash link (recovery or magiclink only): the one-time token is the credential, and it is redeemed for a session here.",
};

const METHODS = "GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS";
const HANDLER = new RegExp(`^export\\s+(?:async\\s+)?function\\s+(${METHODS})\\b`, "gm");
const OTHER_EXPORT = new RegExp(`^export\\s+(?:(?:const|let|var)\\s+(?:${METHODS})\\b|\\{[^}]*\\b(?:${METHODS})\\b)`, "m");
const AUTH_CALL = /(?<![\w.])(?:auth|requireApiSession|requireApiRole)\s*\(/;

// Comments can mention auth() without calling it.
const strip = (s) =>
  s
    .replace(/\r\n/g, "\n")
    .replace(/(^|\s)\/\/.*$/gm, "$1") // first: a // comment can contain "/*" ("/api/* path")
    .replace(/\/\*[\s\S]*?\*\//g, "");

/** The exported HTTP handlers of a route file: { name, body }. */
function handlersOf(source) {
  const src = strip(source);
  assert.ok(!OTHER_EXPORT.test(src), "an HTTP handler is exported in a form this test does not parse; extend handlersOf()");
  return [...src.matchAll(HANDLER)].map((m) => {
    const lineEnd = src.indexOf("\n", m.index);
    const first = src.slice(m.index, lineEnd === -1 ? undefined : lineEnd).trimEnd();
    if (/\}\;?$/.test(first)) return { name: m[1], body: first }; // one-liner
    const close = src.indexOf("\n}", lineEnd); // prettier puts a top-level function's closing brace in column 0
    return { name: m[1], body: close === -1 ? src.slice(m.index) : src.slice(m.index, close + 2) };
  });
}

/** "auth", "stub" or null (a handler anyone can call). */
function guardOf({ body }, fileSource) {
  if (AUTH_CALL.test(body)) return "auth";
  // form-drafts: requireSession() is a local one-line wrapper around auth().
  if (/(?<![\w.])requireSession\s*\(/.test(body) && /(?<![\w.])auth\s*\(\s*\)/.test(strip(fileSource))) return "auth";
  if (/status:\s*405\b/.test(body) && body.length < 400) return "stub";
  return null;
}

const routes = readdirSync(APP, { recursive: true })
  .map((p) => p.replaceAll("\\", "/"))
  .filter((p) => /(^|\/)route\.(?:ts|tsx|js|mjs)$/.test(p))
  .sort();
const read = (rel) => readFileSync(resolve(APP, rel), "utf8");

test("the checker tells an authenticated handler, a 405 stub and an open handler apart", () => {
  const fixture = `
export async function GET() {
  // the proxy covers no /api/* path
  const session = await auth();
  return NextResponse.json({ ok: !!session });
}
export async function POST(req: Request) {
  return NextResponse.json(await req.json());
}
export async function DELETE() {
  return NextResponse.json({ error: "method_not_allowed" }, { status: 405 });
}
// auth() in a comment is not a call
export async function PUT() { return new Response(null); }
`;
  assert.deepEqual(
    handlersOf(fixture).map((h) => [h.name, guardOf(h, fixture)]),
    [["GET", "auth"], ["POST", null], ["DELETE", "stub"], ["PUT", null]],
  );
});

test("every public-by-design route still exists, and says why it is public", () => {
  for (const [rel, why] of Object.entries(PUBLIC_BY_DESIGN)) {
    assert.ok(routes.includes(rel), `${rel} is listed as public but is not a route; remove the stale entry`);
    assert.ok(why.length > 40, `${rel} needs a real reason`);
  }
});

test("every route handler authenticates, is a 405 stub, or is public by design", () => {
  assert.ok(routes.length > 0, "no route files found under apps/web/src/app");
  const open = [];
  for (const rel of routes) {
    if (rel in PUBLIC_BY_DESIGN) continue;
    const source = read(rel);
    const handlers = handlersOf(source);
    if (handlers.length === 0) open.push(`${rel}: exports no HTTP handler this test recognises`);
    for (const h of handlers) if (!guardOf(h, source)) open.push(`${rel}: ${h.name} does not authenticate`);
  }
  assert.deepEqual(
    open,
    [],
    "Authenticate with auth() / requireApiSession() / requireApiRole() at the top of the handler, " +
      "or add the file to PUBLIC_BY_DESIGN with the reason it is public.",
  );
});
