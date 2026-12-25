// A session that was ended stops with the next protected request (spec 175),
// executed: the real auth.ts, proxy.ts and guards against ./_fake_gotrue.ts and
// the test database.
//
// A pass (access token) is verified without asking anybody and lasts up to an
// hour. Ending the sessions of a lost phone, of a login whose password was reset
// or of somebody who left stopped only the NEXT pass: the one already issued went
// on opening pages. Every request now asks auth.sessions, where the sign-in
// service keeps its sessions. For every role, on the website and in the app.

import { appProvider, closeAppDb, phone, request, resetRequest, webRequire, freshIp, type AppProvider } from "./_app-api.ts";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { needsDatabase, tag } from "./_harness.js";
import { fixture, type Fixture } from "./_admin-fixture.js";

const skip = needsDatabase();
const t = tag("ended");
let p: AppProvider;
let f: Fixture;

const authModule = () => import("../../apps/web/src/auth.ts");

before(async () => {
  if (skip) return;
  p = await appProvider();
  f = fixture(p.pg, t);
  await import("../../apps/web/src/proxy.ts");
});
after(async () => {
  if (skip) return;
  await f.cleanup();
  await p.close();
  await closeAppDb();
});

let n = 0;
async function login(role: string) {
  const id = await f.user(role, `p${++n}`);
  if (role === "member") await f.row("ascend_participants", { full_name: `P${n} ${t}`, institution_kind: "na", user_id: id });
  return p.account(id);
}
type Login = Awaited<ReturnType<typeof login>>;
type Browser = Record<string, string>;

/** A browser of its own: signs in through the app and keeps the cookies. */
async function browser(u: Login): Promise<Browser> {
  resetRequest({ "x-real-ip": freshIp() });
  const { signInWithPassword } = await authModule();
  assert.equal((await signInWithPassword(u.email, u.password)).error, null);
  return { ...request.cookies };
}

/** Who auth() says this browser is, on a page behind the proxy. */
async function who(cookies: Browser): Promise<string | null> {
  resetRequest();
  request.cookies = { ...cookies };
  return (await (await authModule()).auth())?.user.id ?? null;
}

async function viaProxy(path: string, cookies: Browser, headers: Record<string, string> = {}): Promise<Response> {
  const { NextRequest } = webRequire("next/server") as typeof import("next/server");
  const { default: proxy } = await import("../../apps/web/src/proxy.ts");
  const cookie = Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join("; ");
  return proxy(new NextRequest(`http://0.0.0.0:3000${path}`, { headers: { cookie, ...headers }, method: headers["next-action"] ? "POST" : "GET" }));
}
const passed = (r: Response) => r.status === 200 && r.headers.get("x-middleware-next") === "1";

const sessionOf = (cookies: Browser) => {
  const value = Object.entries(cookies).filter(([k]) => /auth-token/.test(k)).sort(([a], [b]) => a.localeCompare(b)).map(([, v]) => v).join("");
  const { access_token } = JSON.parse(Buffer.from(value.slice("base64-".length), "base64url").toString()) as { access_token: string };
  return p.sessionIdOf(access_token);
};

test("an ended session opens nothing at the next request, for every role; the person's other browser goes on", { skip }, async () => {
  for (const role of ["super_admin", "programme_admin", "teacher", "mentor", "observer", "member"]) {
    const u = await login(role);
    const [lost, kept] = [await browser(u), await browser(u)];
    assert.equal(await who(lost), u.id, `${role}: signed in`);
    assert.ok(passed(await viaProxy("/settings", lost)), `${role}: the proxy lets her pass`);

    await p.pg.query("DELETE FROM auth.sessions WHERE id = $1", [sessionOf(lost)]);

    assert.equal(await who(lost), null, `${role}: auth() refuses the pass that has not expired`);
    const { requireApiSession } = await import("../../apps/web/src/lib/api-guards.ts");
    assert.equal((await requireApiSession()).response?.status, 401, `${role}: an interface answers 401`);

    // Some pages leave the check to the proxy, and moving between pages does not run a layout again.
    const page = await viaProxy("/settings?x=1", lost);
    assert.equal(page.status, 307, `${role}: a page view goes to the sign-in page`);
    const to = new URL(page.headers.get("location")!);
    assert.deepEqual([to.pathname, to.searchParams.get("from")], ["/login", "/settings?x=1"]);
    const action = await viaProxy("/settings", lost, { "next-action": "abc" });
    assert.equal(action.status, 401);
    assert.match(action.headers.get("x-action-redirect") ?? "", /^\/login\?/);
    assert.ok(passed(await viaProxy("/login", lost)), `${role}: and the sign-in page opens, no circle`);

    assert.equal(await who(kept), u.id, `${role}: her other browser goes on`);
    assert.ok(passed(await viaProxy("/settings", kept)));
  }
});

test("ending all sessions and a password set for her both stop every browser at once", { skip }, async () => {
  const { revokeAllSessions } = await import("../../apps/web/src/lib/supabase/sessions.ts");
  const { supabaseAdmin } = await import("../../apps/web/src/lib/supabase/server.ts");
  const ways: [string, (id: string) => Promise<unknown>][] = [
    ["sessions ended", (id) => revokeAllSessions(id)],
    ["password set by an administrator", (id) => supabaseAdmin().auth.admin.updateUserById(id, { password: "another-Password-1" })],
  ];
  for (const [label, end] of ways) {
    const u = await login("teacher");
    const browsers = [await browser(u), await browser(u)];
    await end(u.id);
    for (const b of browsers) assert.equal(await who(b), null, label);
  }
});

test("the app: a pass of an ended session is refused", { skip }, async () => {
  const u = await login("member");
  const s = (await phone.signIn(u.email, u.password)).body;
  assert.equal((await phone.bootstrap(s.accessToken)).status, 200);
  await p.pg.query("DELETE FROM auth.sessions WHERE id = $1", [p.sessionIdOf(s.accessToken)]);
  const r = await phone.bootstrap(s.accessToken);
  assert.deepEqual([r.status, r.body], [401, { error: "unauthenticated" }]);
});

test("a session that cannot be checked is not accepted, and nobody is signed out for it", { skip }, async () => {
  const u = await login("super_admin");
  const cookies = await browser(u);
  const { db } = webRequire("@gml/db") as { db: { execute: (q: { queryChunks?: unknown }) => Promise<unknown> } };
  const execute = db.execute;
  let asked = 0;
  db.execute = (q) => (JSON.stringify(q.queryChunks).includes("auth.sessions") ? (asked++, Promise.reject(new Error("permission denied for schema auth"))) : execute.call(db, q));
  try {
    assert.equal(await who(cookies), null, "auth() refuses");
    const page = await viaProxy("/settings", cookies);
    assert.equal(page.status, 503, "not the sign-in page: we do not know that her session has ended");
    assert.ok(page.headers.get("retry-after"));
    assert.deepEqual(page.headers.getSetCookie(), [], "her cookie stays");
    assert.equal((await viaProxy("/settings", cookies, { "next-action": "abc" })).status, 503);
    assert.ok(asked >= 3);
  } finally {
    db.execute = execute;
  }
  assert.equal(await who(cookies), u.id, "and she goes on when it can be checked again");
});
