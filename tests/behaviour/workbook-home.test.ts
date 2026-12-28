// Where a participant meets her workbook outside its own pages (spec 174, WP 2.4): the menu entry, the card on
// Home and on /programmes, the to-do that opens the activity, and My record. The real pages against Postgres.
// All text is invented.

import { stubSupabaseServer, request, resetRequest, render, withAppRouter, decodeEntities, openingTags, attr, elements } from "./_ui.js";
import { signIn, outcome, closeAppDb, type TestUser } from "./_server-actions.js";
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { Client } from "pg";
import { needsDatabase, withClient } from "./_harness.js";
import { appDb } from "./_review-world.js";
import { daysFromNow, definition, workbookWorld, type Person } from "./_workbook-world.js";

stubSupabaseServer();
const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});
beforeEach(() => {
  resetRequest();
  signIn(null);
});

const APP = "../../apps/web/src/app/(authenticated)";
type World = Awaited<ReturnType<typeof workbookWorld>>;
const inWorld = (label: string, body: (x: World, c: Client) => Promise<void>) =>
  withClient(async (c) => {
    const x = await workbookWorld(c, label);
    try {
      await body(x, c);
    } finally {
      await x.finish();
    }
  });

const member = (p: Person): TestUser => ({ id: p.user, role: "member" });
const text = (h: string) => decodeEntities(h.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
async function page(who: TestUser, path: string, props: Record<string, unknown> = {}) {
  resetRequest();
  signIn(who);
  const r = await outcome(async () => render(withAppRouter(await (await import(`${APP}/${path}/page.tsx`)).default(props))));
  assert.equal(r.kind, "returned", JSON.stringify(r));
  return String((r as { value: unknown }).value);
}
const home = (who: TestUser) => page(who, "dashboard", { searchParams: Promise.resolve({}) });
const mine = (who: TestUser) => page(who, "programmes");
const links = (h: string) => openingTags(h, "a").map((t) => attr(t, "href") ?? "");
/** The workbook card of a page, or undefined. */
const card = (h: string) => elements(h, "section").find((s) => attr(s.open, "data-workbook-card") !== null)?.inner;
const codeOf = async (c: Client, moduleId: string) => (await c.query(`SELECT code FROM workbook_modules WHERE id = $1`, [moduleId])).rows[0].code as string;
const href = (module: string, activity: string, p: Person) => `/programmes/learn/${module}/${activity}?enrolment=${p.enrolment}`;

test("the menu names My learning beside My programmes only for a login with an ASCEND enrolment", { skip }, async () => {
  await inWorld("wbmenu", async (x) => {
    const tashi = await x.person("Tashi", { cohortId: x.cohort });
    const padma = await x.person("Padma", { enrol: false });
    const menu = (who: TestUser) => page(who, "menu");

    const withIt = links(await menu(member(tashi)));
    assert.equal(withIt.indexOf("/programmes/learn"), withIt.indexOf("/programmes") + 1, withIt.join(" "));
    const without = links(await menu(member(padma)));
    assert.ok(without.includes("/programmes") && !without.includes("/programmes/learn"), without.join(" "));
    request.cookies["gml-device"] = "desktop";
    signIn(member(tashi));
    const { default: Layout } = await import("../../apps/web/src/app/(authenticated)/layout.tsx");
    assert.ok(links(await render(withAppRouter(await Layout({ children: null })))).includes("/programmes/learn"), "the sidebar");
  });
});

test("Home and /programmes carry one card: the next activity, its due date and Continue; nothing for a login without a workbook", { skip }, async () => {
  await inWorld("wbcard", async (x, c) => {
    const tashi = await x.person("Tashi", { cohortId: x.cohort });
    const activity = await x.activity("submit");
    const version = await x.version(activity, { definition: definition([], "Invented card activity") });
    await x.release(activity, version, "submit", { dueOn: daysFromNow(10).slice(0, 10) });
    const to = href(await codeOf(c, x.module), "A1", tashi);

    for (const h of [await home(member(tashi)), await mine(member(tashi))]) {
      const inner = card(h);
      assert.ok(inner, "the card");
      assert.equal(elements(h, "section").filter((s) => attr(s.open, "data-workbook-card") !== null).length, 1);
      assert.match(text(inner!), /Invented card activity/);
      assert.match(text(inner!), /Required/);
      assert.match(text(inner!), /Due /);
      const button = elements(inner!, "a").find((a) => text(a.inner) === "Continue");
      assert.equal(decodeEntities(attr(button!.open, "href") ?? ""), to);
      assert.match(attr(button!.open, "style") ?? "", /min-height:44px/);
    }

    // Done: the card says so and keeps the way in.
    const w = { activity, version, cohort: x.cohort, policy: "submit" as const, ...(await c.query(`SELECT id AS release, assignment_id AS assignment FROM workbook_releases WHERE activity_id = $1`, [activity])).rows[0] };
    await x.start(tashi, w);
    await x.submit(tashi, await x.draft(tashi, w));
    const done = card(await home(member(tashi)))!;
    assert.match(text(done), /All released activities done/);
    assert.ok(links(done).includes("/programmes/learn"));

    const other = await x.person("Dolma", { cohortId: await x.newCohort("empty") });
    assert.match(text(card(await home(member(other)))!), /Your workbook will appear here when it opens/);
    const padma = await x.person("Padma", { enrol: false });
    for (const h of [await home(member(padma)), await mine(member(padma))]) assert.equal(card(h), undefined);
  });
});

test("Home's workbook task opens its activity, and an optional one says so", { skip }, async () => {
  await inWorld("wbtodo", async (x, c) => {
    const tashi = await x.person("Tashi", { cohortId: x.cohort });
    const needed = await x.workbook("submit");
    const spare = await x.workbook("submit", { required: false });
    const module = await codeOf(c, x.module);

    const h = await home(member(tashi));
    const rows = elements(h, "a").map((a) => ({ to: decodeEntities(attr(a.open, "href") ?? ""), says: text(a.inner) }));
    const row = (code: string) => rows.find((r) => r.to === href(module, code, tashi) && /task/i.test(r.says));
    assert.ok(needed && spare);
    assert.ok(row("A1") && !/optional/i.test(row("A1")!.says), JSON.stringify(rows));
    assert.match(row("A2")?.says ?? "", /^Optional/);
  });
});

test("My record lists the activities she finished, with the date and the version, and opens her own work; no one else's", { skip }, async () => {
  await inWorld("wbrecord", async (x, c) => {
    const tashi = await x.person("Tashi", { cohortId: x.cohort });
    const padma = await x.person("Padma", { cohortId: x.cohort });
    const first = await x.activity("submit");
    await x.version(first, { definition: definition([], "Invented old wording") });
    const version = await x.version(first, { definition: definition([], "Invented finished activity") });
    const released = await x.release(first, version, "submit");
    const open = await x.workbook("submit");
    const w = { activity: first, version, cohort: x.cohort, policy: "submit" as const, ...released };
    await x.start(tashi, w);
    await x.submit(tashi, await x.draft(tashi, w));
    await x.start(tashi, open);
    const module = await codeOf(c, x.module);

    const { myRecord } = await import("../../apps/web/src/lib/learning/record.ts");
    const rec = await myRecord(appDb(), { id: tashi.user, role: "member" });
    assert.deepEqual(rec.workbook.map((r) => [r.activityId, r.versionNo, r.href]), [[first, 2, href(module, "A1", tashi)]]);
    assert.ok(rec.workbook[0]!.date instanceof Date);
    assert.deepEqual((await myRecord(appDb(), { id: padma.user, role: "member" })).workbook, []);

    const h = await page(member(tashi), "record");
    const section = elements(h, "section").find((s) => attr(s.open, "data-section") === "workbook")!.inner;
    assert.match(text(section), /Invented finished activity/);
    assert.match(text(section), /Version 2/);
    assert.ok(links(section).map(decodeEntities).includes(href(module, "A1", tashi)));
    assert.ok(!text(section).includes("Invented answer"), "titles only, no answers");
  });
});
