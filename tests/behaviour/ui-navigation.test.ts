// Can a user reach it, and does assistive tech know where she is? The mobile
// tab bar, the sidebar landmarks and the skip link, rendered for real. See _ui.ts.

import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { h, render, request, resetRequest, withAppRouter, withIntl, openingTags, elements, attr, SRC_DIR } from "./_ui.js";
import { loadMessages } from "../../apps/web/src/i18n/config.ts";

beforeEach(() => resetRequest());

const USER = { id: "u1", name: "Tsering Dolma", email: "t@example.org", role: "teacher" as const };

// ── Defect D6: /uploads reachable on a phone ─────────────────────────────────

// The Goldenmile navigation (2026-10) gives a teacher's phone five tabs: Home,
// Teaching, RTT, Inbox, More. /uploads moved with it: it is listed under More
// (/menu), and it is a tab of My Teaching's tab row. Both are checked here, in
// her language; TABS_BY_ROLE, the legacy bar, still carries it.

/** /menu as `role` sees it, in `locale` (the page reads the session). */
async function menuPage(role: "teacher" | "super_admin", locale: "en" | "hi" | "bo"): Promise<string> {
  (globalThis as Record<string, unknown>).__gmlTestSession = {
    user: { id: "00000000-0000-4000-8000-000000000001", email: "t@example.test", name: "Teacher", image: null, role },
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

/** Render `child` with usePathname() answering `pathname`. */
async function atPath(pathname: string, child: unknown): Promise<unknown> {
  const { createRequire } = await import("node:module");
  const { PathnameContext } = createRequire(new URL("../../apps/web/package.json", import.meta.url))(
    "next/dist/shared/lib/hooks-client-context.shared-runtime",
  ) as { PathnameContext: import("react").Context<string | null> };
  return h(PathnameContext.Provider, { value: pathname }, child as never);
}

test("D6: a teacher reaches /uploads on a phone -- through More, and My Teaching's tabs -- labelled in her language", async () => {
  const { TABS_BY_ROLE } = await import("../../apps/web/src/config/nav.ts");
  assert.ok(TABS_BY_ROLE.teacher.some((t) => t.href === "/uploads"), "the legacy teacher tab bar still carries it");
  const { BottomTabs } = await import("../../apps/web/src/components/nav/BottomTabs.tsx");
  const { WorkspaceTabs } = await import("../../apps/web/src/components/ui/WorkspaceTabs.tsx");
  for (const locale of ["en", "hi", "bo"] as const) {
    const nav = loadMessages(locale).nav as Record<string, string>;
    resetRequest();
    request.locale = locale;
    const html = await render(h(BottomTabs, { role: "teacher" }));
    const more = elements(html, "a").find((a) => attr(a.open, "href") === "/menu");
    assert.ok(more, `${locale}: the More tab must render`);
    assert.equal(more.text, nav.more, `${locale}: the More tab's label comes from nav.more`);
    const menu = elements(await menuPage("teacher", locale), "a").find((a) => attr(a.open, "href") === "/uploads");
    assert.ok(menu, `${locale}: More (/menu) must list the uploads page`);
    assert.ok(menu.text.includes(nav.uploads), `${locale}: under its nav.uploads label, not an English literal`);
    resetRequest();
    request.locale = locale;
    const tabs = await render(await withIntl(await atPath("/teaching/classes", h(WorkspaceTabs, { role: "teacher" })), locale));
    const tab = elements(tabs, "a").find((a) => attr(a.open, "href") === "/uploads");
    assert.ok(tab, `${locale}: My Teaching's tab row links the uploads page`);
    assert.equal(tab.text, nav.uploads, `${locale}: labelled nav.uploads`);
  }
});

test("D6: the rendered mobile shell for a teacher links to More, and on a My Teaching page to /uploads", async () => {
  const { MobileShell } = await import("../../apps/web/src/components/shells/MobileShell.tsx");
  const html = await render(withAppRouter(h(MobileShell, { user: USER }, h("p", null, "x"))));
  assert.ok(openingTags(html, "a").some((t) => attr(t, "href") === "/menu"));
  const onTeaching = await render(withAppRouter(await atPath("/teaching/marks", h(MobileShell, { user: USER }, h("p", null, "x")))));
  assert.ok(openingTags(onTeaching, "a").some((t) => attr(t, "href") === "/uploads"));
});

// ── Defect D7: landmarks, current page, skip link ────────────────────────────

test("D7: the mobile tab bar is a named landmark and marks the current tab", async () => {
  const { BottomTabs } = await import("../../apps/web/src/components/nav/BottomTabs.tsx");
  for (const locale of ["en", "hi"] as const) {
    resetRequest();
    request.locale = locale;
    const html = await render(h(BottomTabs, { role: "teacher", activeTab: "home" }));
    const nav = openingTags(html, "nav")[0];
    assert.equal(attr(nav, "aria-label"), (loadMessages(locale).nav as Record<string, string>).primary, `${locale}: the tab bar must be named, in the user's language`);
    const links = openingTags(html, "a");
    const current = links.filter((t) => attr(t, "aria-current") === "page");
    assert.equal(current.length, 1, "exactly one tab is the current page");
    assert.equal(attr(current[0], "href"), "/dashboard");
  }
});

test("D7: each sidebar section is a distinctly named landmark and the active item is aria-current", async () => {
  const { Sidebar } = await import("../../apps/web/src/components/nav/Sidebar.tsx");
  // A sectioned menu (NAV_BY_ROLE) and the redesigned one-list menu.
  for (const [role, minSections] of [["programme_admin", 4], ["super_admin", 1]] as const) {
    const html = await render(h(Sidebar, { role, activeId: "dashboard" }));
    const navs = openingTags(html, "nav");
    assert.ok(navs.length >= minSections, `${role} has ${minSections === 1 ? "a named list" : "several sections"}`);
    const names = navs.map((t) => attr(t, "aria-label"));
    assert.ok(names.every((n) => n && n.length > 0), `${role}: every <nav> must be named, got ${JSON.stringify(names)}`);
    assert.equal(new Set(names).size, names.length, `${role}: sibling navigation landmarks must not share a name`);
    const current = openingTags(html, "a").filter((t) => attr(t, "aria-current") === "page");
    assert.equal(current.length, 1, role);
    assert.equal(attr(current[0], "href"), "/dashboard", role);
  }
});


test("D7: the desktop shell's first focusable element skips to the main content", async () => {
  const { DesktopShell } = await import("../../apps/web/src/components/shells/DesktopShell.tsx");
  const html = await render(withAppRouter(await withIntl(h(DesktopShell, { user: USER, locale: "en" }, h("p", null, "page body")), "en")));
  const firstFocusable = html.match(/<(a|button|input|select|textarea)\b[^>]*>/)![0];
  assert.equal(attr(firstFocusable, "href"), "#main-content", "a keyboard user must be able to skip the sidebar's links");
  assert.match(attr(firstFocusable, "class") ?? "", /\bskip-link\b/);
  const main = openingTags(html, "main")[0];
  assert.equal(attr(main, "id"), "main-content", "the skip link must have somewhere to land");
  assert.equal(attr(main, "tabindex"), "-1", "the landing target must accept focus so the next Tab starts inside it");
  const css = readFileSync(join(SRC_DIR, "app", "globals.css"), "utf8");
  assert.match(css, /\.skip-link:focus/, "the skip link must become visible, with its own focus style, when focused");
});

test("D7: the mobile shell's main content is a skip target too", async () => {
  const { MobileShell } = await import("../../apps/web/src/components/shells/MobileShell.tsx");
  const html = await render(withAppRouter(h(MobileShell, { user: USER }, h("p", null, "page body"))));
  const main = openingTags(html, "main")[0];
  assert.equal(attr(main, "id"), "main-content");
  const firstFocusable = html.match(/<(a|button|input|select|textarea)\b[^>]*>/)![0];
  assert.equal(attr(firstFocusable, "href"), "#main-content");
});

// ── F136: the connection status on a phone ───────────────────────────────────
//
// NetworkStatus ("Offline — not saving") was mounted only in the desktop
// Sidebar. A phone gets MobileShell, which had no indicator of any kind, so
// the phone-heavy, 2G-bound audience it was built for never saw it: a teacher
// filling a form learnt the server was unreachable only when a save failed.

test("F136: the phone shell shows the connection status in its header, translated", async () => {
  const { MobileShell } = await import("../../apps/web/src/components/shells/MobileShell.tsx");
  request.locale = "hi";
  const html = await render(withAppRouter(await withIntl(h(MobileShell, { user: USER }, h("p", null, "x")), "hi")));
  const header = html.slice(html.indexOf("<header"), html.indexOf("</header>"));
  const tags = openingTags(header, "div").filter((t) => attr(t, "data-testid") === "network-status");
  assert.equal(tags.length, 1, "the sticky header carries the indicator, so it stays in view while scrolling");
  const [tag] = tags;
  assert.equal(attr(tag, "role"), "status");
  assert.equal(attr(tag, "aria-live"), "polite");
  assert.equal(attr(tag, "data-status"), "checking", "server-rendered as checking, as on desktop");
  assert.equal(attr(tag, "title"), (loadMessages("hi").status as Record<string, string>).checkingHint);
  assert.equal(openingTags(html, "div").filter((t) => attr(t, "data-testid") === "network-status").length, 1, "once per page");
});

test("F136: the desktop sidebar keeps exactly one indicator", async () => {
  const { Sidebar } = await import("../../apps/web/src/components/nav/Sidebar.tsx");
  const html = await render(h(Sidebar, { role: "teacher" }));
  assert.equal(openingTags(html, "div").filter((t) => attr(t, "data-testid") === "network-status").length, 1);
});

// ── F137: the name in the topbar ─────────────────────────────────────────────
//
// On desktop the user pill -- initials, name, role -- WAS the sign-out submit
// button, with no menu and no confirmation: clicking your own name, which is
// how people look for their profile, ended the session (live: 303 to /login,
// auth cookie cleared). Its accessible name was the name itself, so a
// screen-reader user heard nothing about signing out either. The phone
// header already split the two: the avatar links to /settings, and a
// separate, labelled button signs out.

test("F137: your name in the topbar links to your settings; signing out is its own labelled button", async () => {
  const { Topbar } = await import("../../apps/web/src/components/nav/Topbar.tsx");
  for (const locale of ["en", "hi", "bo"] as const) {
    resetRequest();
    request.locale = locale;
    const html = await render(withAppRouter(await withIntl(h(Topbar, { user: USER, locale }), locale)));
    const signOut = elements(html, "button").filter((b) => attr(b.open, "data-testid") === "signout-button");
    assert.equal(signOut.length, 1);
    const action = loadMessages(locale).action as Record<string, string>;
    assert.equal(signOut[0].text.trim(), action.signOut, `${locale}: the sign-out button says what it does`);
    assert.ok(!signOut[0].text.includes(USER.name), `${locale}: the name is not part of the sign-out button`);
    const pill = elements(html, "a").find((a) => attr(a.open, "data-testid") === "topbar-settings-link");
    assert.ok(pill, `${locale}: the user pill must be a link`);
    assert.equal(attr(pill.open, "href"), "/settings");
    assert.ok(pill.text.includes(USER.name), `${locale}: and it is the one that shows the name`);
  }
});

// ── FR-29: the highlight follows client navigation ───────────────────────────

test("FR-29: the sidebar and the tab bar mark the page the browser is on, not the one first loaded", async () => {
  // The layout computed the active item once, from the hard-loaded URL, and a
  // layout does not re-render on client navigation: after one click the
  // highlight and aria-current named the previous page. The links read the
  // live pathname now; the layout's answer ("dashboard", "home") is stale here.
  const { createRequire } = await import("node:module");
  const { PathnameContext } = createRequire(new URL("../../apps/web/package.json", import.meta.url))(
    "next/dist/shared/lib/hooks-client-context.shared-runtime",
  ) as { PathnameContext: import("react").Context<string | null> };
  const at = (pathname: string, child: unknown) => h(PathnameContext.Provider, { value: pathname }, child as never);
  const current = (html: string) =>
    openingTags(html, "a").filter((t) => attr(t, "aria-current") === "page").map((t) => attr(t, "href"));

  const { Sidebar } = await import("../../apps/web/src/components/nav/Sidebar.tsx");
  const side = await render(at("/admin/users/abc", await Sidebar({ role: "super_admin", activeId: "dashboard" })));
  assert.deepEqual(current(side), ["/admin/users"]);

  const { BottomTabs } = await import("../../apps/web/src/components/nav/BottomTabs.tsx");
  // A role with an Observation tab (the legacy bar).
  const tabs = await render(at("/observation/abc", await BottomTabs({ role: "mentor", activeTab: "home" })));
  assert.deepEqual(current(tabs), ["/observation"]);
  // The redesigned teacher bar: a My Teaching page is the Teaching tab, and a
  // page without a tab of its own is More, never an unrelated tab.
  const teaching = await render(at("/teaching/classes", await BottomTabs({ role: "teacher", activeTab: "home" })));
  assert.deepEqual(current(teaching), ["/teaching"]);
  const observation = await render(at("/observation/abc", await BottomTabs({ role: "teacher", activeTab: "home" })));
  assert.deepEqual(current(observation), ["/menu"]);
  // And the redesigned sidebar follows too: a People & Accounts tab page.
  const people = await render(at("/admin/data/teachers", await Sidebar({ role: "super_admin", activeId: "dashboard" })));
  assert.deepEqual(current(people), ["/admin/users"]);
});

// ── FR-28: every destination is reachable on a phone ─────────────────────────

test("FR-28: every role's tab bar ends in Menu, and Menu lists the role's whole navigation", async () => {
  // A phone has no sidebar: a mentee could not reach her pairing or her forms,
  // a mentor the review queue, anyone Forms & quizzes -- except by URL.
  const { TABS_BY_ROLE, NAV_BY_ROLE } = await import("../../apps/web/src/config/nav.ts");
  for (const [role, tabs] of Object.entries(TABS_BY_ROLE)) {
    assert.equal(tabs.at(-1)?.href, "/menu", `${role}: the last tab is Menu`);
    assert.ok(tabs.length <= 6, `${role}: ${tabs.length} tabs do not fit a 360px phone`);
  }
  // The redesigned bars: exactly the design's five tabs, More (/menu) last.
  const { PRIMARY_TABS } = await import("../../apps/web/src/config/nav.ts");
  for (const role of ["teacher", "super_admin"] as const) {
    const tabs = PRIMARY_TABS[role]!;
    assert.equal(tabs.length, 5, `${role}: five tabs`);
    assert.equal(tabs.at(-1)?.href, "/menu", `${role}: the last tab is More`);
  }
  const teacherHrefs = NAV_BY_ROLE.teacher.flatMap((s) => s.items.map((i) => i.href));
  for (const href of ["/mentorship", "/forms", "/repo"]) assert.ok(teacherHrefs.includes(href), `teacher nav lacks ${href}`);

  (globalThis as Record<string, unknown>).__gmlTestSession = {
    user: { id: "00000000-0000-4000-8000-000000000001", email: "t@example.test", name: "Teacher", image: null, role: "teacher" },
  };
  try {
    const { default: MenuPage } = await import("../../apps/web/src/app/(authenticated)/menu/page.tsx");
    for (const locale of ["en", "hi"] as const) {
      resetRequest();
      request.locale = locale;
      const html = await render(await MenuPage());
      const hrefs = openingTags(html, "a").map((t) => attr(t, "href"));
      assert.deepEqual(hrefs, teacherHrefs, `${locale}: /menu lists exactly the teacher's navigation`);
      const nav = loadMessages(locale).nav as Record<string, string>;
      const text = html.replace(/&amp;/g, "&");
      assert.ok(text.includes(nav.mentorship) && text.includes(nav.forms), `${locale}: labels in the reader's language`);
    }
  } finally {
    delete (globalThis as Record<string, unknown>).__gmlTestSession;
  }
});

// ── FR-31, revised: tap feedback without a route-level loading boundary ──────

test("every nav link shows a pending dot while its page loads, and no loading.tsx wraps the signed-in pages", async () => {
  // app/(authenticated)/loading.tsx gave a tap on a slow link feedback, but
  // its Suspense boundary left a server action that returns to the same page
  // pending for good: a note or a commitment saved while its button said
  // "Saving…" and the page never showed it. Found in UAT; reproduced on 4 of
  // 4 tries with the file and 0 of 4 without it.
  const { existsSync } = await import("node:fs");
  assert.equal(existsSync(join(SRC_DIR, "app", "(authenticated)", "loading.tsx")), false, "a route-level loading.tsx is back");

  const hints = (html: string) => (html.match(/class="nav-pending-hint" data-pending="false"/g) ?? []).length;
  const { Sidebar } = await import("../../apps/web/src/components/nav/Sidebar.tsx");
  const side = await render(h(Sidebar, { role: "mentor" }));
  assert.equal(hints(side), openingTags(side, "a").length, "every sidebar link carries the hint, idle at rest");
  const { BottomTabs } = await import("../../apps/web/src/components/nav/BottomTabs.tsx");
  const tabs = await render(h(BottomTabs, { role: "teacher" }));
  assert.equal(hints(tabs), openingTags(tabs, "a").length, "every tab carries the hint, idle at rest");
  const css = readFileSync(join(SRC_DIR, "app", "globals.css"), "utf8");
  assert.match(css, /\.nav-pending-hint\[data-pending="true"\]\s*\{[^}]*opacity:\s*1/, "the hint shows while pending");
});
