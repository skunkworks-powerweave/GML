// Deleting original consent forms stays behind the legal gate (spec 172, AP-G).
//
// AP-G's retention target (the original goes 90 days after participation ends)
// may delete nothing until GML's retention policy and a legal and privacy
// review approve it. Then IT, not an administrator, sets
// CONSENT_ORIGINAL_DELETION=enabled. So: one function reads the variable and
// accepts only "enabled"; it ships unset in .env.example and empty in
// docker-compose.yml; the one deleting function checks the super admin and the
// gate before it opens a transaction; only the retention page's action calls
// it; nothing else writes original_deleted_at; no admin grid entity (so no
// grid edit or CSV import) reaches consent forms; and no worker job or script
// goes near consent forms, so nothing runs on a schedule. Pinned by source
// text; executed in tests/behaviour/consent-retention.test.ts.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(import.meta.url), "..", "..", "..");
const read = (rel) => readFileSync(resolve(root, rel), "utf8");
const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
/** `#`-comment-stripped text (compose, shell, .env). */
const hashless = (src) => src.replace(/(^|\s)#.*$/gm, "$1");
const rel = (p) => relative(root, p).replace(/\\/g, "/");

const LIB = "apps/web/src/lib/consent-retention.ts";
const ACTION = "apps/web/src/app/(authenticated)/admin/programmes/consent/retention/actions.ts";

function* sources(dir, ext = /\.(ts|tsx|mts|js|mjs|sh)$/) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "dist" || name === ".next") continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* sources(p, ext);
    else if (ext.test(name)) yield p;
  }
}

/** The body of `export async function name`, up to the next top-level export. */
function body(src, name) {
  const start = src.indexOf(`export async function ${name}`);
  assert.ok(start >= 0, `${name} is defined`);
  const next = src.indexOf("\nexport ", start + 1);
  return src.slice(start, next < 0 ? undefined : next);
}

test("the gate is exactly CONSENT_ORIGINAL_DELETION === \"enabled\", read in one place", () => {
  assert.match(
    strip(read(LIB)),
    /export function originalDeletionEnabled\(\): boolean \{\s*return process\.env\.CONSENT_ORIGINAL_DELETION === "enabled";\s*\}/,
  );
  const readers = ["apps", "packages"]
    .flatMap((d) => [...sources(resolve(root, d))])
    .filter((p) => /CONSENT_ORIGINAL_DELETION/.test(strip(readFileSync(p, "utf8"))))
    .map(rel);
  assert.deepEqual(readers, [LIB], "no other code reads the gate, and no admin setting stands in for it");
});

test("deleteDueOriginals refuses anyone but a super admin, and a closed gate, before it touches anything", () => {
  const fn = body(strip(read(LIB)), "deleteDueOriginals");
  const role = fn.indexOf('if (actor.role !== "super_admin") return { ok: false, error: "forbidden" }');
  const gate = fn.indexOf('if (!originalDeletionEnabled()) return { ok: false, error: "gate_closed" }');
  assert.ok(role >= 0, "the role is checked in the lib, not only on the page");
  assert.ok(gate >= 0, "the gate is checked in the lib");
  for (const write of ["db.transaction(", "storage.remove("]) {
    const at = fn.indexOf(write);
    assert.ok(at > role && at > gate, `${write} comes after both checks`);
  }
  assert.match(fn, /\.slice\(0, DELETION_BATCH_MAX\)/, "at most one batch per call");
  assert.match(read(LIB), /export const DELETION_BATCH_MAX = 100;/);
});

test("only the retention page's action deletes originals, and only for a super admin", () => {
  const callers = [...sources(resolve(root, "apps/web/src"))]
    .map(rel)
    .filter((p) => p !== LIB && /\bdeleteDueOriginals\(/.test(strip(read(p))))
    .sort();
  assert.deepEqual(callers, [ACTION]);
  const action = strip(read(ACTION));
  assert.match(action, /^"use server";/);
  const fn = body(action, "deleteOriginalsAction");
  assert.ok(fn.indexOf('requireRole(["super_admin"])') >= 0, "the action is a super admin's");
  assert.ok(fn.indexOf('requireRole(["super_admin"])') < fn.indexOf("formData.get"), "before it reads the post");
  assert.ok(fn.indexOf('formData.get("confirm") !== "yes"') < fn.indexOf("deleteDueOriginals("), "after a confirmation");
});

test("nothing but deleteDueOriginals marks an original deleted", () => {
  const WRITES = /\.set\(\{[^}]*\boriginalDeleted(At|ByUserId)\b|\bUPDATE\s+"?consent_documents"?[^;]*\boriginal_deleted_(at|by_user_id)\b/i;
  const writers = ["apps", "packages"]
    .flatMap((d) => [...sources(resolve(root, d), /\.(ts|tsx|mts|js|mjs|sql)$/)])
    .filter((p) => WRITES.test(strip(readFileSync(p, "utf8"))))
    .map(rel);
  assert.deepEqual(writers, [LIB]);
});

test("consent forms have no admin grid entity, so no grid edit or CSV import reaches them (area 3 §1.3)", () => {
  const admin = [...sources(resolve(root, "apps/web/src/admin"))].map(rel);
  const naming = admin.filter((p) => /\b(consent_documents|consentDocuments)\b/.test(strip(read(p))));
  assert.deepEqual(naming, [], "nothing there names the table (db-errors.ts names its constraints only)");
  const onFiles = admin.filter((p) => /\btable:\s*files\b/.test(strip(read(p))));
  assert.deepEqual(onFiles, [], "and no entity edits the files a form is stored in");
});

test("no worker job or script goes near consent forms: nothing runs on a schedule", () => {
  const NEAR = /\b(consent_documents|consentDocuments|deleteDueOriginals|consent-retention|CONSENT_ORIGINAL_DELETION)\b/;
  const dirs = ["apps/worker/src", "packages/db/src/scripts", "scripts"].filter((d) => existsSync(resolve(root, d)));
  const found = dirs.flatMap((d) => [...sources(resolve(root, d))]).filter((p) => NEAR.test(readFileSync(p, "utf8"))).map(rel);
  assert.deepEqual(found, []);
});

test("it ships switched off: commented out in .env.example, empty in docker-compose.yml, for the app alone", () => {
  const example = read(".env.example");
  assert.match(example, /^# CONSENT_ORIGINAL_DELETION=enabled$/m, ".env.example documents the variable, commented out");
  assert.doesNotMatch(hashless(example), /CONSENT_ORIGINAL_DELETION/, "and sets it nowhere");

  const yaml = hashless(read("docker-compose.yml"));
  const lines = yaml.split("\n").filter((l) => l.includes("CONSENT_ORIGINAL_DELETION"));
  assert.deepEqual(lines.map((l) => l.trim()), ["CONSENT_ORIGINAL_DELETION: ${CONSENT_ORIGINAL_DELETION:-}"], "passed through, with an empty default");
  const at = yaml.indexOf("CONSENT_ORIGINAL_DELETION:");
  const services = [...yaml.matchAll(/^ {2}([a-z]+):$/gm)].filter((m) => m.index < at);
  assert.equal(services.at(-1)?.[1], "app", "only the app container gets it");
});
