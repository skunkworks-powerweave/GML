// The presentational primitives the redesign builds pages from
// (components/ui: Stepper, Drawer, StatusChip, PageHeader, EmptyState,
// StatStrip). See _ui.ts.
//
// They hold no data and no strings of their own: every label is the
// caller's translated text, every figure the caller's server data. What they
// must get right is structure -- the accessible name and state a screen
// reader hears, the links a keyboard user can reach, and a layout that fits a
// 360px phone (_phone-layout.ts, the same check the page tests use).

import { test } from "node:test";
import assert from "node:assert/strict";
import { h, render, withAppRouter, openingTags, elements, attr } from "./_ui.js";
import { phoneLayoutIssues } from "./_phone-layout.js";

const ui = (name: string) => import(`../../apps/web/src/components/ui/${name}.tsx`);

test("StatusChip: every tone is a labelled chip, the label is the caller's text", async () => {
  const { StatusChip, chipClass } = await ui("StatusChip");
  const expected: Record<string, string> = {
    neutral: "chip",
    teal: "chip chip-indigo",
    green: "chip chip-lichen",
    amber: "chip chip-saffron",
    red: "chip chip-rust",
  };
  for (const [tone, cls] of Object.entries(expected)) {
    const html = await render(h(StatusChip, { tone, title: `t-${tone}` }, `label-${tone}`));
    const [span] = elements(html, "span");
    assert.equal(attr(span!.open, "class"), cls, `tone ${tone}`);
    assert.equal(attr(span!.open, "title"), `t-${tone}`);
    assert.equal(span!.text, `label-${tone}`, "status is never colour alone");
    assert.equal(chipClass(tone), cls);
  }
  const plain = await render(h(StatusChip, null, "x"));
  assert.equal(attr(openingTags(plain, "span")[0]!, "class"), "chip", "neutral is the default");
});

test("Stepper: an ordered list with a name, the current step marked, wrapping on a phone", async () => {
  const { Stepper } = await ui("Stepper");
  const steps = [
    { label: "s-plan", state: "done" },
    { label: "s-attendance", state: "skipped", hint: "s-not-needed" },
    { label: "s-video", state: "active" },
    { label: "s-approval", state: "todo" },
  ];
  const html = await render(h(Stepper, { steps, label: "stepper-name" }));
  const ol = openingTags(html, "ol");
  assert.equal(ol.length, 1);
  assert.equal(attr(ol[0]!, "aria-label"), "stepper-name");
  const items = elements(html, "li");
  assert.equal(items.length, 4);
  assert.deepEqual(items.map((i) => attr(i.open, "aria-current")), [null, null, "step", null], "only the current step is aria-current");
  assert.deepEqual(items.map((i) => attr(i.open, "class")), ["step done", "step", "step active", "step"]);
  for (const [i, s] of steps.entries()) assert.match(items[i]!.text, new RegExp(s.label));
  assert.match(items[1]!.text, /s-not-needed/, "a step's hint is rendered with it");
  assert.deepEqual(await phoneLayoutIssues(html), [], "four steps wrap on a 360px phone");
});

test("PageHeader: one h1 with the title; eyebrow, subtitle and actions only when given", async () => {
  const { PageHeader } = await ui("PageHeader");
  const full = await render(h(PageHeader, { eyebrow: "p-eyebrow", title: "p-title", subtitle: "p-sub", actions: h("a", { href: "/x", className: "btn" }, "p-act") }));
  const h1 = elements(full, "h1");
  assert.equal(h1.length, 1);
  assert.equal(h1[0]!.text, "p-title");
  assert.match(full, /p-eyebrow/);
  assert.match(full, /p-sub/);
  assert.equal(attr(openingTags(full, "a")[0]!, "href"), "/x");
  assert.match(attr(openingTags(full, "div")[0]!, "class") ?? "", /\bpage-header\b/, "the page gutter comes from .page-header");
  assert.deepEqual(await phoneLayoutIssues(full), []);
  const bare = await render(h(PageHeader, { title: "only" }));
  assert.doesNotMatch(bare, /<p\b/);
  assert.doesNotMatch(bare, /class="label"/);
});

test("EmptyState: a status region with its title, help and action", async () => {
  const { EmptyState } = await ui("EmptyState");
  const html = await render(h(EmptyState, { title: "e-title", body: "e-body", action: h("a", { href: "/new" }, "e-act") }));
  const [root] = openingTags(html, "div");
  assert.equal(attr(root!, "role"), "status");
  assert.match(html, /e-title/);
  assert.match(html, /e-body/);
  assert.equal(attr(openingTags(html, "a")[0]!, "href"), "/new");
  assert.equal(attr(openingTags(html, "svg")[0]!, "aria-hidden"), "true", "the icon is decoration");
});

test("StatStrip: a named list of figures; linked tiles go where asked; fits a phone", async () => {
  const { StatStrip } = await ui("StatStrip");
  const items = [
    { label: "k-classes", value: 12, href: "/teaching/classes" },
    { label: "k-students", value: 248 },
    { label: "k-waiting", value: 3, hint: "k-hint", tone: "attention" },
  ];
  const html = await render(withAppRouter(h(StatStrip, { items, label: "strip-name" })));
  assert.equal(attr(openingTags(html, "ul")[0]!, "aria-label"), "strip-name");
  const li = elements(html, "li");
  assert.equal(li.length, 3);
  const links = openingTags(html, "a");
  assert.equal(links.length, 1, "only a tile with an href is a link");
  assert.equal(attr(links[0]!, "href"), "/teaching/classes");
  assert.match(li[0]!.text, /k-classes[\s\S]*12/);
  assert.match(li[2]!.text, /k-hint/);
  assert.deepEqual(await phoneLayoutIssues(html), []);
});

test("Drawer: a named dialog; closing is a link back; the backdrop is not a second tab stop", async () => {
  const { Drawer } = await ui("Drawer");
  const html = await render(
    withAppRouter(h(Drawer, { id: "edit", title: "d-title", closeHref: "/admin/data/schools", closeLabel: "d-close", footer: h("button", { type: "submit" }, "d-save") }, h("p", null, "d-body"))),
  );
  const [dialog] = openingTags(html, "section");
  assert.equal(attr(dialog!, "role"), "dialog");
  const labelledBy = attr(dialog!, "aria-labelledby");
  const [h2] = openingTags(html, "h2");
  assert.equal(attr(h2!, "id"), labelledBy, "the dialog is named by its title");
  assert.match(html, /d-title/);
  assert.match(html, /d-body/);
  assert.match(html, /d-save/);
  const links = openingTags(html, "a");
  assert.equal(links.length, 2);
  for (const a of links) assert.equal(attr(a, "href"), "/admin/data/schools");
  const backdrop = links.find((a) => /gml-drawer-backdrop/.test(attr(a, "class") ?? ""))!;
  assert.equal(attr(backdrop, "aria-hidden"), "true");
  assert.equal(attr(backdrop, "tabindex"), "-1");
  const close = links.find((a) => /gml-drawer-close/.test(attr(a, "class") ?? ""))!;
  assert.equal(attr(close, "aria-label"), "d-close", "the icon-only close link has a name");
});
