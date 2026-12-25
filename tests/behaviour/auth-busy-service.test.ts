// A renewal that a busy sign-in service refuses (spec 175), executed: the real
// proxy.ts and auth.ts against ./_fake_gotrue.ts. (The browser's own renewal, during
// an upload, is in auth-browser-session-cookie.test.ts.)
//
// All renewals come from one address, and the service takes only so many at once.
// auth-js took its 429 for the end of the session and removed the cookie: a hall
// that went on after a pause was sent to the sign-in page. Now such a refusal, and
// no other, is tried again for a short while; if the service is still busy the
// answer is "try again", never "signed out" and never a page.

import { appProvider, closeAppDb, phone, request, resetRequest, webRequire, freshIp, type AppProvider } from "./_app-api.ts";
import { test, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { needsDatabase, tag } from "./_harness.js";
import { fixture, type Fixture } from "./_admin-fixture.js";
import { outcome } from "./_auth-harness.ts";
import type { Fault, Seen } from "./_fake_gotrue.ts";

const skip = needsDatabase();
const t = tag("busy");
let p: AppProvider;
let f: Fixture;

const authModule = () => import("../../apps/web/src/auth.ts");

before(async () => {
  if (skip) return;
  p = await appProvider();
  f = fixture(p.pg, t);
  const { RENEWAL } = await import("../../apps/web/src/lib/supabase/renewal.ts");
  RENEWAL.waitsMs = [5, 5, 5, 5];
  await import("../../apps/web/src/proxy.ts");
});
afterEach(() => {
  if (skip) return;
  p.fake.setFault(null);
  p.fake.setAccessTokenTtl(900);
});
after(async () => {
  if (skip) return;
  await f.cleanup();
  await p.close();
  await closeAppDb();
});

type Browser = Record<string, string>;
let n = 0;

/** A teacher's browser whose pass has `left` seconds to go; the next one she gets is a normal one. */
async function browser(left = -10): Promise<{ id: string; cookies: Browser; user: Awaited<ReturnType<AppProvider["account"]>> }> {
  const id = await f.user("teacher", `p${++n}`);
  const user = await p.account(id);
  p.fake.setAccessTokenTtl(left);
  resetRequest({ "x-real-ip": freshIp() });
  const { signInWithPassword } = await authModule();
  assert.equal((await signInWithPassword(user.email, user.password)).error, null);
  p.fake.setAccessTokenTtl(900);
  return { id, user, cookies: { ...request.cookies } };
}

const isRenewal = (r: Seen) => r.path === "/token" && r.query.get("grant_type") === "refresh_token";
const renewals = () => p.fake.seen.filter(isRenewal).length;
/** The service refuses renewals with these, one after the other; then it answers (or, with `ever`, never does). */
function refuse(faults: Fault[], ever = false): void {
  let i = 0;
  p.fake.setFault((r) => (isRenewal(r) ? (faults[i++] ?? (ever ? faults.at(-1)! : null)) : null));
}
const BUSY: Fault = { status: 429, code: "over_request_rate_limit", message: "Request rate limit reached" };

async function viaProxy(path: string, cookies: Browser, headers: Record<string, string> = {}): Promise<Response> {
  const { NextRequest } = webRequire("next/server") as typeof import("next/server");
  const { default: proxy } = await import("../../apps/web/src/proxy.ts");
  const cookie = Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join("; ");
  return proxy(new NextRequest(`http://0.0.0.0:3000${path}`, { headers: { cookie, ...headers }, method: headers["next-action"] ? "POST" : "GET" }));
}
const passed = (r: Response) => r.status === 200 && r.headers.get("x-middleware-next") === "1";
/** The session cookies this answer writes into the browser: new values, or "" for a removal. */
const written = (r: Response) => r.headers.getSetCookie().filter((c) => /^sb-.+-auth-token/.test(c)).map((c) => c.split(";")[0]!.split("=")[1]!);

test("refused two times, then renewed: the page opens and the browser gets the new session", { skip }, async () => {
  const faults: [string, Fault[]][] = [
    ["busy", [BUSY, BUSY]],
    ["out of order", [{ status: 500 }, { status: 503 }]],
    ["no answer", [{ status: 0 }, { status: 0 }]],
  ];
  for (const [label, two] of faults) {
    const { cookies } = await browser();
    refuse(two);
    const before = renewals();
    const r = await viaProxy("/settings", cookies);
    assert.ok(passed(r), `${label}: ${r.status} ${r.headers.get("location")}`);
    assert.equal(renewals() - before, 3, label);
    assert.ok(written(r).length && written(r).every((v) => v !== ""), `${label}: the new session is written`);
  }
});

test("still busy: 503 and try again, in three languages, after a few tries; the browser keeps its session", { skip }, async () => {
  for (const [label, fault] of [["busy", BUSY], ["out of order", { status: 503 }], ["no answer", { status: 0 }]] as [string, Fault][]) {
    const { cookies } = await browser();
    refuse([fault], true);
    const before = renewals();
    const from = Date.now();
    const page = await viaProxy("/settings?x=1", cookies);
    assert.equal(page.status, 503, label);
    assert.equal(renewals() - before, 5, `${label}: once, and once after each of the four waits`);
    assert.ok(Date.now() - from < 2_000, `${label}: auth-js does not repeat it for half a minute on top`);
    const seconds = Number(page.headers.get("retry-after"));
    assert.ok(seconds >= 5 && seconds <= 10, `Retry-After ${seconds}`);
    assert.match(page.headers.get("cache-control") ?? "", /no-store/);
    assert.match(page.headers.get("content-security-policy") ?? "", /default-src 'self'/);
    assert.deepEqual(page.headers.getSetCookie(), [], `${label}: no cookie is written or removed`);
    const html = await page.text();
    for (const lang of ["en", "hi", "bo"]) assert.match(html, new RegExp(`<section lang="${lang}">`));
    assert.match(html, /Many people are using the LMS right now/);
    assert.ok(html.includes(`<meta http-equiv="refresh" content="${seconds}">`));
    assert.doesNotMatch(html, /saved|safe|<script/i, "it claims nothing about her text, and needs no script");

    // The workbook's save, and any other form: an error for the router, not a page and not the sign-in page.
    const action = await viaProxy("/programmes/learn/a/b", cookies, { "next-action": "abc" });
    assert.deepEqual([action.status, action.headers.get("content-type"), action.headers.get("x-action-redirect")], [503, "text/plain", null], label);
    const api = await viaProxy("/api/notifications/unread-count", cookies);
    assert.deepEqual([api.status, await api.json()], [503, { error: "unavailable" }], `${label}: 401 would mean that she signed out`);
    assert.equal((await viaProxy("/", cookies)).status, 503);

    p.fake.setFault(null);
    assert.ok(passed(await viaProxy("/settings?x=1", cookies)), `${label}: the same browser goes on when the service answers`);
  }
});

test("a public page and the network probe open at once, without the session that could not be renewed", { skip }, async () => {
  const { cookies } = await browser();
  refuse([BUSY], true);
  for (const path of ["/login", "/login/forgot", "/request-account", "/api/ping"]) {
    const before = renewals();
    const r = await viaProxy(path, { ...cookies, "gml-locale": "hi" });
    assert.ok(passed(r), path);
    assert.equal(renewals() - before, 1, `${path}: no waiting`);
    assert.equal(r.headers.get("x-middleware-request-cookie"), "gml-locale=hi", `${path}: the page sees a visitor`);
    assert.deepEqual(r.headers.getSetCookie(), [], `${path}: the browser keeps her session`);
  }
});

test("a pass that still has time left is good while the service is busy", { skip }, async () => {
  const { cookies } = await browser(30);
  refuse([BUSY], true);
  const before = renewals();
  assert.ok(passed(await viaProxy("/settings", cookies)));
  assert.equal(renewals() - before, 1, "and nobody waits for a renewal that is not needed yet");
});

test("ended or switched off while we wait: signed out, whatever the service said before", { skip }, async () => {
  const ways: [string, (b: Awaited<ReturnType<typeof browser>>) => Promise<unknown> | void][] = [
    ["session ended", (b) => p.pg.query("DELETE FROM auth.sessions WHERE user_id = $1", [b.id])],
    ["login switched off", (b) => void (b.user.bannedUntil = "2126-01-01T00:00:00Z")],
  ];
  for (const [label, end] of ways) {
    const b = await browser();
    let tries = 0;
    let ending: Promise<unknown> | void;
    p.fake.setFault((r) => {
      if (!isRenewal(r) || ++tries > 2) return null;
      ending = end(b);
      return BUSY;
    });
    const r = await viaProxy("/settings", b.cookies);
    await ending;
    assert.equal(r.status, 307, label);
    assert.equal(new URL(r.headers.get("location")!).pathname, "/login", label);
    assert.equal(tries, 3, `${label}: the refusal stands, it is not tried again`);
    assert.ok(written(r).every((v) => v === ""), `${label}: the dead session is removed`);
  }
});

test("where the proxy does not run, auth() renews by the same rule", { skip }, async () => {
  const { auth } = await authModule();
  const { id, cookies } = await browser();
  const as = () => {
    resetRequest();
    request.cookies = { ...cookies };
  };
  as();
  refuse([BUSY], true);
  assert.equal(await auth(), null, "still busy: nobody is accepted");
  assert.deepEqual(request.cookieWrites, [], "and the session is kept");
  as();
  refuse([BUSY, BUSY]);
  assert.equal((await auth())?.user.id, id, "then renewed");
});

test("Sign out leaves no session in the browser, however busy the service is", { skip }, async () => {
  const { cookies } = await browser();
  resetRequest();
  request.cookies = { ...cookies, "gml-locale": "hi" };
  refuse([BUSY], true);
  const { signOut } = await authModule();
  assert.deepEqual(await outcome(() => signOut()), { kind: "redirect", location: "/login" });
  assert.deepEqual(Object.keys(request.cookies), ["gml-locale"]);
});

test("the app's renewal: tried again while busy, then 'try again', and never 'signed out'", { skip }, async () => {
  const s = await p.signedIn(await f.user("teacher", `p${++n}`));
  refuse([BUSY, { status: 503 }]);
  const good = await phone.refresh(s.refreshToken);
  assert.equal(good.status, 200);
  for (const [fault, status, error] of [[BUSY, 429, "rate_limited"], [{ status: 503 }, 503, "unavailable"], [{ status: 0 }, 503, "unavailable"]] as [Fault, number, string][]) {
    refuse([fault], true);
    const from = Date.now();
    const r = await phone.refresh(good.body.refreshToken);
    assert.deepEqual([r.status, r.body], [status, { error }]);
    assert.ok(Date.now() - from < 2_000);
  }
  p.fake.setFault(null);
  assert.equal((await phone.refresh(good.body.refreshToken)).status, 200);
});

test("the app's renewal: a hall behind one address is not locked out by busy answers", { skip }, async () => {
  const s = await p.signedIn(await f.user("teacher", `p${++n}`));
  const ip = freshIp();
  refuse([BUSY], true);
  for (let i = 0; i < 101; i++) assert.equal((await phone.refresh(s.refreshToken, { ip })).status, 429);
  p.fake.setFault(null);
  assert.equal((await phone.refresh(s.refreshToken, { ip })).status, 200);
});

test("everything that is not a renewal passes untouched, and a renewal is never tried without end", { skip }, async () => {
  const { renewal, RENEWAL } = await import("../../apps/web/src/lib/supabase/renewal.ts");
  const real = globalThis.fetch;
  const total = RENEWAL.totalMs;
  let calls = 0;
  globalThis.fetch = (async () => (calls++, new Response("{}", { status: 429 }))) as typeof fetch;
  try {
    const r = renewal([0, 5, 5]);
    assert.equal((await r.fetch("https://auth.example.test/auth/v1/token?grant_type=password")).status, 429);
    assert.deepEqual([calls, r.busy], [1, false], "a password sign-in keeps its own answer");
    RENEWAL.totalMs = -1;
    assert.equal((await r.fetch(`https://auth.example.test/auth/v1/token?grant_type=refresh_token&${randomUUID()}`)).status, 599);
    assert.deepEqual([calls, r.busy], [1, true], "no try after the time is up");
  } finally {
    RENEWAL.totalMs = total;
    globalThis.fetch = real;
  }
});
