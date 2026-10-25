// Attendance is recorded and corrected by GML administrators only (spec 172, AP-D).
//
// A trainer or an assistant reads her own session's sheet; nobody but a
// programme_admin or a super_admin writes a mark, through any page, server
// action, grid or CSV. So no duty carries a write capability for attendance,
// the save action is admin-only before it reads anything, only the two marking
// modules write rtt_attendance, only that action calls them, and its data table
// names admins alone.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(import.meta.url), "..", "..", "..");
const SRC = resolve(root, "apps/web/src");
const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
const code = (rel) => strip(readFileSync(resolve(root, rel), "utf8"));

function* sources(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* sources(p);
    else if (/\.(ts|tsx)$/.test(name)) yield p;
  }
}

// \b: the audit action rtt.attendance.marked and the words "attendance marks" are not the capability.
test("no source names the attendance.mark capability", () => {
  const found = [...sources(SRC)].filter((p) => /attendance\.mark\b/.test(readFileSync(p, "utf8"))).map((p) => relative(root, p));
  assert.deepEqual(found, []);
});

test("only lib/rtt/attendance.ts and lib/training/attendance.ts insert into or update rtt_attendance", () => {
  const writers = [...sources(SRC)]
    .filter((p) => /\.(insert|update)\(\s*rttAttendance\s*\)|(INSERT\s+INTO|UPDATE)\s+rtt_attendance\b/i.test(strip(readFileSync(p, "utf8"))))
    .map((p) => relative(SRC, p).replace(/\\/g, "/"))
    .sort();
  assert.deepEqual(writers, ["lib/rtt/attendance.ts", "lib/training/attendance.ts"]);
});

test("only the admin save action calls the marking functions", () => {
  const callers = [...sources(SRC)]
    .map((p) => relative(SRC, p).replace(/\\/g, "/"))
    .filter((rel) => rel !== "lib/rtt/attendance.ts" && rel !== "lib/training/attendance.ts")
    .filter((rel) => /\b(markAttendance|markCohortAttendance)\(/.test(strip(readFileSync(resolve(SRC, rel), "utf8"))))
    .sort();
  assert.deepEqual(callers, ["app/(authenticated)/attendance/[rttSessionId]/actions.ts"]);
});

test("the save action is admin-only before it reads the post, and audits in its transaction", () => {
  const src = code("apps/web/src/app/(authenticated)/attendance/[rttSessionId]/actions.ts");
  const body = src.slice(src.indexOf("export async function saveAttendanceAction"));
  assert.match(body, /requireRole\(\[\.\.\.ADMIN_ROLES\]\)/);
  assert.ok(body.indexOf("requireRole(") < body.indexOf("formData.get("), "the role is checked before the post is read");
  assert.doesNotMatch(src, /requireCapability|requireAttendanceViewer/);
  assert.match(body, /db\.transaction\(/);
  assert.match(body, /recordAuditTx\(tx,/);
  assert.doesNotMatch(src, /\brecordAudit\(/, "no after-commit audit");
});

test("no duty carries a write capability for attendance", () => {
  const src = code("apps/web/src/lib/training/access.ts");
  const type = src.match(/export type Capability = ([^;]+);/)?.[1] ?? "";
  assert.deepEqual([...type.matchAll(/"([a-z.]+)"/g)].map((m) => m[1]).filter((c) => c.startsWith("attendance.")), ["attendance.view"]);
});

test("the rtt-attendance data table names admins alone, and audits in the transaction", () => {
  const src = code("apps/web/src/admin/entities/rtt-attendance.ts");
  for (const key of ["readRoles", "mutateRoles"]) {
    const roles = src.match(new RegExp(`${key}: \\[([^\\]]*)\\]`))?.[1];
    assert.ok(roles !== undefined, `${key} is listed`);
    assert.deepEqual([...roles.matchAll(/"([a-z_]+)"/g)].map((m) => m[1]).sort(), ["programme_admin", "super_admin"], key);
  }
  assert.match(src, /auditInTransaction: true/);
});
