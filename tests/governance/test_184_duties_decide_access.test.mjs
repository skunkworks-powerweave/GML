// Only a duty decides training access (spec 172, D.2 / ADR-26).
//
// A volunteer has exactly the capabilities of the duty she holds, and a
// professional designation (an ASCEND principal, a ZEO) is a description, not a
// permission. So the access module never reads either.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(import.meta.url), "..", "..", "..");
const code = (rel) =>
  readFileSync(resolve(root, rel), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "");

test("lib/training/access.ts never reads engagement or designation", () => {
  const src = code("apps/web/src/lib/training/access.ts");
  assert.doesNotMatch(src, /engagement|designation/i);
});

test("lib/programmes/review.ts never reads engagement or designation (AP-E: only the role decides who reviews)", () => {
  const src = code("apps/web/src/lib/programmes/review.ts");
  assert.doesNotMatch(src, /engagement|designation/i);
});

test("requireCapability answers notFound and is not widened to admins", () => {
  const src = code("apps/web/src/lib/guards.tsx");
  const body = src.slice(src.indexOf("export async function requireCapability"));
  assert.match(body, /notFound\(\)/);
  assert.doesNotMatch(body.slice(0, body.indexOf("\n}")), /ADMIN_ROLES|super_admin|programme_admin/);
});
