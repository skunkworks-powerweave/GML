// Signing in, going on and signing out from a phone (spec 174, F3), executed: the
// real route and auth.ts against ./_fake_gotrue.ts and the test database.
//
// The rule: the phone's sign-in is the website's sign-in, with the tokens in the
// answer instead of in cookies. The same limits (and the same counters), the same
// refusals, the same audit rows. What a token opens afterwards is in
// app-api-access.test.ts.

import { appProvider, closeAppDb, consoleOf, EVERY_ROUTE, freshIp, phone, request, resetRequest, webRequire, type AppProvider } from "./_app-api.ts";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { needsDatabase, tag } from "./_harness.js";
import { fixture, type Fixture } from "./_admin-fixture.js";
import { form, outcome } from "./_auth-harness.ts";

const skip = needsDatabase();
const t = tag("appsess");
let p: AppProvider;
let f: Fixture;

before(async () => {
  if (skip) return;
  p = await appProvider();
  f = fixture(p.pg, t);
});
after(async () => {
  if (skip) return;
  await f.cleanup();
  await p.close();
  await closeAppDb();
});

let n = 0;
const person = async (role = "teacher") => f.user(role, `p${++n}`);
const login = async (role?: string, meta?: Record<string, unknown>) => p.account(await person(role), meta);
const b64 = (v: unknown) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");
const parts = (token: string) => token.split(".") as [string, string, string];
const claimsOf = (token: string) => JSON.parse(Buffer.from(parts(token)[1], "base64url").toString()) as Record<string, unknown>;
const hashOf = (email: string) => createHash("sha256").update(email).digest("hex").slice(0, 16);
const passwordGrants = () => p.fake.calls("POST", "/token").filter((c) => c.query.get("grant_type") === "password").length;

type Row = { action: string; entity_type: string; entity_id: string | null; actor: string | null; metadata: Record<string, unknown> };
/** The audit rows about one login: its own, and the failed attempts at its address. */
const audit = async (u: { id: string; email: string }): Promise<Row[]> =>
  (
    await p.pg.query(
      `SELECT action, entity_type, entity_id, user_id AS actor, metadata FROM audit_log WHERE action LIKE 'auth.%' AND (entity_id = $1 OR metadata->>'emailHash' = $2) ORDER BY created_at, id`,
      [u.id, hashOf(u.email)],
    )
  ).rows as Row[];

/** The website's login form, from a browser at `ip`. */
async function webForm(ip: string, email: string, password: string) {
  resetRequest({ "x-real-ip": ip });
  const { loginAction } = await import("../../apps/web/src/app/login/actions.ts");
  const r = await outcome(() => loginAction(undefined, form({ email, password, from: "" })));
  return r.kind === "redirect" ? "ok" : ((r as { value: { error?: string } }).value.error ?? "?");
}

test("the harness runs the real auth.ts, not the stub", async () => {
  const auth = await import("../../apps/web/src/auth.ts");
  assert.equal(typeof auth.bearerSession, "function");
});

test("a right password gives both tokens, one session, the audit row and last seen; no cookie is written", { skip }, async () => {
  const u = await login("teacher");
  const r = await phone.signIn(`  ${u.email.toUpperCase()} `, u.password);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.user, { id: u.id, name: `p${n} ${t}`, email: u.email, role: "teacher" });
  assert.equal(r.body.expiresIn, 900);
  assert.match(r.headers.get("cache-control") ?? "", /no-store/);
  assert.equal((await p.fake.sessionsOf(u.id)).length, 1);
  assert.deepEqual(request.cookieWrites, []);
  assert.deepEqual(await audit(u), [{ action: "auth.sign_in", entity_type: "user", entity_id: u.id, actor: u.id, metadata: { method: "password" } }]);
  const { rows } = await p.pg.query("SELECT last_seen_at > now() - interval '1 minute' AS seen FROM users WHERE id = $1", [u.id]);
  assert.equal(rows[0].seen, true);
  assert.equal((await phone.bootstrap(r.body.accessToken)).status, 200);
});

test("the same refusals and the same audit rows as the website's form", { skip }, async () => {
  const cases: [string, () => Promise<{ id: string; email: string; password: string }>, string | null, string, number][] = [
    ["wrong password", () => login(), "wrong", "invalid_credentials", 401],
    ["no such login", async () => ({ id: randomUUID(), email: `nobody-${randomUUID()}@example.test`, password: "x" }), null, "invalid_credentials", 401],
    ["banned at the provider", async () => Object.assign(await login(), { bannedUntil: "2126-01-01T00:00:00Z" }), null, "invalid_credentials", 401],
    ["address not confirmed", async () => Object.assign(await login(), { emailConfirmed: false }), null, "email_not_confirmed", 403],
    [
      "deactivated",
      async () => {
        const u = await login();
        await p.pg.query("UPDATE users SET active = false WHERE id = $1", [u.id]);
        return u;
      },
      null,
      "inactive",
      403,
    ],
    [
      "every responsibility ended",
      async () => {
        const u = await login("member");
        await f.row("ascend_participants", { full_name: `Ended ${t}`, institution_kind: "na", user_id: u.id, active: false });
        return u;
      },
      null,
      "inactive",
      403,
    ],
  ];
  for (const [label, make, password, error, status] of cases) {
    const [web, app] = [await make(), await make()];
    assert.equal(await webForm(freshIp(), web.email, password ?? web.password), error, `${label}: website`);
    const r = await phone.signIn(app.email, password ?? app.password);
    assert.deepEqual([r.status, r.body], [status, { error }], label);
    const [a, b] = [await audit(web), await audit(app)];
    assert.equal(b.length, 1, `${label}: one row`);
    assert.deepEqual(b, a.map((row) => ({ ...row, metadata: { ...row.metadata, emailHash: hashOf(app.email) } })), `${label}: the same row`);
    assert.deepEqual(await p.fake.sessionsOf(app.id), [], `${label}: no session is left behind`);
  }
});

test("a body that is not a sign-in is refused and nobody is asked", { skip }, async () => {
  const asked = p.fake.seen.length;
  for (const body of [{}, { email: "a@example.test" }, { email: "  ", password: "x" }, { email: "a@example.test", password: "" }, { email: 1, password: 2 }, { refreshToken: "" }, { refreshToken: ["x"] }, [], null, "text"]) {
    const r = await phone.post(JSON.stringify(body));
    assert.deepEqual([r.status, r.body], [400, { error: "missing_fields" }], JSON.stringify(body));
  }
  assert.deepEqual([(await phone.post("{")).body, (await phone.post(JSON.stringify({ email: "a@example.test", password: "x".repeat(20_000) }))).body], [{ error: "invalid_json" }, { error: "too_large" }]);
  assert.equal(p.fake.seen.length, asked);
});

test("one limit for both doors: guesses on the website and in the app count together", { skip }, async () => {
  const [u, ip] = [await login(), freshIp()];
  for (let i = 0; i < 5; i++) assert.equal(await webForm(ip, u.email, `wrong-${i}`), "invalid_credentials");
  for (let i = 0; i < 5; i++) assert.equal((await phone.signIn(u.email, `wrong-a${i}`, { ip })).error, "invalid_credentials");
  const evaluated = passwordGrants();
  const r = await phone.signIn(u.email, u.password, { ip });
  assert.deepEqual([r.status, r.error], [429, "rate_limited"], "the 11th, even with the right password");
  assert.equal(await webForm(ip, u.email, u.password), "rate_limited");
  assert.equal(passwordGrants(), evaluated, "a throttled attempt never reaches the provider");
  assert.equal((await audit(u)).length, 10, "a throttled attempt writes no row");
  assert.equal((await phone.signIn(u.email, u.password)).status, 200, "her own address is not locked");
});

test("a right password gives its count back, so a room behind one address is not locked out", { skip }, async () => {
  const [u, ip] = [await login(), freshIp()];
  for (let i = 0; i < 12; i++) assert.equal((await phone.signIn(u.email, u.password, { ip })).status, 200, `sign-in ${i + 1}`);
});

test("a busy provider is no guess: 429 for the app, no row, and the right password works at once after it", { skip }, async () => {
  const [u, ip] = [await login(), freshIp()];
  p.fake.setFault((r) => (r.path === "/token" ? { status: 429, code: "over_request_rate_limit" } : null));
  try {
    for (let i = 0; i < 12; i++) {
      const r = await phone.signIn(u.email, u.password, { ip });
      assert.deepEqual([r.status, r.body], [429, { error: "rate_limited" }], `press ${i + 1}`);
    }
  } finally {
    p.fake.setFault(null);
  }
  assert.equal((await audit(u)).length, 0);
  assert.equal((await phone.signIn(u.email, u.password, { ip })).status, 200);
});

test("a password set by an administrator is changed on the website first: no token, no session", { skip }, async () => {
  const u = await login("teacher", { must_change_password: true });
  const r = await phone.signIn(u.email, u.password);
  assert.deepEqual([r.status, r.body], [403, { error: "password_change_required" }]);
  assert.deepEqual(await p.fake.sessionsOf(u.id), []);
  assert.deepEqual((await audit(u)).map((x) => [x.action, x.metadata.reason]), [["auth.sign_in_failed", "password_change_required"]]);
});

test("refresh gives new tokens for the same session and writes no audit row; the old refresh token is spent", { skip }, async () => {
  const s = await p.signedIn(await person());
  const rows = (await audit(s.user)).length;
  const r = await phone.refresh(s.refreshToken);
  assert.equal(r.status, 200);
  assert.notEqual(r.body.refreshToken, s.refreshToken);
  assert.equal(p.sessionIdOf(r.body.accessToken), p.sessionIdOf(s.accessToken));
  assert.equal((await phone.bootstrap(r.body.accessToken)).status, 200);
  assert.equal((await audit(s.user)).length, rows);
  const again = await phone.refresh(s.refreshToken);
  assert.deepEqual([again.status, again.body], [401, { error: "unauthenticated" }]);
});

test("refresh is refused for a login that may not go on", { skip }, async () => {
  const off = await p.signedIn(await person());
  await p.pg.query("UPDATE users SET active = false WHERE id = $1", [off.user.id]);
  assert.deepEqual((await phone.refresh(off.refreshToken)).body, { error: "inactive" });

  // The provider's hook lets her through; the account check does not.
  const ended = await p.signedIn(await person("member"));
  await f.row("ascend_participants", { full_name: `Ended ${t}`, institution_kind: "na", user_id: ended.user.id, active: false });
  assert.deepEqual((await phone.refresh(ended.refreshToken)).body, { error: "unauthenticated" });

  const must = await p.signedIn(await person());
  must.user.appMetadata.must_change_password = true;
  assert.deepEqual((await phone.refresh(must.refreshToken)).body, { error: "password_change_required" });

  const revoked = await p.signedIn(await person());
  const { revokeAllSessions } = await import("../../apps/web/src/lib/supabase/sessions.ts");
  assert.deepEqual(await revokeAllSessions(revoked.user.id), { ok: true, ended: 1 });
  assert.deepEqual((await phone.refresh(revoked.refreshToken)).body, { error: "unauthenticated" });
});

test("invented refresh tokens are stopped after 100 from one address; the website's sign-in there is not", { skip }, async () => {
  const [s, ip] = [await p.signedIn(await person()), freshIp()];
  let { refreshToken } = s;
  for (let i = 0; i < 3; i++) {
    const r = await phone.refresh(refreshToken, { ip });
    assert.equal(r.status, 200);
    refreshToken = r.body.refreshToken;
  }
  for (let i = 0; i < 100; i++) assert.equal((await phone.refresh(randomUUID(), { ip })).status, 401, `guess ${i + 1}: a refresh that worked does not count`);
  const asked = p.fake.calls("POST", "/token").length;
  assert.deepEqual((await phone.refresh(refreshToken, { ip })).body, { error: "rate_limited" });
  assert.equal(p.fake.calls("POST", "/token").length, asked);
  const u = await login();
  assert.equal(await webForm(ip, u.email, u.password), "ok");
  assert.equal((await phone.refresh(refreshToken)).status, 200, "and her token still works from elsewhere");
});

test("signing out ends this session at the provider, at once and only this one", { skip }, async () => {
  const id = await person();
  const one = await p.signedIn(id);
  const two = (await phone.signIn(one.user.email, one.user.password)).body;
  const r = await phone.signOut(one.accessToken);
  assert.deepEqual([r.status, r.raw], [204, ""]);
  assert.deepEqual((await p.fake.sessionsOf(id)).map((s) => s.id), [p.sessionIdOf(two.accessToken)]);
  for (const [route, call] of EVERY_ROUTE) assert.deepEqual((await call(one.accessToken)).body, { error: "unauthenticated" }, `${route}: an access token that has not expired is over too`);
  assert.equal((await phone.refresh(one.refreshToken)).status, 401);
  assert.equal((await phone.bootstrap(two.accessToken)).status, 200, "her other device goes on");
  const { endBearerSession } = await import("../../apps/web/src/auth.ts");
  assert.equal(await endBearerSession(one.accessToken), true, "two sign-outs at once: the second finds it ended, which is no failure");
  assert.deepEqual((await audit(one.user)).filter((x) => x.action === "auth.sign_out"), [{ action: "auth.sign_out", entity_type: "user", entity_id: id, actor: id, metadata: {} }]);
});

test("a token that is expired, altered, made up or signed by somebody else opens nothing", { skip }, async () => {
  const s = await p.signedIn(await person("super_admin"));
  const [head, body, mark] = parts(s.accessToken);
  const claims = claimsOf(s.accessToken);
  const other = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;
  const by = (header: unknown, payload: unknown) => {
    const input = `${b64(header)}.${b64(payload)}`;
    return `${input}.${sign("sha256", Buffer.from(input), { key: other, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
  };
  const kid = (JSON.parse(Buffer.from(head, "base64url").toString()) as { kid: string }).kid;
  const hs = `${b64({ alg: "HS256", typ: "JWT" })}.${body}`;
  p.fake.setAccessTokenTtl(-10);
  const expired = (await p.fake.deviceSignIn(s.user.email, s.user.password)).body.access_token as string;
  p.fake.setAccessTokenTtl(900);
  const flipped = mark.startsWith("A") ? `B${mark.slice(1)}` : `A${mark.slice(1)}`;

  const tokens: [string, string | null][] = [
    ["none", null],
    ["expired", expired],
    ["another person's id", `${head}.${b64({ ...claims, sub: randomUUID() })}.${mark}`],
    ["a longer life", `${head}.${b64({ ...claims, exp: 4102444800 })}.${mark}`],
    ["another session", `${head}.${b64({ ...claims, session_id: randomUUID() })}.${mark}`],
    ["signature changed", `${head}.${body}.${flipped}`],
    ["no signature", `${b64({ alg: "none", kid, typ: "JWT" })}.${body}.${mark}`],
    ["signed with the public key's name", by({ alg: "ES256", kid, typ: "JWT" }, claims)],
    ["signed by an unknown key", by({ alg: "ES256", kid: "somebody-else", typ: "JWT" }, claims)],
    ["signed with a guessed secret", `${hs}.${createHmac("sha256", "guess").update(hs).digest("base64url")}`],
    ["the publishable key", process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!],
    ["the refresh token", s.refreshToken],
    ["not a token", "x.y.z"],
  ];
  // With no key of that name, or a shared secret, the library asks the provider, which checks the signature. The stand-in does not.
  p.fake.setFault((r) => (r.path === "/user" ? { status: 403, code: "bad_jwt", message: "invalid JWT: signature is invalid" } : null));
  try {
    for (const [label, token] of tokens) {
      for (const [route, call] of EVERY_ROUTE) {
        const r = await call(token);
        assert.deepEqual([r.status, r.body], [401, { error: "unauthenticated" }], `${label}: ${route}`);
      }
    }
  } finally {
    p.fake.setFault(null);
  }
  for (const authorization of [s.accessToken, `Basic ${s.accessToken}`, `Bearer  ${s.accessToken}`, `Bearer ${s.accessToken}, Bearer ${s.accessToken}`, `Bearer ${s.accessToken} x`]) {
    assert.equal((await phone.bootstrap(null, { headers: { authorization } })).status, 401, `header form: ${authorization.slice(0, 12)}`);
  }
  assert.equal((await phone.bootstrap(null, { query: `?access_token=${s.accessToken}` })).status, 401, "never from the address");
  assert.equal((await phone.bootstrap(null, { headers: { authorization: `bearer ${s.accessToken}` } })).status, 200, "the scheme's case does not matter");
});

test("the provider or the database is away: try again later, never signed out", { skip }, async () => {
  const s = await p.signedIn(await person());
  p.fake.setOutage(503);
  try {
    assert.deepEqual([(await phone.signIn(s.user.email, s.user.password)).status, (await phone.signOut(s.accessToken)).status], [503, 503]);
    assert.equal((await phone.bootstrap(s.accessToken)).status, 200, "reading needs the provider's keys only, which are held");
  } finally {
    p.fake.setOutage(null);
  }
  assert.equal((await phone.bootstrap(s.accessToken)).status, 200, "and the failed sign-out ended nothing");
  assert.equal((await audit(s.user)).filter((x) => x.action === "auth.sign_out").length, 0);

  const { db } = webRequire("@gml/db") as { db: { execute: (q: unknown) => Promise<unknown> } };
  const execute = db.execute;
  db.execute = () => Promise.reject(new Error("the database is away"));
  try {
    for (const [route, call] of EVERY_ROUTE) assert.deepEqual((await call(s.accessToken)).body, { error: "unavailable" }, route);
  } finally {
    db.execute = execute;
  }
});

test("no token and no password in a log line, an audit row or a refusal", { skip }, async () => {
  const u = await login();
  const since = (await p.pg.query("SELECT now() AS at")).rows[0].at as Date;
  const secrets: string[] = [u.password];
  const answers: string[] = [];
  const said = await consoleOf(async () => {
    const wrong = `secret-${randomUUID()}`;
    secrets.push(wrong);
    answers.push((await phone.signIn(u.email, wrong)).raw);
    const s = (await phone.signIn(u.email, u.password)).body;
    secrets.push(s.accessToken, s.refreshToken);
    answers.push((await phone.bootstrap(`${s.accessToken}x`)).raw, (await phone.bootstrap(s.accessToken)).raw);
    const next = (await phone.refresh(s.refreshToken)).body;
    secrets.push(next.accessToken, next.refreshToken);
    answers.push((await phone.refresh(s.refreshToken)).raw);
    p.fake.setOutage(500);
    answers.push((await phone.signOut(next.accessToken)).raw, (await phone.signIn(u.email, u.password)).raw);
    p.fake.setOutage(null);
    answers.push((await phone.signOut(next.accessToken)).raw, (await phone.signOut(next.accessToken)).raw);
  });
  const { rows } = await p.pg.query("SELECT coalesce(string_agg(row_to_json(a)::text, ' '), '') AS all FROM audit_log a WHERE created_at >= $1 AND action LIKE 'auth.%'", [since]);
  for (const secret of secrets) {
    for (const [where, text] of [["log", said], ["audit", rows[0].all as string], ["answer", answers.join(" ")]] as const) assert.ok(!text.includes(secret), `a secret in: ${where}`);
  }
  assert.ok(!(rows[0].all as string).includes(u.email), "nor the address as typed");
});
