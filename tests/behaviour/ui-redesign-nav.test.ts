// The Goldenmile navigation (Claude Design, 2026-10), rendered for real. See _ui.ts.
//
// A teacher's and a super admin's sidebar and phone tabs show the design's few
// destinations (config/nav.ts PRIMARY_NAV, PRIMARY_TABS) and More, which is
// /menu: their whole NAV_BY_ROLE, unchanged. Programme admins, mentors and
// observers keep the menu they had, item for item -- pinned below against the
// configuration at the redesign's BASE commit (fcf6535), not against today's
// file, so a change to it cannot pass by changing both. The one change since:
// spec 172 gives a programme admin the Programmes item (/admin/programmes),
// marked below.

import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { h, render, request, resetRequest, openingTags, elements, attr, SRC_DIR } from "./_ui.js";
import { loadMessages, SUPPORTED_LOCALES } from "../../apps/web/src/i18n/config.ts";

beforeEach(() => resetRequest());

type Strings = Record<string, string>;
type Item = readonly [id: string, labelKey: string, href: string, gate: string | null];

// NAV_BY_ROLE and TABS_BY_ROLE for the three unchanged roles at BASE.
const BASE_NAV = {
  programme_admin: {
    sections: [
      { section: "programme", items: [
        ["dashboard","dashboard","/dashboard",null],
        ["observation","observation","/observation","observation"],
        ["mentorship","mentorship","/mentorship","mentorship"],
        ["rtt","rtt","/rtt",null],
        // Not at BASE: spec 172 (plan E.4) -- cohorts, enrolments, consent, reports.
        ["admin-programmes","adminProgrammes","/admin/programmes",null],
        // Spec 174: the workbook, under Programmes.
        ["admin-workbook","workbook","/admin/programmes/workbook",null],
        ["videos","videos","/videos",null],
        ["approvals","approvals","/approvals",null],
        ["attendance","attendanceMarking","/attendance",null],
        ["student-progress","studentProgress","/progress/students",null],
      ] },
      { section: "repository", items: [
        ["repo","repoHome","/repo",null],
        ["repo-schools","schools","/repo/schools",null],
        ["repo-subjects","subjects","/repo/subjects",null],
        ["repo-outlines","outlines","/repo/outlines",null],
        ["repo-sessions","sessions","/repo/sessions",null],
        ["repo-resources","resources","/repo/resources",null],
      ] },
      { section: "data", items: [
        ["tbl-teachers","teachers","/admin/data/teachers",null],
        ["tbl-schools","schools","/admin/data/schools",null],
        ["tbl-attendance","trainingAttendance","/admin/data/rtt-attendance",null],
        ["tbl-student-attendance","studentAttendance","/admin/data/session-attendance",null],
        ["tbl-pairings","pairings","/admin/data/mentor-pairings",null],
        ["tbl-all","allTables","/admin",null],
      ] },
      { section: "system", items: [
        ["users","users","/admin/users",null],
        ["audit","audit","/admin/audit","admin"],
        ["forms","forms","/admin/forms",null],
        ["grading","grading","/admin/grading",null],
      ] },
      { section: "yourAccount", items: [
        ["settings","settings","/settings",null],
      ] },
    ],
    tabs: [
      ["home","dashboard","/dashboard",null],
      ["data","data","/admin",null],
      ["observe","observation","/observation","observation"],
      ["repo","repo","/repo",null],
      ["inbox","inbox","/inbox",null],
      ["menu","menu","/menu",null],
    ],
  },
  mentor: {
    sections: [
      { section: "myWork", items: [
        ["dashboard","dashboard","/dashboard",null],
        ["mentorship","myMentees","/mentorship","mentorship"],
        ["observation","observationCycles","/observation","observation"],
        ["teach-back","pendingReview","/rtt/teach-back?status=review_pending",null],
        ["approvals","approvals","/approvals",null],
        ["videos","videos","/videos",null],
      ] },
      { section: "programme", items: [
        ["rtt","rtt","/rtt",null],
        ["forms","forms","/forms",null],
      ] },
      { section: "repository", items: [
        ["repo","repoHome","/repo",null],
        ["repo-schools","schools","/repo/schools",null],
        ["repo-subjects","subjects","/repo/subjects",null],
        ["repo-outlines","outlines","/repo/outlines",null],
        ["repo-sessions","sessions","/repo/sessions",null],
        ["repo-resources","resources","/repo/resources",null],
      ] },
      { section: "yourAccount", items: [
        ["settings","settings","/settings",null],
      ] },
    ],
    tabs: [
      ["home","dashboard","/dashboard",null],
      ["pairings","mentorship","/mentorship","mentorship"],
      ["observe","observation","/observation","observation"],
      ["repo","repo","/repo",null],
      ["inbox","inbox","/inbox",null],
      ["menu","menu","/menu",null],
    ],
  },
  observer: {
    sections: [
      { section: "myWork", items: [
        ["dashboard","dashboard","/dashboard",null],
        ["observation","observationCycles","/observation","observation"],
        ["teach-back","pendingReview","/rtt/teach-back?status=review_pending",null],
        ["approvals","approvals","/approvals",null],
        ["videos","videos","/videos",null],
      ] },
      { section: "repository", items: [
        ["repo","repoHome","/repo",null],
        ["repo-schools","schools","/repo/schools",null],
        ["repo-subjects","subjects","/repo/subjects",null],
        ["repo-outlines","outlines","/repo/outlines",null],
        ["repo-sessions","sessions","/repo/sessions",null],
        ["repo-resources","resources","/repo/resources",null],
      ] },
      { section: "yourAccount", items: [
        ["settings","settings","/settings",null],
      ] },
    ],
    tabs: [
      ["home","dashboard","/dashboard",null],
      ["observe","observation","/observation","observation"],
      ["repo","repo","/repo",null],
      ["inbox","inbox","/inbox",null],
      ["menu","menu","/menu",null],
    ],
  },
} as const;

const OTHER_ROLES = ["programme_admin", "mentor", "observer"] as const;

/** Every nav link in rendered chrome, in order: href, anchor, visible label. */
function links(html: string): Array<{ href: string; anchor: string | null; label: string }> {
  return elements(html, "a")
    .filter((a) => attr(a.open, "id") !== "nav-locked-note")
    .map((a) => ({
      href: (attr(a.open, "href") ?? "").replace(/&amp;/g, "&"),
      anchor: attr(a.open, "data-help-anchor"),
      label: (a.inner.match(/<span style="flex:1">([^<]*)<\/span>/)?.[1] ?? a.inner.match(/<span style="max-width:76px">([^<]*)<\/span>/)?.[1] ?? "").replace(/&amp;/g, "&"),
    }));
}

async function menuAs(role: string, locale: (typeof SUPPORTED_LOCALES)[number]): Promise<string> {
  (globalThis as Record<string, unknown>).__gmlTestSession = {
    user: { id: "00000000-0000-4000-8000-000000000001", email: "t@example.test", name: "T", image: null, role },
  };
  try {
    const { default: MenuPage } = await import("../../apps/web/src/app/(authenticated)/menu/page.tsx");
    resetRequest();
    request.locale = locale;
    return await render(await MenuPage());
  } finally {
    delete (globalThis as Record<string, unknown>).__gmlTestSession;
  }
}

// ── The three roles the redesign does not re-plan ───────────────────────────

test("programme admin, mentor and observer: the configuration is BASE's, item for item", async () => {
  const { NAV_BY_ROLE, TABS_BY_ROLE, PRIMARY_NAV, PRIMARY_TABS } = await import("../../apps/web/src/config/nav.ts");
  for (const role of OTHER_ROLES) {
    const now = NAV_BY_ROLE[role].map((s) => ({ section: s.section, items: s.items.map((i) => [i.id, i.labelKey, i.href, i.gate ?? null]) }));
    assert.deepEqual(now, BASE_NAV[role].sections.map((s) => ({ section: s.section, items: s.items.map((i) => [...i]) })), `${role}: NAV_BY_ROLE`);
    assert.deepEqual(TABS_BY_ROLE[role].map((t) => [t.id, t.labelKey, t.href, t.gate ?? null]), BASE_NAV[role].tabs.map((t) => [...t]), `${role}: TABS_BY_ROLE`);
    assert.equal(PRIMARY_NAV[role], undefined, `${role} keeps its own sidebar`);
    assert.equal(PRIMARY_TABS[role], undefined, `${role} keeps its own tab bar`);
  }
});

test("programme admin, mentor and observer: the rendered sidebar is BASE's menu -- headings, order, links, anchors, labels, gates", async () => {
  const { Sidebar } = await import("../../apps/web/src/components/nav/Sidebar.tsx");
  for (const role of OTHER_ROLES) {
    for (const locale of SUPPORTED_LOCALES) {
      resetRequest();
      request.locale = locale;
      const bundle = loadMessages(locale);
      const html = await render(h(Sidebar, { role }));
      const expectItems = BASE_NAV[role].sections.flatMap((s) => s.items as readonly Item[]);
      assert.deepEqual(
        links(html),
        expectItems.map(([id, key, href]) => ({ href, anchor: `nav-${id}`, label: (bundle.nav as Strings)[key] })),
        `${role}/${locale}: the sidebar's links`,
      );
      assert.deepEqual(
        openingTags(html, "nav").map((t) => attr(t, "aria-label")),
        BASE_NAV[role].sections.map((s) => (bundle.navSection as Strings)[s.section]),
        `${role}/${locale}: one named landmark per BASE section, in order`,
      );
      const gates = openingTags(html, "span").map((t) => attr(t, "title")).filter((t) => t !== null);
      assert.equal(gates.length, expectItems.filter(([, , , gate]) => gate).length, `${role}/${locale}: a gate badge per gated item`);
    }
  }
});

test("programme admin, mentor and observer: the rendered tab bar is BASE's", async () => {
  const { BottomTabs } = await import("../../apps/web/src/components/nav/BottomTabs.tsx");
  for (const role of OTHER_ROLES) {
    for (const locale of SUPPORTED_LOCALES) {
      resetRequest();
      request.locale = locale;
      const nav = loadMessages(locale).nav as Strings;
      const html = await render(h(BottomTabs, { role }));
      assert.deepEqual(
        links(html).map(({ href, label }) => ({ href, label })),
        (BASE_NAV[role].tabs as readonly Item[]).map(([, key, href]) => ({ href, label: nav[key] })),
        `${role}/${locale}: the tabs`,
      );
    }
  }
});

test("every role's /menu still lists exactly its whole BASE-shaped NAV_BY_ROLE", async () => {
  const { NAV_BY_ROLE } = await import("../../apps/web/src/config/nav.ts");
  for (const role of Object.keys(NAV_BY_ROLE) as Array<keyof typeof NAV_BY_ROLE>) {
    const html = await menuAs(role, "en");
    assert.deepEqual(
      openingTags(html, "a").map((t) => (attr(t, "href") ?? "").replace(/&amp;/g, "&")),
      NAV_BY_ROLE[role].flatMap((s) => s.items.map((i) => i.href)),
      `${role}: /menu`,
    );
  }
});

// ── Teacher and super admin ──────────────────────────────────────────────────

const DESIGN = {
  teacher: {
    sidebar: ["/dashboard", "/teaching", "/rtt", "/observation", "/mentorship", "/inbox", "/menu"],
    tabs: ["/dashboard", "/teaching", "/rtt", "/inbox", "/menu"],
  },
  super_admin: {
    sidebar: ["/dashboard", "/approvals", "/repo/schools", "/admin/users", "/rtt", "/admin/programmes", "/observation", "/admin", "/menu"],
    tabs: ["/dashboard", "/approvals", "/repo/schools", "/admin/users", "/menu"],
  },
} as const;

test("teacher and super admin: the design's destinations, then More, labelled in the reader's language", async () => {
  const { PRIMARY_NAV } = await import("../../apps/web/src/config/nav.ts");
  const { Sidebar } = await import("../../apps/web/src/components/nav/Sidebar.tsx");
  const en = loadMessages("en").nav as Strings;
  for (const role of ["teacher", "super_admin"] as const) {
    for (const locale of SUPPORTED_LOCALES) {
      resetRequest();
      request.locale = locale;
      const nav = loadMessages(locale).nav as Strings;
      const html = await render(h(Sidebar, { role }));
      const shown = links(html);
      assert.deepEqual(shown.map((l) => l.href), [...DESIGN[role].sidebar], `${role}/${locale}: the sidebar`);
      assert.deepEqual(shown.map((l) => l.anchor), PRIMARY_NAV[role]!.map((i) => `nav-${i.id}`), `${role}/${locale}: each item carries its tour anchor`);
      for (const [i, item] of PRIMARY_NAV[role]!.entries()) {
        assert.equal(shown[i]!.label, nav[item.labelKey], `${role}/${locale}: ${item.id} reads nav.${item.labelKey}`);
        if (locale !== "en" && item.labelKey !== "rttShort") assert.notEqual(shown[i]!.label, en[item.labelKey], `${role}/${locale}: ${item.id} is translated`);
      }
      const navs = openingTags(html, "nav");
      assert.equal(navs.length, 1, `${role}: one list`);
      assert.equal(attr(navs[0]!, "aria-label"), nav.primary, `${role}/${locale}: named as the main navigation`);
    }
  }
  assert.equal(en.myTeaching, "My teaching");
  assert.equal(en.more, "More");
});

test("teacher and super admin: the gated destinations show the gate badge, named in the reader's language", async () => {
  const { Sidebar } = await import("../../apps/web/src/components/nav/Sidebar.tsx");
  for (const [role, gated] of [["teacher", ["observationTitle", "mentorshipTitle"]], ["super_admin", ["observationTitle"]]] as const) {
    for (const locale of SUPPORTED_LOCALES) {
      resetRequest();
      request.locale = locale;
      const gate = loadMessages(locale).gate as Strings;
      const html = await render(h(Sidebar, { role }));
      const titles = openingTags(html, "span").map((t) => attr(t, "title")).filter((t): t is string => t !== null);
      assert.deepEqual(titles.sort(), gated.map((k) => `${gate.title}: ${gate[k]}`).sort(), `${role}/${locale}`);
    }
  }
});

test("teacher and super admin: the phone's five tabs, More last, labelled in the reader's language", async () => {
  const { PRIMARY_TABS } = await import("../../apps/web/src/config/nav.ts");
  const { BottomTabs } = await import("../../apps/web/src/components/nav/BottomTabs.tsx");
  for (const role of ["teacher", "super_admin"] as const) {
    for (const locale of SUPPORTED_LOCALES) {
      resetRequest();
      request.locale = locale;
      const nav = loadMessages(locale).nav as Strings;
      const html = await render(h(BottomTabs, { role }));
      assert.deepEqual(
        links(html).map(({ href, label }) => ({ href, label })),
        PRIMARY_TABS[role]!.map((t) => ({ href: t.href, label: nav[t.labelKey] })),
        `${role}/${locale}`,
      );
      assert.deepEqual(links(html).map((l) => l.href), [...DESIGN[role].tabs]);
    }
  }
});

test("teacher and super admin: no page is lost -- More is in the sidebar and the tabs, and /menu lists every page they had", async () => {
  const { NAV_BY_ROLE } = await import("../../apps/web/src/config/nav.ts");
  const { Sidebar } = await import("../../apps/web/src/components/nav/Sidebar.tsx");
  const { BottomTabs } = await import("../../apps/web/src/components/nav/BottomTabs.tsx");
  for (const role of ["teacher", "super_admin"] as const) {
    assert.ok(links(await render(h(Sidebar, { role }))).some((l) => l.href === "/menu"), `${role}: More in the sidebar`);
    assert.ok(links(await render(h(BottomTabs, { role }))).some((l) => l.href === "/menu"), `${role}: More on the phone`);
    const menu = openingTags(await menuAs(role, "en"), "a").map((t) => (attr(t, "href") ?? "").replace(/&amp;/g, "&"));
    for (const href of NAV_BY_ROLE[role].flatMap((s) => s.items.map((i) => i.href))) {
      assert.ok(menu.includes(href), `${role}: ${href} is not on /menu`);
    }
  }
});

test("teacher and super admin: every destination, tab and workspace tab opens a page that exists (no new routes)", async () => {
  const { PRIMARY_NAV, PRIMARY_TABS, WORKSPACE_TABS, NAV_BY_ROLE } = await import("../../apps/web/src/config/nav.ts");
  // A static folder where there is one, else the dynamic segment ([entity]).
  const pageExists = (href: string) => {
    let dir = join(SRC_DIR, "app", "(authenticated)");
    for (const seg of href.split("?")[0]!.split("/").filter(Boolean)) {
      if (existsSync(join(dir, seg))) dir = join(dir, seg);
      else {
        const dynamic = readdirSync(dir).find((d) => /^\[[^.\]]+\]$/.test(d));
        if (!dynamic) return false;
        dir = join(dir, dynamic);
      }
    }
    return existsSync(join(dir, "page.tsx"));
  };
  for (const role of ["teacher", "super_admin"] as const) {
    const hrefs = [
      ...PRIMARY_NAV[role]!.map((i) => i.href),
      ...PRIMARY_TABS[role]!.map((t) => t.href),
      ...Object.values(WORKSPACE_TABS[role] ?? {}).flat().map((t) => t.href),
    ];
    for (const href of hrefs) assert.ok(pageExists(href), `${role}: ${href} has no page`);
    // A workspace tab is a page the role already had in its menu.
    const had = new Set(NAV_BY_ROLE[role].flatMap((s) => s.items.map((i) => i.href)));
    for (const tab of Object.values(WORKSPACE_TABS[role] ?? {}).flat()) {
      assert.ok(had.has(tab.href), `${role}: the workspace tab ${tab.href} was not in the role's menu`);
    }
  }
});

test("teacher and super admin: the current destination follows the page, its workspace included", async () => {
  const { activeNavIdFor, activeTabIdFor } = await import("../../apps/web/src/config/nav.ts");
  const cases: Array<[role: "teacher" | "super_admin", path: string, item: string | undefined, tab: string]> = [
    ["teacher", "/dashboard", "dashboard", "home"],
    ["teacher", "/teaching/classes/abc", "teaching", "teaching"],
    ["teacher", "/uploads", "teaching", "teaching"],
    ["teacher", "/rtt/progress", "rtt", "rtt"],
    ["teacher", "/forms/feedback", "rtt", "rtt"],
    ["teacher", "/observation/abc", "observation", "more"],
    ["teacher", "/inbox", "inbox", "inbox"],
    ["teacher", "/menu", "more", "more"],
    ["teacher", "/repo/subjects", undefined, "more"],
    ["super_admin", "/approvals/abc", "approvals", "approvals"],
    ["super_admin", "/repo/school/abc", "repo", "repo"],
    ["super_admin", "/admin/data/session-attendance", "repo", "repo"],
    ["super_admin", "/admin/users/abc", "users", "users"],
    ["super_admin", "/admin/data/teachers", "users", "users"],
    ["super_admin", "/admin/data/rtt-attendance", "rtt", "more"],
    ["super_admin", "/attendance/abc", "rtt", "more"],
    ["super_admin", "/mentorship/abc", "programmes", "more"],
    // Programmes (cohorts, consent, reports) is its own destination, not Management (/admin) nor Observation & mentoring.
    ["super_admin", "/admin/programmes", "admin-programmes", "more"],
    ["super_admin", "/admin/programmes/consent", "admin-programmes", "more"],
    ["super_admin", "/admin/programmes/cohorts/abc", "admin-programmes", "more"],
    ["super_admin", "/admin/grading/rubrics/abc", "programmes", "more"],
    ["super_admin", "/admin/data/schools", "tbl-all", "more"],
    ["super_admin", "/admin/audit", "tbl-all", "more"],
  ];
  for (const [role, path, item, tab] of cases) {
    assert.equal(activeNavIdFor(role, path), item, `${role} ${path}: sidebar`);
    assert.equal(activeTabIdFor(role, path), tab, `${role} ${path}: tab`);
  }
});

test("super admin and programme admin: Programmes (/admin/programmes) is a destination of its own, in their language, beside Observation & mentoring", async () => {
  const { PRIMARY_NAV, PRIMARY_TABS, NAV_BY_ROLE } = await import("../../apps/web/src/config/nav.ts");
  const { Sidebar } = await import("../../apps/web/src/components/nav/Sidebar.tsx");
  const { BottomTabs } = await import("../../apps/web/src/components/nav/BottomTabs.tsx");
  const en = loadMessages("en").nav as Strings;
  assert.equal(en.adminProgrammes, "Programmes");
  assert.equal(en.programmes, "Observation & mentoring", "the redesign's item keeps its own label");
  const ids = PRIMARY_NAV.super_admin!.map((i) => i.id);
  assert.equal(new Set(ids).size, ids.length, "item ids are unique");
  assert.equal(PRIMARY_NAV.super_admin!.find((i) => i.id === "admin-programmes")?.labelKey, "adminProgrammes");
  assert.equal(PRIMARY_NAV.super_admin!.find((i) => i.id === "programmes")?.href, "/observation");
  assert.ok(!PRIMARY_TABS.super_admin!.some((t) => t.href === "/admin/programmes"), "the phone's four destinations are full: Programmes is under More");
  for (const role of ["super_admin", "programme_admin"] as const) {
    assert.ok(NAV_BY_ROLE[role].flatMap((s) => s.items).some((i) => i.id === "admin-programmes" && i.href === "/admin/programmes"), `${role}: in the menu`);
    for (const locale of SUPPORTED_LOCALES) {
      const nav = loadMessages(locale).nav as Strings;
      resetRequest();
      request.locale = locale;
      const shown = links(await render(h(Sidebar, { role })));
      assert.equal(shown.find((l) => l.href === "/admin/programmes")?.label, nav.adminProgrammes, `${role}/${locale}: the sidebar`);
      assert.equal(shown.find((l) => l.href === "/admin/programmes")?.anchor, "nav-admin-programmes");
      if (locale !== "en") assert.notEqual(nav.adminProgrammes, en.adminProgrammes, `${locale}: translated`);
      const menu = await menuAs(role, locale);
      assert.ok(openingTags(menu, "a").some((t) => attr(t, "href") === "/admin/programmes"), `${role}/${locale}: /menu lists it`);
      assert.ok(menu.includes(nav.adminProgrammes!), `${role}/${locale}: /menu names it`);
      if (role === "super_admin") assert.ok(!links(await render(h(BottomTabs, { role }))).some((l) => l.href === "/admin/programmes"));
    }
  }
});

test("the sidebar's subtitle names RTT, except for a member with no live RTT role who is a participant or holds a role in another programme", async () => {
  const { Sidebar } = await import("../../apps/web/src/components/nav/Sidebar.tsx");
  const subtitle = async (props: Record<string, unknown>) => {
    resetRequest();
    const html = await render(h(Sidebar, props as never));
    return html.replace(/<!-- -->/g, "").match(/letter-spacing:0\.12em[^>]*>([^<]*)</)?.[1];
  };
  assert.equal(await subtitle({ role: "member" }), "RTT · Member", "a member with no grant");
  assert.equal(await subtitle({ role: "member", programmes: true }), "Member", "an ASCEND participant");
  // `training`: a live role in some programme; `rtt`: one of them is RTT's (trainingContext).
  assert.equal(await subtitle({ role: "member", training: true }), "Member", "an ASCEND trainer or assistant, no RTT role");
  assert.equal(await subtitle({ role: "member", programmes: true, training: true }), "Member", "an ASCEND participant who is also ASCEND staff");
  assert.equal(await subtitle({ role: "member", training: true, rtt: true }), "RTT · Member", "an RTT trainer or volunteer");
  assert.equal(await subtitle({ role: "member", programmes: true, training: true, rtt: true }), "RTT · Member", "a participant who also holds an RTT role");
  assert.equal(await subtitle({ role: "teacher", programmes: true }), "RTT · Teacher", "a teacher stays as she was");
  assert.equal(await subtitle({ role: "teacher", training: true }), "RTT · Teacher", "a teacher who is ASCEND staff stays as she was");
  const roles = loadMessages("en").role as Strings;
  assert.equal(await subtitle({ role: "super_admin" }), `RTT · ${roles.super_admin}`);
  assert.equal(await subtitle({ role: "programme_admin" }), `RTT · ${roles.programme_admin}`);
});

test("teacher and super admin: the Inbox shows the unread count and Approvals the waiting count; none at zero", async () => {
  const { Sidebar } = await import("../../apps/web/src/components/nav/Sidebar.tsx");
  const { BottomTabs } = await import("../../apps/web/src/components/nav/BottomTabs.tsx");
  const badgeOf = (html: string, href: string) =>
    elements(html, "a").find((a) => attr(a.open, "href") === href)?.inner.match(/class="gml-nav-count"[^>]*>([^<]*)</)?.[1];
  const teacher = await render(h(Sidebar, { role: "teacher", unreadCount: 4 }));
  assert.equal(badgeOf(teacher, "/inbox"), "4");
  assert.equal(badgeOf(await render(h(Sidebar, { role: "teacher", unreadCount: 0 })), "/inbox"), undefined);
  // The sidebar's live counts are merged by applyNavCounts, keyed by item id
  // (executed against Postgres in approvals-badge.test.ts; this harness stubs
  // it). The redesigned Approvals item keeps the id that merge reads.
  const { PRIMARY_NAV } = await import("../../apps/web/src/config/nav.ts");
  assert.ok(PRIMARY_NAV.super_admin!.some((i) => i.id === "approvals" && i.href === "/approvals"));
  const tabs = await render(h(BottomTabs, { role: "super_admin", counts: { approvals: 7 } }));
  assert.equal(tabs.match(/data-testid="bottomtab-badge-approvals"[^>]*>([^<]*)</)?.[1], "7", "the Approvals tab carries the count");
  const none = await render(h(BottomTabs, { role: "super_admin", counts: { approvals: 0 } }));
  assert.ok(!none.includes("bottomtab-badge-approvals"), "and none at zero");
});

test("teacher and super admin: while the password must be changed, every destination is dimmed and says why", async () => {
  const { Sidebar } = await import("../../apps/web/src/components/nav/Sidebar.tsx");
  for (const role of ["teacher", "super_admin"] as const) {
    const html = await render(h(Sidebar, { role, locked: true }));
    assert.match(html, /id="nav-locked-note"[^>]*data-testid="nav-locked"/);
    const items = elements(html, "a").filter((a) => attr(a.open, "data-help-anchor"));
    assert.equal(items.length, DESIGN[role].sidebar.length);
    for (const a of items) {
      assert.equal(attr(a.open, "aria-disabled"), "true", `${role}: ${attr(a.open, "href")}`);
      assert.equal(attr(a.open, "aria-describedby"), "nav-locked-note");
      assert.match(attr(a.open, "style") ?? "", /opacity:0\.5/);
    }
  }
});

test("the sidebar names the role, and its brand mark is not a link", async () => {
  const { Sidebar } = await import("../../apps/web/src/components/nav/Sidebar.tsx");
  for (const role of ["teacher", "super_admin", "mentor"] as const) {
    const html = await render(h(Sidebar, { role }));
    assert.ok(html.includes((loadMessages("en").role as Strings)[role]), role);
    // Every link is a nav item (ActiveNavLink, with the pending hint).
    assert.equal((html.match(/class="nav-pending-hint"/g) ?? []).length, openingTags(html, "a").length, role);
  }
});

test("spec 174: My learning stands beside My programmes for a workbook enrolment, Workbook under Programmes for administrators, on both menus", async () => {
  const { navFor, sidebarFor, tabsFor, workspaceFor, activeNavIdFor, activeTabIdFor, NAV_BY_ROLE } = await import("../../apps/web/src/config/nav.ts");
  const hrefs = (role: "member" | "teacher", ctx: Record<string, boolean>) => navFor(role, ctx).flatMap((s) => s.items.map((i) => i.href));
  for (const role of ["member", "teacher"] as const) {
    const with_ = hrefs(role, { programmes: true, learning: true });
    assert.equal(with_.indexOf("/programmes/learn"), with_.indexOf("/programmes") + 1, `${role}: ${with_.join(" ")}`);
    assert.ok(!hrefs(role, { programmes: true }).includes("/programmes/learn"), `${role}: not without an enrolment`);
    assert.ok(sidebarFor(role, { learning: true })[0]!.items.some((i) => i.href === "/programmes/learn"), `${role}: sidebar`);
    assert.equal(activeNavIdFor(role, "/programmes/learn/M1/A1"), "my-learning", role);
  }
  const bar = (role: "member" | "teacher", ctx: Record<string, boolean>) => tabsFor(role, ctx).map((t) => t.id);
  assert.deepEqual(bar("member", { programmes: true, learning: true }), ["home", "inbox", "my-programmes", "my-learning", "menu"]);
  assert.equal(activeTabIdFor("member", "/programmes/learn", { programmes: true, learning: true }), "my-learning");
  // A redesigned bar is already five: My learning takes My programmes' place, which More still lists.
  const teacher = { programmes: true, learning: true };
  assert.deepEqual(bar("teacher", teacher), ["home", "teaching", "rtt", "inbox", "my-learning", "more"]);
  assert.equal(activeTabIdFor("teacher", "/programmes", teacher), "more");
  assert.equal(activeTabIdFor("teacher", "/programmes", { programmes: true }), "my-programmes");

  for (const role of ["super_admin", "programme_admin"] as const) {
    assert.ok(NAV_BY_ROLE[role].find((s) => s.section === "programme")!.items.some((i) => i.href === "/admin/programmes/workbook"), `${role}: the menu`);
  }
  assert.equal(activeNavIdFor("programme_admin", "/admin/programmes/workbook/media"), "admin-workbook");
  assert.deepEqual(workspaceFor("super_admin", "/admin/programmes/workbook")!.tabs.map((t) => t.href), ["/admin/programmes", "/admin/programmes/workbook"]);
  for (const locale of SUPPORTED_LOCALES) {
    const nav = loadMessages(locale).nav as Strings;
    for (const key of ["myLearning", "workbook"]) {
      assert.ok(nav[key], `${locale}: nav.${key}`);
      if (locale !== "en") assert.notEqual(nav[key], (loadMessages("en").nav as Strings)[key], `${locale}: nav.${key} translated`);
    }
    resetRequest();
    request.locale = locale;
    const side = links(await render(h((await import("../../apps/web/src/components/nav/Sidebar.tsx")).Sidebar, { role: "member", learning: true })));
    assert.equal(side.find((l) => l.href === "/programmes/learn")?.label, nav.myLearning, `${locale}: the sidebar`);
    const tabs = links(await render(h((await import("../../apps/web/src/components/nav/BottomTabs.tsx")).BottomTabs, { role: "member", learning: true })));
    assert.ok(tabs.some((l) => l.href === "/programmes/learn"), `${locale}: the tab bar`);
  }
});
