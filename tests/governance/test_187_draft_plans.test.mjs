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
  "api/quickfind/route.ts",
];
/**
 * Readers for other people that apply the draft rule by the plan's owner
 * themselves, since the viewer may be a teacher (security review gate 9,
 * rowscope#1): the session page names a lesson to the session's teacher, who
 * may not be the plan's author. Each pins its own rule.
 */
const OWNER_RULE = {
  "(authenticated)/teaching/sessions/[id]/page.tsx":
    /const lessonPrivate = s\.outlineState === "draft" && s\.outlineOwner !== null && s\.outlineOwner !== teacher\?\.id;/,
};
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
  const listed = new Set([...GUARDED, ...Object.keys(OWNER_RULE), ...OWNER_ONLY]);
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
  for (const [rel, rule] of Object.entries(OWNER_RULE)) {
    assert.match(read(`apps/web/src/app/${rel}`), rule, `${rel} names a lesson of a teacher's unsent plan to someone else`);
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

// Security review, gate 9 (SX-SCOPE): the paths around the draft that the grid's
// scope did not cover. Executed in tests/behaviour/admin-draft-plans-grid.test.ts
// and teaching-draft-privacy.test.ts.
test("a teacher's delete, a session's new teacher and an outline's owner keep her draft hers", () => {
  // rowscope#0: her drafts and their lessons go with her; ON DELETE SET NULL would make them the programme's.
  const post = read("packages/db/src/migrations/_post/028_teacher_draft_plans.sql");
  assert.match(post, /CREATE TRIGGER teachers_drop_draft_plans\s+BEFORE DELETE ON public\.teachers\s+FOR EACH ROW/);
  assert.match(post, /owner_teacher_id = OLD\.id AND o\.approval_status = 'draft'\s+FOR UPDATE/);
  assert.match(post, /DELETE FROM public\.outline_lessons l WHERE l\.outline_id = ANY \(drafts\);\s+DELETE FROM public\.course_outlines o WHERE o\.id = ANY \(drafts\);/);
  // Its self-check refuses a migrate that left the trigger off, wide, or open to PUBLIC.
  for (const raised of [
    "teachers_drop_draft_plans does not run before each teacher''s delete",
    "teachers_drop_draft_plans does not keep to her drafts",
    "PUBLIC may run teachers_drop_draft_plans",
  ]) {
    assert.ok(post.includes(`RAISE EXCEPTION '[_post/028] ${raised}';`), raised);
  }
  // The delete's confirmation says her unsent plans are deleted, among what the delete deletes.
  assert.match(read("apps/web/src/admin/delete-effects.ts"), /\n  teachers: \["deleteEffects\.triggers\.unsentPlans"\],/);
  // rowscope#1: a session's lesson is judged again when its teacher changes.
  assert.match(read("apps/web/src/admin/references.ts"), /\n  sessions: \{ outlineLessonId: \["teacherId"\] \},/);
  // rowscope#2: the grid writes programme outlines only, whatever a hidden draft holds.
  const outlines = read("apps/web/src/admin/entities/course-outlines.ts");
  assert.match(outlines, /if \(before && named\(before\.ownerTeacherId\)\) \{\s+return FORM_FIELDS\.some\(\(k\) => comparable\(k, row\[k\]\) !== comparable\(k, before\[k\]\)\) \? refused : null;\s+\}\s+return named\(row\.ownerTeacherId\) \? refused : null;/);
  assert.match(outlines, /\n  formFields: FORM_FIELDS,/, "her sent plan is compared over every field the grid writes");
  assert.match(outlines, /\n  validate: programmeOutlinesOnly,/);
});
