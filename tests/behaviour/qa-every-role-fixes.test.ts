// What playing every role through both programmes found (28 December 2026):
// a module's page in Hindi and Bhoti showed "[object Object]" for its task
// names, pages had two main areas and no name of their own in the browser tab,
// a quiz could be switched on only by editing JSON, and nothing said that a
// cohort has to be made first. The trail, the next lesson and the loader's
// film pages are in breadcrumbs, learning-progress and workbook-loader.

import { stubSupabaseServer, request, resetRequest, render, withAppRouter, decodeEntities, SRC_DIR } from "./_ui.js";
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { signIn, outcome, closeAppDb } from "./_server-actions.js";
import { needsDatabase, withClient } from "./_harness.js";
import { workbookWorld } from "./_workbook-world.js";
import { loadMessages } from "../../apps/web/src/i18n/config.ts";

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
async function page(path: string, params: Record<string, string> = {}): Promise<string> {
  const r = await outcome(async () => decodeEntities(String(await render(withAppRouter(await (await import(`${APP}/${path}/page.tsx`)).default({ params: Promise.resolve(params), searchParams: Promise.resolve({}) }))))));
  assert.equal(r.kind, "returned", JSON.stringify(r));
  return (r as { value: string }).value;
}

test("a module and its tasks are shown by name in every language", { skip }, async () => {
  await withClient(async (c) => {
    const x = await workbookWorld(c, "qa-names");
    try {
      signIn({ id: x.admin, role: "programme_admin" });
      for (const locale of ["en", "hi", "bo"] as const) {
        request.locale = locale;
        for (const html of [await page("admin/programmes/workbook/module/[moduleId]", { moduleId: x.module }), await page("admin/programmes/workbook")]) {
          assert.ok(!html.includes("[object Object]"), locale);
          assert.ok(html.includes(`Invented module ${x.t}`), locale);
        }
      }
    } finally {
      await x.finish();
    }
  });
});

test("where participants need a cohort, the page leads to the place where one is made", { skip }, async () => {
  await withClient(async (c) => {
    const x = await workbookWorld(c, "qa-cohort");
    try {
      signIn({ id: x.admin, role: "programme_admin" });
      assert.match(await page("admin/programmes"), /href="\/admin\/data\/cohorts"[^>]*>Make or change a cohort</);
    } finally {
      await x.finish();
    }
  });
});

test("every signed-in page has a name for the browser tab and leaves the main area to the frame", () => {
  const pages = (dir: string): string[] => [
    ...(existsSync(join(dir, "page.tsx")) ? [join(dir, "page.tsx")] : []),
    ...readdirSync(dir).filter((n) => statSync(join(dir, n)).isDirectory()).flatMap((n) => pages(join(dir, n))),
  ];
  const all = pages(join(SRC_DIR, "app", "(authenticated)"));
  assert.ok(all.length > 80, String(all.length));
  const wrong: string[] = [];
  for (const f of all) {
    const source = readFileSync(f, "utf8").replace(/^\s*(?:\/\/|\*|\/\*).*$/gm, "");
    if (!/export (?:const metadata|const generateMetadata|(?:async )?function generateMetadata|\{[^}]*\bgenerateMetadata\b)/.test(source)) wrong.push(`${f}: no name for the tab`);
    if (/<main[\s>]/.test(source)) wrong.push(`${f}: a second <main>`);
  }
  assert.deepEqual(wrong, []);
});

test("tab names come from the words of the trail, in the reader's language", async () => {
  const { tabName } = await import("../../apps/web/src/lib/tab-name.ts");
  for (const locale of ["en", "hi", "bo"] as const) {
    request.locale = locale;
    assert.equal((await tabName("quizzes")()).title, loadMessages(locale).crumb.quizzes);
  }
});

test("on a phone the bar with the page's name is not a second heading", () => {
  const source = readFileSync(join(SRC_DIR, "components", "shells", "MobileDetailFrame.tsx"), "utf8");
  assert.doesNotMatch(source, /^\s*<h1\b/m);
  assert.match(source, /<div\s+data-testid="mobile-detail-title"/);
});

test("no page writes a colour that a phone from before 2023 does not know", () => {
  // globals.css gets its fallback from the build; a style attribute does not. The sign-in header was white on white there.
  const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const f = join(dir, n); return statSync(f).isDirectory() ? files(f) : /\.tsx?$/.test(n) ? [f] : []; });
  const wrong = files(SRC_DIR).filter((f) => /\b(?:oklch|oklab|lch|lab|color-mix)\([\d.a-z]/.test(readFileSync(f, "utf8")));
  assert.deepEqual(wrong, []);
});
