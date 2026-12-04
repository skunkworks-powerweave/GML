// Every label in the navigation chrome, in the user's language. See _ui.ts.
//
// ── F126: the role-specific sidebar items ────────────────────────────────────
//
// The Sidebar picked each item's translation key from its `id` (ITEM_KEY). But
// NAV_BY_ROLE reuses ids with different labels per role -- `videos` is "Video
// library" for an admin and "Pending review" for a mentor -- so an earlier fix
// dropped observation / mentorship / rtt / videos from the map to stop the
// wrong label showing, and they fell back to the English literal. In Hindi and
// Bhoti the most important items of every role's sidebar ("My phase", "My
// observations", "My mentees", "Pending review", "RTT Phases") were English
// beside translated neighbours, although nav.myPhase, nav.pendingReview and the
// rest were already translated in all three bundles. "All tables", "Users" and
// the "Your account" heading had no key at all.
//
// Every item and section in config/nav.ts now names its own key (NavItem.
// labelKey, NavSection.section) and carries no English literal at all. So for
// every item of every role: its key must exist in the English bundle, and the
// rendered label must be that key's value in the locale shown -- the role-
// specific wording is pinned in English by the second test below.

import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { h, render, request, resetRequest, openingTags, attr } from "./_ui.js";
import { loadMessages, SUPPORTED_LOCALES } from "../../apps/web/src/i18n/config.ts";

beforeEach(() => resetRequest());

type Strings = Record<string, string>;

/** data-help-anchor id -> visible label, from a rendered Sidebar. */
function sidebarLabels(html: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of html.matchAll(/<a\b[^>]*data-help-anchor="nav-([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)) {
    const label = m[2].match(/<span style="flex:1">([^<]*)<\/span>/)?.[1];
    if (label !== undefined) out.set(m[1], label.replace(/&amp;/g, "&"));
  }
  return out;
}

/** href -> visible label, from /menu as `role` sees it in `locale`. */
async function menuLabels(role: string, locale: string): Promise<{ items: Map<string, string>; html: string }> {
  (globalThis as Record<string, unknown>).__gmlTestSession = {
    user: { id: "00000000-0000-4000-8000-000000000001", email: "t@example.test", name: "T", image: null, role },
  };
  try {
    const { default: MenuPage } = await import("../../apps/web/src/app/(authenticated)/menu/page.tsx");
    resetRequest();
    request.locale = locale as typeof request.locale;
    const html = await render(await MenuPage());
    const items = new Map<string, string>();
    for (const m of html.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)) {
      const label = m[2].match(/<span style="flex:1">([^<]*)<\/span>/)?.[1];
      if (label !== undefined) items.set(m[1].replace(/&amp;/g, "&"), label.replace(/&amp;/g, "&"));
    }
    return { items, html };
  } finally {
    delete (globalThis as Record<string, unknown>).__gmlTestSession;
  }
}

/**
 * The Goldenmile navigation (2026-10): a teacher's and a super admin's sidebar
 * show a few destinations (PRIMARY_NAV) and More; their whole NAV_BY_ROLE, with
 * every heading and role-specific label, is on /menu. So for those two roles
 * the NAV_BY_ROLE checks below read /menu, and their sidebar is checked
 * against PRIMARY_NAV the same way.
 */
const REDESIGNED = new Set(["teacher", "super_admin"]);

test("F126: every sidebar item and heading, for every role, renders its own label in the user's language", async () => {
  const { NAV_BY_ROLE, PRIMARY_NAV } = await import("../../apps/web/src/config/nav.ts");
  const { Sidebar } = await import("../../apps/web/src/components/nav/Sidebar.tsx");
  const en = loadMessages("en");
  // A Set: a missing key is reported once, not once per locale.
  const wrong = new Set<string>();
  for (const role of Object.keys(NAV_BY_ROLE) as Array<keyof typeof NAV_BY_ROLE>) {
    for (const locale of SUPPORTED_LOCALES) {
      const bundle = loadMessages(locale);
      if (REDESIGNED.has(role)) {
        // The sidebar: each PRIMARY_NAV item, by its own key.
        resetRequest();
        request.locale = locale;
        const side = sidebarLabels(await render(h(Sidebar, { role })));
        for (const item of PRIMARY_NAV[role]!) {
          const expected = (bundle.nav as Strings)[item.labelKey];
          if (typeof (en.nav as Strings)[item.labelKey] !== "string") wrong.add(`${role}: no nav key "${item.labelKey}" (${item.id})`);
          else if (side.get(item.id) !== expected) wrong.add(`${role}/${locale}: sidebar ${item.id} shows "${side.get(item.id)}", expected "${expected}"`);
          else if (locale !== "en" && expected === (en.nav as Strings)[item.labelKey] && item.labelKey !== "rttShort") {
            wrong.add(`${role}/${locale}: sidebar ${item.id} is still English ("${expected}")`);
          }
        }
      }
      // NAV_BY_ROLE: the sidebar's for most roles, /menu's for the redesigned two.
      resetRequest();
      request.locale = locale;
      const menu = REDESIGNED.has(role) ? await menuLabels(role, locale) : null;
      const html = menu ? menu.html : await render(h(Sidebar, { role }));
      const byHref = menu?.items;
      const items = byHref ? null : sidebarLabels(html);
      const headings = openingTags(html, "nav").map((t) => attr(t, "aria-label"));
      for (const section of NAV_BY_ROLE[role]) {
        if (typeof (en.navSection as Strings)[section.section] !== "string") {
          wrong.add(`${role}: no navSection key "${section.section}"`);
        } else if (!headings.includes((bundle.navSection as Strings)[section.section])) {
          wrong.add(`${role}/${locale}: heading navSection.${section.section} is not rendered in ${locale}`);
        }
        for (const item of section.items) {
          const shown = byHref ? byHref.get(item.href) : items!.get(item.id);
          if (typeof (en.nav as Strings)[item.labelKey] !== "string") {
            wrong.add(`${role}: no nav key "${item.labelKey}" (${item.id})`);
            continue;
          }
          const expected = (bundle.nav as Strings)[item.labelKey];
          if (shown !== expected) {
            wrong.add(`${role}/${locale}: ${item.id} shows "${shown}", expected "${expected}"`);
          }
          if (locale !== "en" && shown === (en.nav as Strings)[item.labelKey]) {
            wrong.add(`${role}/${locale}: ${item.id} is still English ("${shown}")`);
          }
        }
      }
    }
  }
  assert.deepEqual([...wrong], [], "sidebar labels that are English, missing or the wrong role's wording");
});

test("F126: in English the role-specific wording survives (a mentor's teach-back item is 'Pending review')", async () => {
  // The regression the ITEM_KEY exclusion was guarding against.
  const { Sidebar } = await import("../../apps/web/src/components/nav/Sidebar.tsx");
  const mentor = sidebarLabels(await render(h(Sidebar, { role: "mentor" })));
  assert.equal(mentor.get("teach-back"), "Pending review");
  assert.equal(mentor.get("videos"), "Video library");
  assert.equal(mentor.get("mentorship"), "My mentees");
  assert.equal(mentor.get("observation"), "Observation cycles");
  // The redesigned roles keep their NAV_BY_ROLE wording on /menu (More)...
  const admin = (await menuLabels("super_admin", "en")).items;
  assert.equal(admin.get("/videos"), "Video library");
  assert.equal(admin.get("/observation"), "Classroom Observation");
  const teacher = (await menuLabels("teacher", "en")).items;
  assert.equal(teacher.get("/rtt"), "My phase");
  assert.equal(teacher.get("/observation"), "My observations");
  // ...and their sidebar says the design's words for the same pages.
  resetRequest();
  const teacherSide = sidebarLabels(await render(h(Sidebar, { role: "teacher" })));
  assert.equal(teacherSide.get("rtt"), "RTT Training");
  assert.equal(teacherSide.get("observation"), "My observations");
  const adminSide = sidebarLabels(await render(h(Sidebar, { role: "super_admin" })));
  // Observation and mentorship, not a programme: "Programmes" now names RTT and ASCEND (spec 172, BQ-48 default).
  assert.equal(adminSide.get("programmes"), "Observation & mentoring");
  // The breadcrumb word for the /admin/programmes and /programmes pages is not that item: it stays "Programmes".
  assert.equal((loadMessages("en") as { crumb: Record<string, string> }).crumb.programmes, "Programmes");
  assert.equal(adminSide.get("users"), "People & Accounts");
});

// ── D-6: two kinds of attendance, told apart in the admin menu ───────────────
//
// An administrator's "Attendance" item opened the RTT table: teachers at
// training sessions. A student's attendance at a lesson -- what most people
// mean by the word -- was only under "All tables" as "Students' attendance
// (classroom sessions)", so the admin who looked for it under the menu's
// "Attendance" item found the wrong table. The RTT item now says it is the
// training's, and the student table has an item of its own. (Found in the 5 Oct
// 2026 QA of the admin flows.)

test("D-6: an admin's menu names training attendance and student attendance apart, and links both tables", async () => {
  const { NAV_BY_ROLE } = await import("../../apps/web/src/config/nav.ts");
  const { Sidebar } = await import("../../apps/web/src/components/nav/Sidebar.tsx");
  const { ADMIN_ENTITIES } = await import("../../apps/web/src/admin/registry.ts");
  for (const role of ["super_admin", "programme_admin"] as const) {
    resetRequest();
    // A super admin's menu of tables is /menu (More); its sidebar is the
    // design's few destinations. Same items, keyed by id here either way.
    const items = NAV_BY_ROLE[role].flatMap((s) => s.items);
    const shown =
      role === "super_admin"
        ? new Map([...(await menuLabels(role, "en")).items].map(([href, label]) => [items.find((i) => i.href === href)?.id ?? href, label]))
        : sidebarLabels(await render(h(Sidebar, { role })));
    assert.equal(shown.get("tbl-attendance"), "Training attendance", `${role}: the RTT table's item`);
    assert.equal(shown.get("tbl-student-attendance"), "Student attendance", `${role}: the student table's item`);
    assert.equal(items.find((i) => i.id === "tbl-attendance")?.href, "/admin/data/rtt-attendance");
    assert.equal(items.find((i) => i.id === "tbl-student-attendance")?.href, "/admin/data/session-attendance");
    // The word on its own meant either; no admin item is just "Attendance".
    assert.deepEqual([...shown.values()].filter((label) => /^attendance$/i.test(label)), [], `${role}: a bare "Attendance" item`);
    // The marking page is the training's too ("Mark attendance" read as students').
    assert.equal(shown.get("attendance"), "Mark training attendance");
    // Both links open a table this role may read.
    for (const slug of ["rtt-attendance", "session-attendance"]) {
      assert.ok(ADMIN_ENTITIES[slug]!.readRoles.includes(role), `${role} cannot read ${slug}`);
    }
  }
});

test("D-6: the two attendance items are shown to the roles that had the old one, and to no others", async () => {
  const { NAV_BY_ROLE } = await import("../../apps/web/src/config/nav.ts");
  const rolesWith = (id: string) =>
    (Object.keys(NAV_BY_ROLE) as Array<keyof typeof NAV_BY_ROLE>)
      .filter((role) => NAV_BY_ROLE[role].some((s) => s.items.some((i) => i.id === id)))
      .sort();
  assert.deepEqual(rolesWith("tbl-attendance"), ["programme_admin", "super_admin"]);
  assert.deepEqual(rolesWith("tbl-student-attendance"), rolesWith("tbl-attendance"), "student attendance has the same audience");
});

test("D-6: the attendance items are told apart in Hindi and Bhoti too", async () => {
  for (const locale of SUPPORTED_LOCALES.filter((l) => l !== "en")) {
    const nav = loadMessages(locale).nav as Strings;
    const en = loadMessages("en").nav as Strings;
    for (const key of ["trainingAttendance", "studentAttendance", "attendanceMarking"]) {
      assert.ok(nav[key] && nav[key] !== en[key], `${locale}: nav.${key} is not translated`);
    }
    assert.notEqual(nav.trainingAttendance, nav.studentAttendance, `${locale}: the two items read the same`);
  }
});
