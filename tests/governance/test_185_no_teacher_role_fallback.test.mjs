// Governance for spec 172 (task F1-02, requirement IA-04): a missing role is
// never read as "teacher".
//
// `session.user.role ?? "teacher"` was the old way to keep a type checker
// quiet. With the inert `member` role it would show a member (or a page
// reached with no session) the teacher's view of things: the fallback is the
// least-privileged role, "member", or nothing. This pins that by source text.
// The one exception is not a role read: the public request form's default
// choice of which account to ask for.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { resolve, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(import.meta.url), "..", "..", "..");
const SRC = resolve(root, "apps/web/src");
const ALLOWED = new Set(["app/request-account/request-form.tsx"]);
const FALLBACK = /(\?\?|\|\|)\s*["']teacher["']/;

function* files(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = resolve(dir, e.name);
    if (e.isDirectory()) yield* files(p);
    else if (/\.tsx?$/.test(e.name)) yield p;
  }
}

test("no source file falls back to the teacher role", () => {
  const found = [];
  for (const file of files(SRC)) {
    const rel = relative(SRC, file).split(sep).join("/");
    if (ALLOWED.has(rel)) continue;
    readFileSync(file, "utf8")
      .split("\n")
      .forEach((line, i) => {
        if (FALLBACK.test(line)) found.push(`${rel}:${i + 1}: ${line.trim()}`);
      });
  }
  assert.deepEqual(found, [], `fall back to "member" (or nothing), never "teacher":\n${found.join("\n")}`);
});

test("the exception is still the request form's default, and the check would catch a fallback", () => {
  assert.match(readFileSync(resolve(SRC, "app/request-account/request-form.tsx"), "utf8"), /defaultValue=\{values\.role \?\? "teacher"\}/);
  assert.ok(FALLBACK.test(`const role = session?.user?.role ?? "teacher";`));
  assert.ok(!FALLBACK.test(`const role = session?.user?.role ?? "member";`));
});
