// What must be true of the phone app's source (spec 174; plan F5, F10): nothing
// of the server in it, no key and no address of a real server, no step of its
// database that throws her work away, and it is left out of the server's images.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { MIGRATIONS } from "../../apps/mobile/src/core/sql.ts";

const ROOT = resolve(__dirname, "../..");
const APP = join(ROOT, "apps/mobile");
const SHARED = join(ROOT, "packages/shared/src");
/** Installed or made by a build. */
const NOT_SOURCE = new Set(["node_modules", ".expo", "android", "ios", "dist"]);

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => (NOT_SOURCE.has(n) ? [] : statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)]));
const files = walk(APP);
const code = files.filter((f) => /\.(tsx?|jsx?|cjs|mjs)$/.test(f));
const read = (f: string) => readFileSync(f, "utf8");
const name = (f: string) => relative(ROOT, f).replaceAll("\\", "/");

/** What a file imports when it runs: `import type` and `export type` are gone by then. */
const imports = (source: string) => [
  ...[...source.matchAll(/^\s*(?:import|export)\s+(?!type\s)(?:[^'";]*?\sfrom\s+)?["']([^"']+)["']/gm)].map((m) => m[1]!),
  ...[...source.matchAll(/\b(?:require|import)\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1]!),
];
const file = (base: string) => [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts")].find((f) => existsSync(f) && statSync(f).isFile());

const SERVER = /^(@gml\/db|server-only|next(\/|$)|pg$|drizzle-orm|@supabase\/|node:|fs$|path$|crypto$)/;

test("the app imports nothing of the server; from the shared package only the activity rules run in it", () => {
  assert.ok(code.length > 10, "found the app");
  const shared: string[] = [];
  for (const f of code.filter((f) => !/\.config\.(c|m)?js$/.test(f))) {
    for (const from of imports(read(f))) {
      assert.doesNotMatch(from, SERVER, `${name(f)} imports ${from}`);
      if (from.startsWith("@gml/")) {
        assert.match(from, /^@gml\/shared\/workbook(\/[a-z]+)?$/, `${name(f)} imports ${from}`);
        shared.push(file(join(SHARED, from.slice("@gml/shared/".length)))!);
      }
    }
  }
  const seen = new Set<string>();
  while (shared.length) {
    const f = shared.pop()!;
    if (seen.has(f)) continue;
    seen.add(f);
    // canonical.ts is one pure function, re-exported by the workbook's index; its imports are checked like the rest.
    assert.ok(name(f).startsWith("packages/shared/src/workbook/") || name(f) === "packages/shared/src/mel/canonical.ts", `the app reaches ${name(f)}`);
    assert.doesNotMatch(read(f), /process\.env/, name(f));
    for (const from of imports(read(f))) {
      if (from.startsWith(".")) shared.push(file(resolve(dirname(f), from))!);
      else assert.equal(from, "zod", `${name(f)} imports ${from}`);
    }
  }
});

test("the background task is there before any screen: Android wakes a closed app without drawing one", () => {
  const entry = join(APP, JSON.parse(read(join(APP, "package.json"))).main);
  assert.ok(existsSync(entry), "the app starts with a file of its own, not with the router");
  const [first, ...rest] = imports(read(entry));
  assert.match(read(file(resolve(APP, first!))!), /^TaskManager\.defineTask\(/m, "a task defined while a file loads");
  assert.deepEqual(rest, ["expo-router/entry"]);
});

test("every text box is the shared one: a plain one is set back to the old words between a letter and the moment the screens hear of it, and letters are lost", () => {
  assert.deepEqual(code.filter((f) => /<TextInput\b/.test(read(f))).map(name), ["apps/mobile/src/ui/kit.tsx"]);
  assert.equal([...read(join(APP, "src/ui/kit.tsx")).matchAll(/<TextInput\b[^\n]*/g)].map((m) => m[0]).filter((line) => !line.includes("value={typed?.told === told ? typed.text : value}")).length, 0);
});

test("no key and no address of a real server", () => {
  for (const f of files.filter((f) => /\.(tsx?|jsx?|cjs|mjs|json)$/.test(f))) {
    const source = read(f);
    assert.doesNotMatch(source, /service_role|SUPABASE|SERVICE_KEY|eyJ[\w-]{20,}|BEGIN [A-Z ]*PRIVATE KEY/, name(f));
    for (const [url] of source.matchAll(/https?:\/\/[^\s"'`)]+/g)) assert.match(url, /^http:\/\/(localhost|127\.0\.0\.1|10\.0\.2\.2|app\.invalid)([:/]|$)/, `${name(f)}: ${url}`);
    for (const [, variable] of source.matchAll(/process\.env\.(\w+)/g)) assert.match(variable!, /^EXPO_PUBLIC_|^NODE_ENV$/, name(f));
  }
});

test("no step of the phone's database drops or empties what holds her work", () => {
  const work = /\b(DROP\s+TABLE(\s+IF\s+EXISTS)?|DELETE\s+FROM|TRUNCATE(\s+TABLE)?|ALTER\s+TABLE(?=\s+\w+\s+(DROP|RENAME)))\s+["`']?(records|outbox|meta)\b/i;
  assert.match("DROP TABLE outbox", work);
  assert.match("ALTER TABLE records RENAME TO old", work);
  for (const [i, step] of MIGRATIONS.entries()) assert.doesNotMatch(step, work, `step ${i + 1}`);
});

test("the phone's backups and the move to a new phone leave the app out, its database is encrypted, and the server's images leave the app out", () => {
  const config = JSON.parse(read(join(APP, "app.json"))).expo as { android: { allowBackup?: boolean }; ios: { infoPlist: unknown }; plugins: (string | [string, Record<string, unknown>])[] };
  assert.equal(config.android.allowBackup, false);
  assert.ok(config.plugins.includes("./plugins/nothing-to-copy.js"));
  assert.match(read(join(APP, "src/native/app.ts")), /^leaveOutOfBackup\(\);$/m);
  assert.deepEqual(config.ios.infoPlist, { NSAppTransportSecurity: { NSAllowsArbitraryLoads: false, NSAllowsLocalNetworking: true } }, "nothing without HTTPS outside the local network");
  const sqlite = config.plugins.find((p) => Array.isArray(p) && p[0] === "expo-sqlite") as [string, { useSQLCipher?: boolean }] | undefined;
  assert.equal(sqlite?.[1].useSQLCipher, true);
  assert.match(read(join(ROOT, ".dockerignore")), /^apps\/mobile$/m);
});
