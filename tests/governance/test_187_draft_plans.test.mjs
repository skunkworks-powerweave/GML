// Governance for spec 172 (AP-M; area 1 M): a teacher's unsent lesson plan is
// read by nobody but her, administrators included.
//
// Every app file that reads course_outlines or outline_lessons is listed here.
// Each either applies the draft rule through lib/teaching/visibility.ts
// (outlinesWhere, mayOpenOutline) or packages/db's sharedOutline, or reads
// only the signed-in teacher's own plans. A new reader fails this test until it
// is added with its guard. Pinned by source text; executed in
// tests/behaviour/teaching-draft-privacy.test.ts.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { resolve, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(import.meta.url), "..", "..", "..");
const APP = resolve(root, "apps/web/src/app");
const read = (p) => readFileSync(resolve(root, p), "utf8");

const READS = /\b(courseOutlines|outlineLessons|course_outlines|outline_lessons)\b/;
const GUARD = /\b(outlinesWhere|mayOpenOutline)\(|\bsharedOutline\b/;

/** Readers for other people: each applies the draft rule. */
const GUARDED = [
  "(authenticated)/repo/page.tsx",
  "(authenticated)/repo/outlines/page.tsx",
  "(authenticated)/repo/outline/[id]/page.tsx",
  "(authenticated)/repo/session/[id]/page.tsx",
  "(authenticated)/repo/subject/[id]/page.tsx",
  "(authenticated)/repo/subjects/page.tsx",
  "(authenticated)/teaching/plans/[id]/page.tsx",
  "(authenticated)/teaching/sessions/[id]/page.tsx",
  "api/quickfind/route.ts",
];
/** The teacher's own plans (owner_teacher_id = her) and the approved programme outlines. */
const OWNER_ONLY = ["(authenticated)/teaching/plans/actions.ts", "(authenticated)/teaching/plans/page.tsx"];

function* files(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = resolve(dir, e.name);
    if (e.isDirectory()) yield* files(p);
    else if (/\.tsx?$/.test(e.name)) yield p;
  }
}

test("every app file that reads lesson plans is on the allow-list", () => {
  const listed = new Set([...GUARDED, ...OWNER_ONLY]);
  const readers = [...files(APP)].filter((f) => READS.test(readFileSync(f, "utf8"))).map((f) => relative(APP, f).split(sep).join("/"));
  const unlisted = readers.filter((r) => !listed.has(r));
  assert.deepEqual(unlisted, [], `new reader(s) of course_outlines / outline_lessons: apply the draft rule, then list them here:\n${unlisted.join("\n")}`);
  const stale = [...listed].filter((r) => !readers.includes(r));
  assert.deepEqual(stale, [], `listed but no longer reading outlines: ${stale.join(", ")}`);
});

test("each listed reader for other people applies the draft rule", () => {
  for (const rel of GUARDED) {
    // An import alone is not a guard: the name must be used below it.
    const body = read(`apps/web/src/app/${rel}`).replace(/^import[^;]*;$/gm, "");
    assert.match(body, GUARD, `${rel} reads outlines without outlinesWhere, mayOpenOutline or sharedOutline`);
  }
});

test("the shared rule hides a teacher's unsent draft from staff", () => {
  assert.match(
    read("packages/db/src/schema/outlines.ts"),
    /export const sharedOutline = or\(isNull\(courseOutlines\.ownerTeacherId\), ne\(courseOutlines\.approvalStatus, "draft"\)\)!;/,
  );
  const vis = read("apps/web/src/lib/teaching/visibility.ts");
  assert.match(vis, /export function outlinesWhere.*\{\n\s*if \(!scope\.own\) return sharedOutline;/, "staff list shared outlines only");
  assert.match(
    vis,
    /export function mayOpenOutline.*\{\n\s*if \(!scope\.own\) return outline\.ownerTeacherId == null \|\| outline\.approvalStatus !== "draft";/,
    "staff open shared outlines only",
  );
});

// The admin grid (RG2): both lesson-plan entities declare a rowScope, which
// every grid and CSV read of their rows applies, and the labels of both tables
// keep the same rows secret. Executed in tests/behaviour/admin-draft-plans-grid.test.ts.
test("the data grid shows staff the shared outlines and lessons only", () => {
  assert.match(read("apps/web/src/admin/entities/course-outlines.ts"), /\n\s*rowScope: sharedOutline,/, "course-outlines declares its rowScope");
  const lessons = read("apps/web/src/admin/entities/outline-lessons.ts");
  assert.match(lessons, /export const sharedLessons = sql`[^`]*\$\{sharedOutline\}[^`]*`;/, "a lesson is shared when its outline is");
  assert.match(lessons, /\n\s*rowScope: sharedLessons,/, "outline-lessons declares its rowScope");
  const refs = read("apps/web/src/admin/references.ts");
  assert.match(refs, /\n  course_outlines: \{(?:(?!\n  \},)[\s\S])*\n    secret: s\.sharedOutline,/, "outlines are named only when shared");
  assert.match(refs, /\n  outline_lessons: \{(?:(?!\n  \},)[\s\S])*\n    secret: sharedLessons,/, "lessons are named only when shared");
  const grid = "apps/web/src/app/(authenticated)/admin/data/[entity]";
  for (const [file, uses] of [[`${grid}/page.tsx`, 2], [`${grid}/actions.ts`, 3], [`${grid}/csv.ts`, 4]]) {
    const n = (read(file).match(/\binScope\(\s*entity\b/g) ?? []).length;
    assert.ok(n >= uses, `${file} reads its entity's rows ${uses} times within its scope, found ${n}`);
  }
});
