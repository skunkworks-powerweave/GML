// What cannot be executed route by route (spec 174, F3): that ONLY the app's
// routes hand their request to the guard, and so only they read a bearer token;
// that the app API is off in every example and compose file; and the settings.

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { consoleOf } from "./_app-api.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SRC = `${ROOT}apps/web/src/`;
const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const code = (s: string) => s.replace(/(^|\s)\/\/.*$/gm, "$1").replace(/\/\*[\s\S]*?\*\//g, "");
const files = readdirSync(SRC, { recursive: true })
  .map((f) => String(f).replaceAll("\\", "/"))
  .filter((f) => /\.tsx?$/.test(f));
const APP = "app/api/app/v1/";

/** The arguments of every call of `name`, balanced; none for its definition. */
function callsOf(source: string, name: string): string[] {
  const out: string[] = [];
  for (const m of source.matchAll(new RegExp(`(?<!function )(?<![\\w.])${name}\\(`, "g"))) {
    let depth = 1;
    let i = m.index + m[0].length;
    const from = i;
    for (; depth > 0 && i < source.length; i++) depth += "([{".includes(source[i]!) ? 1 : ")]}".includes(source[i]!) ? -1 : 0;
    out.push(source.slice(from, i - 1).trim());
  }
  return out;
}
/** How many arguments; commas inside brackets do not count. */
const count = (args: string) => (args === "" ? 0 : args.replace(/\[[^\]]*\]|\([^)]*\)|\{[^}]*\}/g, "x").replace(/,\s*$/, "").split(",").length);

test("the reader above counts what it should", () => {
  assert.deepEqual(callsOf("requireApiSession(); requireApiRole([A, B], request); x.requireApiRole(1); function requireApiRole(a) {}", "requireApiRole"), ["[A, B], request"]);
  assert.deepEqual(["", "request", "[A, B]", "[A, B], request", "ADMIN_ROLES,\n"].map(count), [0, 1, 1, 2, 1]);
});

test("only the routes under /api/app/v1 pass their request to a guard, and every handler there does", () => {
  const passing: string[] = [];
  let web = 0;
  for (const f of files) {
    const source = code(read(SRC + f));
    const [session, role] = [callsOf(source, "requireApiSession"), callsOf(source, "requireApiRole")];
    if (session.some((a) => count(a) > 0) || role.some((a) => count(a) > 1)) passing.push(f);
    else web += session.length + role.length;
  }
  assert.ok(web >= 15, `only ${web} calls found: the reader is broken`);
  const outside = passing.filter((f) => !f.startsWith(APP) && f !== "lib/api-guards.ts");
  assert.deepEqual(outside, [], "a bearer token would open these");

  const routes = files.filter((f) => f.startsWith(APP) && f.endsWith("/route.ts"));
  assert.ok(routes.length >= 4);
  for (const f of routes) {
    const source = code(read(SRC + f));
    const handlers = [...source.matchAll(/^export async function (GET|POST|PUT|PATCH|DELETE)\([\s\S]*?^\}/gm)];
    assert.ok(handlers.length > 0, f);
    for (const h of handlers) assert.match(h[0], /requireApi(?:Session\((?:request|new Request)|Role\([^)]*, request)/, `${f} ${h[1]} hands its request to the guard`);
    assert.doesNotMatch(source, /(?<![\w.])auth\(|cookies\(|next\/headers|createSupabaseServerClient/, `${f} never reads a cookie`);
  }
});

test("the Authorization header is read in one place, and a token becomes a session in one place", () => {
  const readers = files.filter((f) => /headers\s*(?:\(\)\s*\))?\.get\(\s*["'`]authorization["'`]\s*\)/i.test(code(read(SRC + f))));
  assert.deepEqual(readers, ["lib/api-guards.ts"]);
  const users = files.filter((f) => callsOf(code(read(SRC + f)), "bearerSession").length > 0);
  assert.deepEqual(users, ["lib/api-guards.ts"]);
});

test("the app API is off in every example, compose file, image and script", () => {
  const tracked = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "--", ".env*", "*.yml", "*.yaml", "docker", "scripts", "apps/*/.env*", "*.json"], { cwd: ROOT, encoding: "utf8" })
    .split("\n")
    .filter((f) => f && !f.endsWith("pnpm-lock.yaml"));
  assert.ok(tracked.includes(".env.example") && tracked.includes("docker-compose.yml"));
  const on = tracked.filter((f) => /^(?!\s*(?:#|\/\/)).*\bAPP_API\b/m.test(read(ROOT + f)));
  assert.deepEqual(on, [], "these would switch it on, or pass it to the app");
  assert.match(read(`${ROOT}.env.example`), /^# APP_API=on$/m, "documented, and commented out");
});

test("the environment check: anything but `on` is off, and a mistake is said once in production", async () => {
  const { appApiOn, appOfflineDays, assertEnv } = await import("../../apps/web/src/lib/env.ts");
  const was = { ...process.env };
  try {
    for (const [value, on] of [[undefined, false], ["", false], ["on", true], ["ON", false], ["true", false], [" on", false]] as const) {
      if (value === undefined) delete process.env.APP_API;
      else process.env.APP_API = value;
      assert.equal(appApiOn(), on, String(value));
    }
    process.env.APP_OFFLINE_DAYS = "7";
    assert.equal(appOfflineDays(), 7);
    delete process.env.APP_OFFLINE_DAYS;
    assert.equal(appOfflineDays(), 14);

    (process.env as Record<string, string>).NODE_ENV = "production";
    process.env.APP_API = "yes";
    process.env.APP_OFFLINE_DAYS = "a fortnight";
    const said = await consoleOf(async () => void (assertEnv(), assertEnv()));
    assert.equal(said.match(/APP_API/g)?.length, 1);
    assert.equal(said.match(/APP_OFFLINE_DAYS/g)?.length, 1);
    process.env.APP_API = "on";
    process.env.APP_OFFLINE_DAYS = "14";
    assert.equal(await consoleOf(async () => void assertEnv()), "");
  } finally {
    for (const k of ["APP_API", "APP_OFFLINE_DAYS", "NODE_ENV"]) {
      if (was[k] === undefined) delete process.env[k];
      else process.env[k] = was[k];
    }
  }
});
