// Governance test for spec 127 — Dashboard stats: real counts everywhere
// (Workflow Run 11 frontend-parity closure).
//
// Verifies that the JSX prototype's role-aware dashboards now ship with real
// user-scoped DB counts instead of hardcoded JSX literals. Eight focus areas:
//
//   1. The page is still a server component, force-dynamic, audit-traced.
//   2. Five distinct React.cache-wrapped chrome helpers exist
//      (getProgrammeChrome / getTeacherChrome / getObserverChrome /
//      getMentorChrome / getFieldMapSchools) and each runs its counts via
//      Promise.all for single-round-trip latency.
//   3. The teacher variant scopes counts to session.user.id with the four
//      labels the JSX prototype ships (My uploads / Cycles pending pre-form /
//      Cycles awaiting video / Open quizzes).
//   4. The mentor variant counts pending video reviews with the SHARED
//      reviewable predicate (teach_back AND ready AND reviewed_at IS NULL,
//      no time window) -- INVERTED from the old 4-state + 48h pin.
//   5. The observer variant scopes to observer_id and surfaces the three
//      labels the brief lists.
//   6. The super_admin variant adds the three extended cards (total users /
//      audit events 24h / storage MB).
//   7. The FieldMap renders a real db.select over schools with a /repo/school
//      deep link per dot, gated to programme + super admins only.
//   8. All five spec-kit files exist and plan.md follows the CREATED/EDITED/
//      MIGRATED contract.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { message, readsKey } from "./_i18n.mjs";

const root = resolve(fileURLToPath(import.meta.url), "..", "..", "..");
const read = (p) => readFileSync(resolve(root, p), "utf8");

const PAGE_PATH = "apps/web/src/app/(authenticated)/dashboard/page.tsx";

/**
 * The card reads home.dashboard.stats.<key>, and its English is `label`. The
 * labels were literals in the page (and English in every locale); matching
 * them in the source now would only find the comments that mention them.
 */
function assertStat(src, key, label, what) {
  assert.ok(readsKey(src, `stats.${key}`), `${what}: the card reads home.dashboard.stats.${key}`);
  assert.equal(message(`home.dashboard.stats.${key}`), label, `${what}: '${label}'`);
}
const SPEC_DIR = "specs/127-dashboard-stats-real-counts";

test("spec 127 — all five spec-kit files are present", () => {
  for (const name of ["spec.md", "plan.md", "research.md", "quickstart.md", "tasks.md"]) {
    assert.ok(
      existsSync(resolve(root, SPEC_DIR, name)),
      `${SPEC_DIR}/${name} must exist for the dashboard real-counts spec`,
    );
  }
});

test("spec 127 — plan.md follows the CREATED/EDITED/MIGRATED contract", () => {
  const src = read(`${SPEC_DIR}/plan.md`);
  assert.match(src, /CREATED:/, "plan.md must declare a CREATED: line");
  assert.match(src, /EDITED:/, "plan.md must declare an EDITED: line");
  assert.match(src, /MIGRATED:/, "plan.md must declare a MIGRATED: line");
  assert.match(
    src,
    /test_127_dashboard_stats_real_counts\.test\.mjs/,
    "plan.md must call out the new governance test in CREATED",
  );
  assert.match(
    src,
    /dashboard\/page\.tsx/,
    "plan.md must call out dashboard/page.tsx in EDITED",
  );
  assert.match(
    src,
    /none/,
    "plan.md MIGRATED line must say 'none' — this run is data-wiring-only per the brief",
  );
});

test("spec 127 — dashboard page stays a server component and is dynamic", () => {
  assert.ok(existsSync(resolve(root, PAGE_PATH)), `${PAGE_PATH} must exist`);
  const src = read(PAGE_PATH);
  assert.ok(
    !/^\s*["']use client["']/m.test(src),
    "dashboard page must remain a pure server component — counts are server-side queries",
  );
  assert.match(
    src,
    /export const dynamic\s*=\s*"force-dynamic"/,
    "page must opt out of caching so fresh counts surface on every render",
  );
});

test("spec 127 — page imports React.cache and uses it on every chrome helper", () => {
  const src = read(PAGE_PATH);
  assert.match(
    src,
    /import\s+\{\s*cache\s*\}\s+from\s+"react"/,
    "page must import cache from react so chrome helpers coalesce per-request",
  );
  // Each helper must be cache-wrapped — count the cache(async ( occurrences.
  const cacheCalls = src.match(/=\s*cache\(async\s*\(/g) ?? [];
  assert.ok(
    cacheCalls.length >= 5,
    `expected at least 5 React.cache-wrapped helpers (programme + teacher + observer + mentor + field-map); found ${cacheCalls.length}`,
  );
});

test("spec 127 — five chrome helpers are declared with the expected names", () => {
  const src = read(PAGE_PATH);
  for (const name of [
    "getProgrammeChrome",
    "getTeacherChrome",
    "getObserverChrome",
    "getMentorChrome",
    "getFieldMapSchools",
  ]) {
    assert.match(
      src,
      new RegExp(`const\\s+${name}\\s*=\\s*cache\\(`),
      `page must declare const ${name} = cache(...) so the helper is request-cached`,
    );
  }
});

test("spec 127 — every chrome helper fires its counts via Promise.all", () => {
  const src = read(PAGE_PATH);
  const promiseAllOccurrences = src.match(/Promise\.all\(/g) ?? [];
  // 4 chrome helpers (programme/teacher/observer/mentor) + the mentor-todo +
  // admin-todo helpers each use Promise.all = 6 expected. Floor at 4 to be
  // safe against future refactors that consolidate the todo helpers.
  assert.ok(
    promiseAllOccurrences.length >= 4,
    `expected at least 4 Promise.all batches; found ${promiseAllOccurrences.length}`,
  );
});

test("spec 127 — teacher variant scopes counts to session.user.id with the four prototype labels", () => {
  const src = read(PAGE_PATH);
  // The four labels the brief lists for the teacher variant.
  assertStat(src, "myUploads", "My uploads this week", "teacher variant");
  assertStat(src, "pendingPre", "Cycles pending pre-form", "teacher variant");
  assertStat(src, "awaitingVideo", "Cycles awaiting video", "teacher variant");
  assertStat(src, "openQuizzes", "Open quizzes", "teacher variant");
  // The teacher chrome helper must scope on the session userId.
  assert.match(
    src,
    /getTeacherChrome\(session\.user\.id\)/,
    "teacher variant must pass session.user.id into getTeacherChrome — counts are user-scoped, not programme-wide",
  );
  // My-uploads filter on submittedByUserId so the count is mine, not the
  // programme's.
  assert.match(
    src,
    /eq\(videoSubmissions\.submittedByUserId,\s*userId\)/,
    "teacher variant must filter video_submissions by submittedByUserId = userId — not the programme-wide count",
  );
});

// The count moved into lib/rtt/assessments.ts (F33): the dashboard counted
// every active quiz, including ones no learner page offers, and linked the
// to-do to /rtt, which listed none. The page and /rtt now share one
// definition; tests/behaviour/rtt-assessments.test.ts runs it and checks the
// count against the list. What stays pinned here is the page using it and the
// definition's two halves: active quizzes, less this user's submissions.
test("spec 127 — teacher open-quizzes count is the shared per-user open-assessment count", () => {
  const src = read(PAGE_PATH);
  assert.match(
    src,
    /countOpenAssessments\(db,\s*\{\s*id:\s*userId/,
    "the teacher's open-quizzes count must be lib/rtt/assessments.ts countOpenAssessments for this user",
  );
  const lib = read("apps/web/src/lib/rtt/assessments.ts");
  assert.match(lib, /eq\(quizzes\.active,\s*true\)/, "open quizzes must be active");
  assert.match(
    lib,
    /NOT EXISTS[\s\S]*quizSubmissions\.quizId[\s\S]*quizSubmissions\.userId/,
    "open quizzes must exclude the ones this user has already submitted",
  );
});

// INVERTED. This test used to REQUIRE the defect: a status set of
// received/queued/transcoding/review_pending, an explicit "must NOT include
// 'ready'", and a created_at >= now()-48h window. `review_pending` is written
// by nothing and review is a timestamp (migration 0022), so that count held
// only clips a mentor cannot watch yet, dropped each clip the moment it became
// reviewable, and the window hid overdue reviews from the card whose hint is
// "target: < 48 h". The card read 0 while the sidebar badge showed the backlog.
//
// The predicate's BEHAVIOUR is proven in tests/behaviour/pending-review.test.ts
// (rendered with Drizzle's dialect, and executed against Postgres rows). This
// file can only pin that the dashboard actually USES it, in both places.
test("spec 127 — mentor pending-review card and to-do use the shared reviewable predicate", () => {
  const src = read(PAGE_PATH);
  assert.match(
    src,
    /import\s*\{[^}]*\bpendingTeachBackReviewWhere\b[^}]*\}\s*from\s*"@\/lib\/video\/pending-review"/,
    "the dashboard must import the one shared definition of 'owed a review'",
  );
  // The mentor code runs from getMentorChrome through getMentorTodos; the
  // teacher/programme cards legitimately window on created_at, so the
  // negative checks are scoped to the mentor section.
  const start = src.indexOf("const getMentorChrome");
  const end = src.indexOf("return todos;", start);
  assert.ok(start >= 0 && end > start, "could not locate the mentor chrome + to-do helpers");
  const mentor = src.slice(start, end);
  const uses = mentor.match(/pendingTeachBackReviewWhere\(\)/g) ?? [];
  assert.equal(uses.length, 2, "both the stat card and the to-do row must use the shared predicate");
  assert.doesNotMatch(
    mentor,
    /inArray\(videoSubmissions\.status/,
    "no hand-rolled video status set: the old one counted only unwatchable clips",
  );
  assert.doesNotMatch(
    mentor,
    /gte\(videoSubmissions\.createdAt/,
    "no created_at window on the review count: an overdue review must stay on the card",
  );
  assert.doesNotMatch(mentor, /review_pending"/, "review_pending is written by nothing");
});

test("spec 127 — mentor variant joins through teachers → mentor_pairings (mentor scoped)", () => {
  const src = read(PAGE_PATH);
  // The mentor must join videoSubmissions → teachers (via submittedByUserId =
  // teachers.userId) → mentorPairings (mentor_id = current mentor row) so the
  // queue is scoped to mentees this mentor actually works with.
  assert.match(
    src,
    /eq\(teachers\.userId,\s*videoSubmissions\.submittedByUserId\)/,
    "mentor queue must join teachers.userId = videoSubmissions.submittedByUserId so we resolve the teacher who uploaded",
  );
  assert.match(
    src,
    /eq\(mentorPairings\.mentorId,\s*mentorId\)/,
    "mentor queue must filter mentorPairings.mentorId = <this mentor's id>",
  );
  // Active-pairing filter — paused / ended / complete pairings don't count.
  assert.match(
    src,
    /eq\(mentorPairings\.status,\s*"active"\)/,
    "mentor queue must filter mentorPairings.status = 'active' — paused/ended pairings don't owe the mentor any review work",
  );
});

test("spec 127 — mentor variant renders the four prototype labels", () => {
  const src = read(PAGE_PATH);
  assertStat(src, "activeMentees", "Active mentees", "mentor variant");
  assertStat(src, "pendingVideoReviews", "Pending video reviews", "mentor variant");
  assertStat(src, "meetingsThisWeek", "Scheduled meetings this week", "mentor variant");
  assertStat(src, "formsDue", "Q-progress forms due", "mentor variant");
});

test("spec 127 — observer variant scopes to observer_id with the three brief labels", () => {
  const src = read(PAGE_PATH);
  assertStat(src, "leadingActive", "Cycles I am leading (active)", "observer variant");
  assertStat(src, "pendingObserverForms", "Pending observer forms", "observer variant");
  assertStat(src, "awaitingSignOff", "Cycles awaiting sign-off", "observer variant");
  // The observer filter must hit observation_cycles.observer_id.
  assert.match(
    src,
    /eq\(observationCycles\.observerId,\s*userId\)/,
    "observer variant must filter observation_cycles.observer_id = session.user.id — counts are user-scoped",
  );
});

test("spec 127 — programme_admin + super_admin share base stats; super_admin adds three more", () => {
  const src = read(PAGE_PATH);
  // Programme-wide base stats (active pairings, cycles in flight, recent
  // uploads, pending observer forms).
  assertStat(src, "activePairings", "Active pairings", "admin variants");
  assertStat(src, "cyclesInFlight", "Cycles in flight", "admin variants");
  assertStat(src, "recentUploads", "Recent uploads (24h)", "admin variants");
  // Super-admin-only stats.
  assertStat(src, "totalUsers", "Total users", "super_admin variant");
  assertStat(src, "auditEvents", "Audit events (24h)", "super_admin variant");
  assertStat(src, "storageUsed", "Storage used (MB)", "super_admin variant");
  // The super-admin add-ons are gated behind a role check.
  assert.match(
    src,
    /role === "super_admin"/,
    "super_admin extras must be conditionally added only for the super_admin role",
  );
});

test("spec 127 — super_admin storage uses SUM(files.size_bytes) proxy (documented deviation)", () => {
  const src = read(PAGE_PATH);
  // The proxy uses SQL SUM over files.sizeBytes — not a MinIO probe.
  assert.match(
    src,
    /SUM\(\$\{files\.sizeBytes\}\)/,
    "storageMb must be derived from SUM(files.size_bytes) — the brief allows this proxy when MinIO is inaccessible",
  );
  // Exclude soft-deleted rows — matches the MinIO tombstone semantics.
  assert.match(
    src,
    /isNull\(files\.deletedAt\)/,
    "storage proxy must exclude soft-deleted files via isNull(files.deletedAt)",
  );
});

test("spec 127 — page fires the dashboard.viewed audit per render", () => {
  const src = read(PAGE_PATH);
  assert.match(src, /from\s+"@\/lib\/audit"/, "page must import recordAudit from @/lib/audit");
  assert.match(
    src,
    /action:\s*"dashboard\.viewed"/,
    "page must record a 'dashboard.viewed' audit event per the spec's audit hook",
  );
  // Role goes into the metadata so the audit log surface can group by role.
  assert.match(
    src,
    /metadata:\s*[^;]*\{\s*role\b/,
    "dashboard.viewed audit must carry metadata.role so ops can filter by which dashboard a user opened",
  );
  // The audit call is fire-and-forget (void) so a slow insert doesn't delay
  // the page render.
  assert.match(
    src,
    /void recordAudit\(/,
    "dashboard.viewed audit call must be void-prefixed — fire-and-forget per the harness pattern",
  );
});

test("spec 127 — FieldMap renders real schools, gated to admin roles, links to /repo/school/[id]", () => {
  const src = read(PAGE_PATH);
  // The schools query — db.select with active filter, capped, ordered by code.
  assert.match(
    src,
    /from\(schools\)/,
    "FieldMap query must select from the schools table",
  );
  assert.match(
    src,
    /eq\(schools\.active,\s*true\)/,
    "FieldMap query must filter schools.active = true",
  );
  // Visibility gate — only super_admin + programme_admin see the FieldMap.
  assert.match(
    src,
    /showFieldMap\s*=\s*role === "super_admin"\s*\|\|\s*role === "programme_admin"/,
    "FieldMap must be gated to super_admin + programme_admin only — teachers/observers/mentors don't get the field-ops view",
  );
  // The map itself is dashboard/FieldMap.tsx since F133 (moved out of the page
  // so it can be rendered on its own in tests/behaviour/ui-field-map.test.ts).
  const map = read("apps/web/src/app/(authenticated)/dashboard/FieldMap.tsx");
  // Each dot deep-links to /repo/school/[id].
  assert.match(
    map,
    /\/repo\/school\/\$\{m\.id\}/,
    "FieldMap dots must link to /repo/school/<id> so admins can drill into a school",
  );
  // SVG <title> tooltip per dot — gives the school name on hover. As ONE
  // string child: this pinned `<title>{m.name} ...`, four children, which
  // React's server renderer writes as an empty <title> (hydration error #418).
  assert.match(
    map,
    /<title>\{`\$\{m\.name\} \(\$\{m\.code\}\)`\}<\/title>/,
    "FieldMap dots must carry an SVG <title> tooltip with the school name, as a single string",
  );
});

test("spec 127 — TodayChecklist is data-driven, not hardcoded prototype strings", () => {
  const src = read(PAGE_PATH);
  // The three hardcoded prototype strings from the original page MUST be gone.
  assert.ok(
    !/Review pending video submissions/.test(src),
    "TodayChecklist must not still render the hardcoded 'Review pending video submissions' row from the prototype",
  );
  assert.ok(
    !/Confirm school visits this week/.test(src),
    "TodayChecklist must not still render the hardcoded 'Confirm school visits this week' row",
  );
  // The page must now derive todos from the chrome helpers.
  assert.match(
    src,
    /todos\.length === 0/,
    "TodayChecklist must handle the empty-todo case — proves the rows are computed, not literal",
  );
  // Each role must wire a per-role todo builder.
  for (const fn of ["getMentorTodos", "getAdminTodos", "getTeacherTodos", "getObserverTodos"]) {
    assert.match(
      src,
      new RegExp(`function ${fn}\\(`),
      `page must declare per-role todo builder ${fn}() so each variant has its own real-data todo list`,
    );
  }
});

test("spec 127 — no hardcoded literal stat values bleed back into the JSX", () => {
  const src = read(PAGE_PATH);
  // The prototype's hardcoded stat values (value="3", value="5", value="142",
  // value="284") must not appear in the production page. We grep on the JSX
  // attribute form to avoid false positives on time-window constants.
  const hardcodedAttr = src.match(/value=\{"\d+"\}|value="(\d+)"/g) ?? [];
  assert.deepEqual(
    hardcodedAttr,
    [],
    `dashboard page must not contain hardcoded stat values; found: ${hardcodedAttr.join(", ")}`,
  );
});

test("spec 127 — page does not contain TODO / FIXME / placeholder markers", () => {
  const src = read(PAGE_PATH);
  assert.ok(!/\bTODO\b/.test(src), `${PAGE_PATH} must not contain TODO markers`);
  assert.ok(!/\bFIXME\b/.test(src), `${PAGE_PATH} must not contain FIXME markers`);
  assert.ok(
    !/Lands in spec/.test(src),
    `${PAGE_PATH} must not contain 'Lands in spec' placeholder text`,
  );
});
