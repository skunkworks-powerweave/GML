// Governance test for spec 047 — Repo schools (index + detail).
// Pins layout/DB-query/role-gate contracts so future refactors can't silently break the
// repository surface area.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { message, readsKey } from "./_i18n.mjs";

const root = resolve(fileURLToPath(import.meta.url), "..", "..", "..");
const read = (p) => readFileSync(resolve(root, p), "utf8");

/**
 * The page's copy is in the repo namespace: `src` reads repo.<key>, and the
 * English bundle holds the prototype's words there.
 */
function readsCopy(src, key, english, what) {
  assert.ok(readsKey(src, key), `${what} missing (repo.${key})`);
  assert.equal(message(`repo.${key}`), english, `repo.${key}`);
}

const INDEX_PATH = "apps/web/src/app/(authenticated)/repo/schools/page.tsx";
const DETAIL_PATH = "apps/web/src/app/(authenticated)/repo/school/[id]/page.tsx";

test("both route files exist", () => {
  assert.ok(existsSync(resolve(root, INDEX_PATH)), `${INDEX_PATH} must exist`);
  assert.ok(existsSync(resolve(root, DETAIL_PATH)), `${DETAIL_PATH} must exist`);
});

test("both routes are server-rendered with force-dynamic", () => {
  for (const p of [INDEX_PATH, DETAIL_PATH]) {
    const src = read(p);
    assert.match(src, /export const dynamic\s*=\s*"force-dynamic"/, `${p} must be force-dynamic`);
  }
});

test("both routes gate on read-roles via auth() + redirect('/forbidden')", () => {
  for (const p of [INDEX_PATH, DETAIL_PATH]) {
    const src = read(p);
    assert.match(src, /from\s+"@\/auth"/, `${p} must import auth`);
    assert.match(src, /await\s+auth\(\)/, `${p} must call auth()`);
    assert.match(src, /redirect\(\s*["']\/forbidden["']\s*\)/, `${p} must redirect on forbidden`);
    // Role allowlist must include the five expected roles.
    for (const role of ["super_admin", "programme_admin", "mentor", "observer", "teacher"]) {
      assert.match(src, new RegExp(`"${role}"`), `${p} must list role ${role}`);
    }
  }
});

test("schools index queries schools + zones + districts and aggregates counts", () => {
  const src = read(INDEX_PATH);
  assert.match(src, /from\s+"@gml\/db"/);
  assert.match(src, /from\s+"@gml\/db\/schema"/);
  // Imports must include the tables we join.
  for (const tbl of ["schools", "zones", "districts", "teachers", "classes", "sessions"]) {
    assert.match(src, new RegExp(`\\b${tbl}\\b`), `index must reference ${tbl}`);
  }
  // Aggregates must be correlated subqueries. This pinned the names of three
  // derived tables (teacher_counts, class_counts, session_counts), which were
  // not correlated: each GROUPed its whole table on every load (W3-15). What
  // is pinned now is the correlation to the listed school;
  // tests/behaviour/repo-index-counts.test.ts checks the plan.
  for (const tbl of ["teachers", "classes", "classroomSessions"]) {
    assert.match(
      src,
      new RegExp(`\\(select count\\(\\*\\)::int from \\$\\{${tbl}\\} where \\$\\{${tbl}\\.schoolId\\} = \\$\\{schools\\.id\\}`),
      `the ${tbl} count must be correlated to the listed school`,
    );
  }
  // District filter must come from searchParams.
  assert.match(src, /searchParams/);
  assert.match(src, /district/);
});

test("schools index renders district filter pills (all / leh / kgl) with count badges", () => {
  const src = read(INDEX_PATH);
  for (const v of ['v:\\s*"all"', 'v:\\s*"leh"', 'v:\\s*"kgl"']) {
    assert.match(src, new RegExp(v), `filter tab ${v} missing`);
  }
  // Each tab is a <Link> rather than a client onClick handler (server-side filtering).
  assert.match(src, /\?district=/, "district filter must use ?district= searchParam href");
  assert.match(src, /<Link[\s\S]*?href=/, "filter tabs must render <Link> elements");
});

test("schools index table has the expected columns from prototype", () => {
  const src = read(INDEX_PATH);
  for (const [key, col] of [
    ["common.code", "Code"],
    ["common.name", "Name"],
    ["common.zone", "Zone"],
    ["common.district", "District"],
    ["common.teachers", "Teachers"],
    ["common.classes", "Classes"],
    ["common.sessions", "Classroom sessions"],
  ]) {
    assert.match(src, new RegExp(`<th>\\{t\\("${key.replace(".", "\\.")}"\\)\\}</th>`), `column ${col} missing from index header`);
    readsCopy(src, key, col, `column ${col}`);
  }
  // Detail link uses /repo/school/[id]
  assert.match(src, /\/repo\/school\/\$\{s\.id\}/);
});

test("school detail queries the per-school joins (school, classes, teachers, sessions)", () => {
  const src = read(DETAIL_PATH);
  assert.match(src, /from\s+"@gml\/db"/);
  assert.match(src, /from\s+"@gml\/db\/schema"/);
  for (const tbl of ["schools", "zones", "districts", "teachers", "classes", "sessions", "subjects"]) {
    assert.match(src, new RegExp(`\\b${tbl}\\b`), `detail must reference ${tbl}`);
  }
  // Detail uses notFound() when the row is missing.
  assert.match(src, /notFound\(\)/);
  // params is awaited (Next 15+ async param contract).
  assert.match(src, /await\s+params/);
});

test("school detail uses 1.6fr / 1fr two-column body grid (matches JSX prototype)", () => {
  const src = read(DETAIL_PATH);
  // From 768 px only (F11). This pinned the inline `gridTemplateColumns:
  // "1.6fr 1fr"`, which also held on a phone, where the page scrolled
  // sideways; the columns now collapse to one below the md breakpoint.
  // tests/behaviour/ui-phone-layout.test.ts renders the page at both widths.
  assert.match(src, /grid-cols-1\b[^"]*md:grid-cols-\[minmax\(0,1\.6fr\)_minmax\(0,1fr\)\]/);
});

test("school detail renders Classes table with Grade/Stage/Students/Sections/Class teacher", () => {
  const src = read(DETAIL_PATH);
  for (const [key, col] of [
    ["common.grade", "Grade"],
    ["common.stage", "Stage"],
    ["common.students", "Students"],
    ["common.sections", "Sections"],
    ["common.classTeacher", "Class teacher"],
  ]) {
    readsCopy(src, key, col, `Classes column ${col}`);
  }
});

test("school detail renders Sessions table with Date/Time/Grade/Subject/Topic/Teacher/Status", () => {
  const src = read(DETAIL_PATH);
  for (const [key, col] of [
    ["common.date", "Date"],
    ["common.time", "Time"],
    ["common.grade", "Grade"],
    ["common.subject", "Subject"],
    ["common.topic", "Topic"],
    ["common.teacher", "Teacher"],
    ["common.status", "Status"],
  ]) {
    readsCopy(src, key, col, `Sessions column ${col}`);
  }
});

test("school detail Details KV card has the expected rows from prototype", () => {
  const src = read(DETAIL_PATH);
  for (const [key, label] of [
    ["common.code", "Code"],
    ["common.zone", "Zone"],
    ["common.district", "District"],
    ["common.teachers", "Teachers"],
    ["common.classes", "Classes"],
    ["common.sessionsLogged", "Classroom sessions logged"],
    ["school.principal", "Principal"],
    ["school.onboarded", "Onboarded"],
  ]) {
    assert.ok(src.includes(`<KVRow label={t("${key}")}>`), `KV label "${label}" missing`);
    readsCopy(src, key, label, `KV label "${label}"`);
  }
});

test("school detail Teachers sidebar renders Hindi name conditionally (SM-7)", () => {
  const src = read(DETAIL_PATH);
  // SM-7: Hindi name is always conditional and uses var(--deva). (The row is
  // `tc`: `t` is the page's translator.)
  assert.match(src, /\btc\.hindiName\s*\?/);
  assert.match(src, /var\(--deva\)/);
});

test("school detail cross-links to that school's learners", () => {
  const src = read(DETAIL_PATH);
  // The old assertion pinned /repo/school/${school.id}/learners, a route that
  // has never existed -- the only learners sub-route in the tree is under
  // /repo/class/[id]. The test passed because it checked the link's TEXT, not
  // that anything answered it, so it certified a 404 for as long as it existed.
  // /repo/students already accepts ?school=, which is precisely this view.
  assert.match(src, /\/repo\/students\?school=\$\{school\.id\}/);
  assert.doesNotMatch(
    src,
    /\/repo\/school\/\$\{school\.id\}\/learners/,
    "the non-existent learners sub-route must not come back",
  );
});

test("schools index uses district-aware chip colours (indigo for Leh, saffron for Kargil)", () => {
  const src = read(INDEX_PATH);
  assert.match(src, /var\(--indigo-soft\)/);
  assert.match(src, /var\(--saffron-soft\)/);
});

test("schools index renders the Repository label + serif h1 'Schools' + subtitle", () => {
  const src = read(INDEX_PATH);
  readsCopy(src, "common.repository", "Repository", "the Repository label");
  assert.match(src, /fontFamily:\s*"var\(--serif\)"/);
  readsCopy(src, "schools.title", "Schools", "the h1");
  readsCopy(src, "schools.intro", message("repo.schools.intro"), "the subtitle");
  assert.match(message("repo.schools.intro"), /across Leh and Kargil districts/);
  // Schools carry a management type (government / private): the subtitle must not call them all government.
  for (const locale of ["en", "hi", "bo"]) {
    assert.doesNotMatch(message("repo.schools.intro", locale), /government|सरकारी|གཞུང་/, `${locale}: the schools subtitle says every school is government`);
  }
});
