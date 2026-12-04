// The tab row under the header (components/ui/WorkspaceTabs): the pages of the
// destination the user is in, for the two roles whose menu the Goldenmile
// design cut down (teacher, super admin). See _ui.ts.
//
// It follows the URL (a client island: the layout that renders the shell does
// not re-render on client navigation), so each case sets the pathname.

import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { h, render, request, resetRequest, withIntl, elements, openingTags, attr } from "./_ui.js";
import { loadMessages, SUPPORTED_LOCALES } from "../../apps/web/src/i18n/config.ts";

beforeEach(() => resetRequest());

type Strings = Record<string, string>;

const { PathnameContext } = createRequire(new URL("../../apps/web/package.json", import.meta.url))(
  "next/dist/shared/lib/hooks-client-context.shared-runtime",
) as { PathnameContext: import("react").Context<string | null> };

async function tabsAt(role: string, pathname: string | null, locale: (typeof SUPPORTED_LOCALES)[number] = "en"): Promise<string> {
  const { WorkspaceTabs } = await import("../../apps/web/src/components/ui/WorkspaceTabs.tsx");
  resetRequest();
  request.locale = locale;
  return render(await withIntl(h(PathnameContext.Provider, { value: pathname }, h(WorkspaceTabs, { role })), locale));
}

/** A dotted message key's value ("crumb.classes"). */
const message = (locale: (typeof SUPPORTED_LOCALES)[number], key: string) =>
  key.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], loadMessages(locale)) as string;

test("on a My Teaching page: a named row of her teaching pages, the current one marked", async () => {
  const { WORKSPACE_TABS } = await import("../../apps/web/src/config/nav.ts");
  for (const locale of SUPPORTED_LOCALES) {
    const html = await tabsAt("teacher", "/teaching/marks/abc", locale);
    const nav = openingTags(html, "nav");
    assert.equal(nav.length, 1);
    assert.equal(attr(nav[0]!, "aria-label"), (loadMessages(locale).nav as Strings).myTeaching, `${locale}: the row is named after the destination`);
    const tabs = elements(html, "a");
    assert.deepEqual(tabs.map((a) => attr(a.open, "href")), WORKSPACE_TABS.teacher!.teaching!.map((t) => t.href));
    assert.deepEqual(tabs.map((a) => a.text.replace(/&amp;/g, "&")), WORKSPACE_TABS.teacher!.teaching!.map((t) => message(locale, t.labelKey)), `${locale}: labels`);
    assert.deepEqual(tabs.filter((a) => attr(a.open, "aria-current") === "page").map((a) => attr(a.open, "href")), ["/teaching/marks"]);
  }
});

test("the longest match is the current tab: /rtt/progress is Progress, not My phase", async () => {
  const html = await tabsAt("teacher", "/rtt/progress");
  assert.deepEqual(elements(html, "a").filter((a) => attr(a.open, "aria-current") === "page").map((a) => attr(a.open, "href")), ["/rtt/progress"]);
  const phase = await tabsAt("teacher", "/rtt/subject/abc");
  assert.deepEqual(elements(phase, "a").filter((a) => attr(a.open, "aria-current") === "page").map((a) => attr(a.open, "href")), ["/rtt"]);
});

test("a super admin on a People & Accounts page sees its tabs; on a table under Management, Management's", async () => {
  const people = await tabsAt("super_admin", "/admin/data/teachers");
  assert.deepEqual(elements(people, "a").map((a) => attr(a.open, "href")), ["/admin/users", "/admin/data/teachers", "/admin/data/mentors", "/admin/data/mentor-pairings"]);
  assert.equal(elements(people, "a").find((a) => attr(a.open, "aria-current") === "page")?.text, "Teachers");
  assert.equal(elements(people, "a")[0]!.text, "Login accounts");
  const management = await tabsAt("super_admin", "/admin/audit");
  assert.deepEqual(elements(management, "a").map((a) => attr(a.open, "href")), ["/admin", "/admin/audit", "/admin/gates"]);
});

test("no row where there is nothing to switch between, for other roles, or without a path", async () => {
  for (const [role, path] of [
    ["teacher", "/dashboard"],
    ["teacher", "/inbox"],
    ["teacher", "/observation/abc"],
    ["super_admin", "/approvals"],
    ["mentor", "/teaching/classes"],
    ["programme_admin", "/admin/data/teachers"],
    ["observer", "/rtt"],
    ["teacher", null],
  ] as const) {
    assert.doesNotMatch(await tabsAt(role, path), /<nav\b/, `${role} at ${path}`);
  }
});

test("every workspace tab's label key exists in all three languages, translated", async () => {
  const { WORKSPACE_TABS } = await import("../../apps/web/src/config/nav.ts");
  for (const groups of Object.values(WORKSPACE_TABS)) {
    for (const tab of Object.values(groups ?? {}).flat()) {
      for (const locale of SUPPORTED_LOCALES) {
        assert.equal(typeof message(locale, tab.labelKey), "string", `${locale}: ${tab.labelKey}`);
      }
      assert.notEqual(message("hi", tab.labelKey), message("en", tab.labelKey), `hi: ${tab.labelKey} is English`);
      assert.notEqual(message("bo", tab.labelKey), message("en", tab.labelKey), `bo: ${tab.labelKey} is English`);
    }
  }
});
