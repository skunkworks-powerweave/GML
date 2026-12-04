// The Content-Security-Policy the proxy sends, per environment.
//
// ── THE DEFECT ───────────────────────────────────────────────────────────────
//
// `next dev` could not be used. The production policy was applied in
// development too, and React's development build uses eval() (to rebuild
// server error stacks in the browser) while the dev server's hot reload opens
// a websocket. Both were blocked, so pages rendered but never hydrated: no
// click handler ran, no select changed, and a developer saw a dead page with a
// console full of CSP violations. Next's own CSP guide
// (node_modules/next/dist/docs/01-app/02-guides/content-security-policy.md)
// allows 'unsafe-eval' in development for exactly this reason.
//
// The allowance must never reach production, so both sides are pinned here by
// building the real policy under each NODE_ENV.
//
// ── THE SECOND DEFECT: upgrade-insecure-requests ON PLAIN HTTP (spec 172 W7) ──
//
// The policy always carried upgrade-insecure-requests, which makes the browser
// fetch over https every http: URL the page asks for, redirect targets
// included. On a plain-http origin there is no https to upgrade to:
//   - on a LAN address (the demo opened from a phone on the same wifi) every
//     script, stylesheet and font of the page went to https and failed, so no
//     page could run;
//   - on http://localhost, which Chromium otherwise leaves alone, a redirect
//     was still upgraded. The router prefetches every Link in view, and while
//     a new login must replace the password an administrator gave her, the
//     proxy answers her locked menu's /dashboard and /inbox with a 307 to
//     /settings?password=required: both were followed to
//     https://localhost:<port> and failed (ERR_SSL_PROTOCOL_ERROR) on every
//     page. Found while diagnosing an aborted page.goto in 05-admin.spec.ts
//     (spec 172 W7); a probe could not make these failures abort a navigation,
//     so they are a defect of their own, not that failure's cause.
//
// The directive now follows isSecureOrigin(APP_URL, x-forwarded-proto), the
// rule the session cookie's Secure attribute already follows: production over
// https keeps it, plain http does not get it. Pinned below for both policies
// and through the real proxy.

import { test } from "node:test";
import assert from "node:assert/strict";

const directive = (csp: string, name: string) =>
  csp.split(";").map((d) => d.trim()).find((d) => d.startsWith(`${name} `)) ?? "";
const upgrades = (csp: string) => csp.split(";").map((d) => d.trim()).includes("upgrade-insecure-requests");

/** The policy under a NODE_ENV, for a site served over https (as production is). */
async function policyUnder(env: string): Promise<string> {
  const saved = process.env.NODE_ENV;
  (process.env as Record<string, string>).NODE_ENV = env;
  try {
    const { buildCsp } = await import("../../apps/web/src/lib/csp.ts");
    return buildCsp("test-nonce", true);
  } finally {
    (process.env as Record<string, string | undefined>).NODE_ENV = saved;
  }
}

test("production: nonce-only scripts, no eval, no plain websockets", async () => {
  const csp = await policyUnder("production");
  const scripts = directive(csp, "script-src");
  assert.match(scripts, /'nonce-test-nonce'/);
  assert.match(scripts, /'strict-dynamic'/);
  assert.doesNotMatch(scripts, /unsafe-eval|unsafe-inline/, "neither is needed by React or Next in production");
  assert.doesNotMatch(directive(csp, "connect-src"), /(^|\s)ws:/);
  assert.ok(upgrades(csp), "over https, insecure requests are upgraded");
});

test("development: React's eval and the hot-reload socket are allowed, so the dev server works", async () => {
  const csp = await policyUnder("development");
  assert.match(directive(csp, "script-src"), /'unsafe-eval'/);
  assert.match(directive(csp, "connect-src"), /(^|\s)ws:/);
  assert.match(directive(csp, "script-src"), /'nonce-test-nonce'/, "the nonce policy itself is unchanged");
});

test("anything that is not exactly 'development' gets the production policy", async () => {
  for (const env of ["test", "staging", ""]) {
    assert.doesNotMatch(directive(await policyUnder(env), "script-src"), /unsafe-eval/, `NODE_ENV=${JSON.stringify(env)}`);
  }
});

test("upgrade-insecure-requests is sent for a secure origin only, by both policies, and nothing else changes", async () => {
  const { buildCsp, buildScormContentCsp } = await import("../../apps/web/src/lib/csp.ts");
  assert.ok(upgrades(buildCsp("n", true)));
  assert.ok(upgrades(buildScormContentCsp(true)));
  assert.equal(upgrades(buildCsp("n", false)), false, "plain http: nothing to upgrade to");
  assert.equal(upgrades(buildScormContentCsp(false)), false, "the package policy follows the same rule");
  const without = (csp: string) => csp.split(";").map((d) => d.trim()).filter((d) => d !== "upgrade-insecure-requests").join("; ");
  assert.equal(without(buildCsp("n", true)), buildCsp("n", false), "every other directive is the same over http");
  assert.equal(without(buildScormContentCsp(true)), buildScormContentCsp(false));
});

test("the proxy sends it when the site is https (APP_URL, or Caddy's forwarded protocol), and not on the plain-http demo", async () => {
  const { webRequire } = await import("./_auth-harness.ts");
  const { NextRequest } = webRequire("next/server") as typeof import("next/server");
  const { default: proxy } = await import("../../apps/web/src/proxy.ts");
  const env = process.env as Record<string, string | undefined>;
  const saved = { APP_URL: env.APP_URL, url: env.NEXT_PUBLIC_SUPABASE_URL, key: env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY };
  // With no Supabase project configured the proxy returns straight after
  // building the response, which already carries the policy.
  delete env.NEXT_PUBLIC_SUPABASE_URL;
  delete env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const sent = async (appUrl: string | undefined, headers: Record<string, string> = {}) => {
    if (appUrl === undefined) delete env.APP_URL;
    else env.APP_URL = appUrl;
    const res = await proxy(new NextRequest("http://localhost:3101/login", { headers }));
    const csp = res.headers.get("content-security-policy") ?? "";
    assert.match(csp, /'nonce-[^']+'/, "the request got the app's policy");
    return csp;
  };
  try {
    assert.ok(upgrades(await sent("https://lms.goldenmilelearning.org")), "production over https keeps the directive");
    assert.ok(upgrades(await sent(undefined, { "x-forwarded-proto": "https" })), "no APP_URL: Caddy's forwarded protocol decides");
    assert.equal(upgrades(await sent("http://localhost:3101")), false, "the demo and the browser tests: plain http");
    assert.equal(upgrades(await sent(undefined)), false, "no APP_URL and no forwarded protocol: plain http");
    assert.equal(upgrades(await sent("http://localhost:3101", { "x-forwarded-proto": "https" })), false, "APP_URL wins, as it does for the cookie");
  } finally {
    for (const [name, value] of [["APP_URL", saved.APP_URL], ["NEXT_PUBLIC_SUPABASE_URL", saved.url], ["NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", saved.key]] as const) {
      if (value === undefined) delete env[name];
      else env[name] = value;
    }
  }
});
