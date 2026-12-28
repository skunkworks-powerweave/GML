// The proxy's role x route authorization, EXECUTED (spec 172, F1-07, IA-04).
//
// proxy.ts's POLICIES table was pinned only by regex
// (tests/governance/test_150_middleware_401_vs_403) and the executed proxy
// tests cover the public paths and the must-change-password redirect. So a
// policy edit that opened /observation to a new role, or closed /dashboard to
// a teacher, changed no test. This runs the REAL proxy.ts for every prefix and
// every role against ./_fake_gotrue.ts, which mints the same ES256 tokens
// (with the `user_role` claim the access-token hook adds) that getClaims()
// verifies locally. No database is needed: a teacher or mentor token on a roles
// prefix also asks auth.ts's actorStatus whether her record is inactive (BQ-20),
// and these made-up users have no row, so that answer is null and the token's
// role stands. proxy-kept-login.test.ts runs the kept-login case with a database.
//
// Two layers, both must move together with a policy change:
//
//   1. EXPECTED below equals the POLICIES table in proxy.ts, exactly. The table
//      is not exported, so it is parsed out of the source; that is the only
//      thing read as text here.
//   2. Each prefix x role is executed, and the response is one of
//        login      redirect to /login?from=<path>   (no session, or a role the app does not know)
//        forbidden  rewrite to /forbidden, status 403 (signed in, role not allowed)
//        pass       NextResponse.next()
//
// A new prefix is one row in EXPECTED. A new role is a failure until it is
// added to ROLES_UNDER_TEST and given its column; spec 172's `member` has one.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { webRequire, closeAppDb } from "./_auth-harness.ts";
import { fakeGoTrue, type FakeGoTrue } from "./_fake_gotrue.ts";
import { ROLES, LEGACY_ROLES } from "../../packages/shared/src/auth/roles.ts";

const ADMIN = ["programme_admin", "super_admin"];
// Spelled out (not LEGACY_ROLES), so a change to that constant fails here too.
const LEGACY = ["teacher", "observer", "mentor", ...ADMIN];
const SIGNED_IN = "loggedIn"; // any role the app knows

/** Every POLICIES row: prefix -> the roles it admits, or SIGNED_IN. */
const EXPECTED: ReadonlyArray<readonly [prefix: string, allow: readonly string[] | typeof SIGNED_IN]> = [
  ["/admin", ADMIN],
  ["/progress", ADMIN],
  ["/dashboard", SIGNED_IN],
  ["/observation", LEGACY],
  ["/rtt", LEGACY],
  ["/mentorship", LEGACY],
  ["/gate", LEGACY],
  ["/videos", LEGACY],
  ["/forms", LEGACY],
  ["/quizzes", LEGACY],
  ["/scorm", LEGACY],
  ["/repo", LEGACY],
  ["/settings", SIGNED_IN],
  ["/uploads", LEGACY],
  ["/inbox", SIGNED_IN],
  ["/menu", SIGNED_IN],
  ["/approvals", SIGNED_IN],
  ["/teaching", LEGACY],
  ["/attendance", SIGNED_IN],
  ["/training", SIGNED_IN],
  ["/programmes", SIGNED_IN],
  ["/record", SIGNED_IN],
];

const ROLES_UNDER_TEST = ["member", "teacher", "observer", "mentor", "programme_admin", "super_admin"];
/** A role claim the app does not recognise (a future enum value an older image meets). */
const UNKNOWN_ROLE = "ghost";
const NO_SESSION = "no session";
const WHO = [...ROLES_UNDER_TEST, UNKNOWN_ROLE, NO_SESSION];

type Outcome = "login" | "forbidden" | "pass";

function expectedOutcome(allow: readonly string[] | typeof SIGNED_IN, who: string): Outcome {
  if (!ROLES_UNDER_TEST.includes(who)) return "login"; // no session, or a claim isRoleName() rejects: treated as signed out
  return allow === SIGNED_IN || allow.includes(who) ? "pass" : "forbidden";
}

let fake: FakeGoTrue;
let restoreEnv: () => void;
const cookieFor = new Map<string, string>();
const roleOfUser = new Map<string, string>();

/** Sign in against the stand-in with the real @supabase/ssr client and return the Cookie header it would send. */
async function signIn(role: string): Promise<string> {
  const { createServerClient } = webRequire("@supabase/ssr") as typeof import("@supabase/ssr");
  const password = `pw-${role}-${Math.random()}`;
  const user = fake.addUser({ email: `${role}.matrix@example.test`, password });
  roleOfUser.set(user.id, role);
  const jar = new Map<string, string>();
  const sb = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (list) => list.forEach(({ name, value }) => (value ? jar.set(name, value) : jar.delete(name))),
    },
  });
  const { error } = await sb.auth.signInWithPassword({ email: user.email, password });
  assert.equal(error, null, `sign-in as ${role}`);
  assert.ok(jar.size > 0, `the session cookie for ${role}`);
  return [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
}

before(async () => {
  fake = await fakeGoTrue({ hook: (id) => ({ role: roleOfUser.get(id)! }) });
  restoreEnv = fake.install();
  for (const role of [...ROLES_UNDER_TEST, UNKNOWN_ROLE]) cookieFor.set(role, await signIn(role));
});

after(async () => {
  restoreEnv();
  await fake.close();
  await closeAppDb();
});

/** What the real proxy does with GET `path` for `who`. */
async function run(path: string, who: string): Promise<Outcome | string> {
  const { NextRequest } = webRequire("next/server") as typeof import("next/server");
  const { default: proxy } = await import("../../apps/web/src/proxy.ts");
  const cookie = cookieFor.get(who);
  const res = await proxy(new NextRequest(`http://0.0.0.0:3000${path}`, cookie ? { headers: { cookie } } : undefined));
  const location = res.headers.get("location");
  if (location) {
    const to = new URL(location);
    const sentToLogin = to.pathname === "/login" && res.status >= 300 && res.status < 400 && to.searchParams.get("from") === path;
    return sentToLogin ? "login" : `redirect ${res.status} ${to.pathname}${to.search}`;
  }
  const rewrite = res.headers.get("x-middleware-rewrite");
  if (rewrite) return res.status === 403 && new URL(rewrite).pathname === "/forbidden" ? "forbidden" : `rewrite ${res.status} ${rewrite}`;
  return res.status === 200 && res.headers.get("x-middleware-next") === "1" ? "pass" : `other ${res.status}`;
}

test("EXPECTED is exactly the POLICIES table in proxy.ts, and the roles are the six the app has", () => {
  assert.deepEqual([...ROLES].sort(), [...ROLES_UNDER_TEST].sort(), `a role was added to ROLES: give it a column here (and, if it is ${UNKNOWN_ROLE}, drop it as the unknown sentinel)`);
  assert.deepEqual([...LEGACY_ROLES].sort(), [...LEGACY].sort(), "LEGACY_ROLES changed");

  const source = readFileSync(new URL("../../apps/web/src/proxy.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.match(source, /const LEGACY: RoleName\[\] = \[\.\.\.LEGACY_ROLES\];/, "proxy.ts no longer defines LEGACY from LEGACY_ROLES: update this parser");
  const literal = /const POLICIES: PolicyRule\[\] = (\[[\s\S]*?\n\]);/.exec(source)?.[1];
  assert.ok(literal, "could not find the POLICIES table in proxy.ts: update this parser");
  const rules = new Function("LEGACY", `return ${literal};`)([...LEGACY_ROLES]) as Array<{
    prefix: string;
    roles?: string[];
    loggedIn?: boolean;
  }>;
  const parsed = rules.map((r) => {
    assert.ok(r.roles ? !r.loggedIn : r.loggedIn === true, `${r.prefix}: a rule has either roles or loggedIn:true, not both or neither`);
    return [r.prefix, r.roles ? [...r.roles].sort() : SIGNED_IN] as const;
  });
  const byPrefix = (a: readonly [string, unknown], b: readonly [string, unknown]) => a[0].localeCompare(b[0]);
  const expected = EXPECTED.map(([p, allow]) => [p, allow === SIGNED_IN ? allow : [...allow].sort()] as const);
  assert.equal(new Set(parsed.map(([p]) => p)).size, parsed.length, "a prefix appears twice in POLICIES");
  assert.deepEqual([...parsed].sort(byPrefix), [...expected].sort(byPrefix));
});

for (const [prefix, allow] of EXPECTED) {
  test(`${prefix}: ${allow === SIGNED_IN ? "any signed-in role" : allow.join(", ")}`, async () => {
    const wrong: Array<{ path: string; who: string; expected: string; actual: string }> = [];
    for (const path of [prefix, `${prefix}/some/page`]) {
      for (const who of WHO) {
        const actual = await run(path, who);
        const expected = expectedOutcome(allow, who);
        if (actual !== expected) wrong.push({ path, who, expected, actual });
      }
    }
    assert.deepEqual(wrong, []);
  });
}

// A form sent from an open page (a Server Action POST, Next-Action header) that the
// proxy refuses must be neither rewritten nor redirected: either sends it to a page
// that lacks the action, and Next 16 forwards it back here, refused again, without
// end (UAT LC-D2). The client router is told where to go instead (x-action-redirect).
async function runAction(path: string, who: string): Promise<Outcome | string> {
  const { NextRequest } = webRequire("next/server") as typeof import("next/server");
  const { default: proxy } = await import("../../apps/web/src/proxy.ts");
  const cookie = cookieFor.get(who);
  const headers: Record<string, string> = { "next-action": "0".repeat(42) };
  if (cookie) headers.cookie = cookie;
  const res = await proxy(new NextRequest(`http://0.0.0.0:3000${path}`, { method: "POST", headers, body: "[]" }));
  if (res.headers.get("location") || res.headers.get("x-middleware-rewrite")) return `refused like a page view (${res.status})`;
  const to = res.headers.get("x-action-redirect");
  if (to === null) return res.status === 200 && res.headers.get("x-middleware-next") === "1" ? "pass" : `other ${res.status}`;
  const [target, kind] = to.split(";");
  const at = new URL(target, "http://0.0.0.0:3000");
  if (kind === "replace" && res.status === 401 && at.pathname === "/login" && at.searchParams.get("from") === path) return "login";
  if (kind === "replace" && res.status === 403 && target === path) return "forbidden";
  return `x-action-redirect ${res.status} ${to}`;
}

test("a refused form post is sent back to a page load, never rewritten or redirected (UAT LC-D2)", async () => {
  const wrong: Array<{ path: string; who: string; expected: string; actual: string }> = [];
  for (const [prefix, allow] of EXPECTED) {
    for (const path of [prefix, `${prefix}/some/page?x=1`]) {
      for (const who of WHO) {
        const actual = await runAction(path, who);
        const expected = expectedOutcome(allow, who);
        if (actual !== expected) wrong.push({ path, who, expected, actual });
      }
    }
  }
  assert.deepEqual(wrong, []);
});

test(`an unrecognised role claim ("${UNKNOWN_ROLE}") never passes a roles-restricted prefix`, async () => {
  const passed: string[] = [];
  for (const [prefix, allow] of EXPECTED) {
    if (allow === SIGNED_IN) continue;
    if ((await run(prefix, UNKNOWN_ROLE)) === "pass") passed.push(prefix);
  }
  assert.deepEqual(passed, []);
  assert.ok(!ROLES.includes(UNKNOWN_ROLE as never), `${UNKNOWN_ROLE} is now a role: it needs a column in this matrix, and the sentinel must change`);
});

test("a path with no rule is open to anyone, and a look-alike prefix is not the prefix", async () => {
  const open = ["/login", "/login/reset", "/auth/callback", "/auth/confirm", "/request-account", "/forbidden", "/api/ping", ...EXPECTED.map(([p]) => `${p}x`)];
  const blocked: string[] = [];
  for (const path of open) if ((await run(path, NO_SESSION)) !== "pass") blocked.push(path);
  assert.deepEqual(blocked, [], "policy-less paths must pass a signed-out visitor straight through (matchPolicy matches on a path-segment boundary)");
});
