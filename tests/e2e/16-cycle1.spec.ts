// Cycle 1 on its own local stack: two cohorts have the 13 tasks (7 + 4 + 2). One participant does them all.
// What a task asks is read from the content folder (E2E_CYCLE1, outside Git), never written down here.
//   E2E_BASE_URL=http://localhost:3232 E2E_ACCOUNTS=… E2E_ASCEND_ACCOUNTS=… E2E_CYCLE1=<content folder> \
//   E2E_CHANNEL=msedge npx playwright test -c playwright.cycle1.config.ts
// Repeat-safe: work that was sent in an earlier run is looked at, not sent again.
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { expectNoHorizontalOverflow } from "./support";
import { EN, faults, fresh, shot, signInAs } from "./workbook-support";

type Block = { id: string; type: string; label: { en: string }; rows?: { id: string }[]; columns?: { id: string }[] };
type Task = { code: string; donePolicy: "submit" | "confirm"; phase: string; required: boolean; definition: { title: { en: string }; parts: { blocks: Block[] }[] } };
const DIR = process.env.E2E_CYCLE1!;
const tasks = readdirSync(DIR).filter((f) => /^M\d-.*\.json$/.test(f)).sort().map((f) => JSON.parse(readFileSync(resolve(DIR, f), "utf8")) as Task).filter((t) => t.required);
const WHO = "noor";
/** Stands in every private box. No page of anybody else may ever contain it. */
export const MARK = "zebra-quartz-private";
const SENT = "Invented answer that a reviewer may read";

test.describe.configure({ mode: "serial" });

const box = (page: Page, id: string) => page.locator(`[id="wb-${id}"]`);
const saved = (page: Page) => expect(page.getByText(EN.client.saved, { exact: true })).toBeVisible();
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const pathOf = (t: Task) => `/programmes/learn/${t.code.split("-")[0]}/${t.code}`;

async function answer(page: Page, b: Block): Promise<void> {
  if (b.type === "note") await box(page, b.id).fill(`${MARK} ${b.id}`);
  else if (b.type === "longText" || b.type === "shortText") await box(page, b.id).fill(`${SENT}, ${b.id}`);
  else if (b.type === "acknowledge") await box(page, b.id).check();
  else if (b.type === "choice") await box(page, b.id).locator("input").first().check();
  else if (b.type === "rows") {
    // Named rows have their id in the field's name, numbered rows a number: every cell that is there gets a text.
    const cells = page.locator(`[id^="wb-${b.id}."]`);
    for (let i = 0; i < (await cells.count()); i++) await cells.nth(i).fill(`${SENT}, ${i + 1}`);
  }
}

test("the content: 13 required tasks, 7 + 4 + 2, eight before and five after the session", () => {
  const count = (f: (t: Task) => boolean) => tasks.filter(f).length;
  expect([1, 2, 3].map((m) => count((t) => t.code.startsWith(`M${m}-`)))).toEqual([7, 4, 2]);
  expect([count((t) => t.phase === "before"), count((t) => t.phase === "after")]).toEqual([8, 5]);
});

test("participant: does all 13 tasks on a 360 pixel screen, seven are sent and six are ticked", async ({ browser }) => {
  test.setTimeout(600_000);
  const page = await fresh(browser, { width: 360, height: 740 });
  await signInAs(page, WHO);
  const found: string[] = [];
  for (const t of tasks) {
    await page.goto(pathOf(t));
    await expect(page.locator("h1")).toContainText(t.definition.title.en);
    const start = button(page, EN.page.start);
    const player = page.locator("[data-part]");
    await expect(start.or(player).or(page.getByText(/^(Submission received|You marked this as done)/)).first()).toBeVisible();
    if (await start.count()) await start.click();
    else if (!(await player.count()) || (await page.getByText(/^(Submission received|You marked this as done)/).count())) continue; // an earlier run
    const { parts } = t.definition;
    for (let i = 0; i < parts.length; i++) {
      await expect(player).toContainText(`${i + 1}`);
      for (const b of parts[i]!.blocks) await answer(page, b);
      if (parts[i]!.blocks.some((b) => !["text", "video"].includes(b.type))) await saved(page);
      await expectNoHorizontalOverflow(page);
      if (i === 0) found.push(...(await faults(page, t.code)));
      if (i < parts.length - 1) await button(page, EN.client.next).click();
    }
    if (await button(page, EN.client.next).count()) await button(page, EN.client.next).click(); // to "check your answers"
    if (t.donePolicy === "submit") {
      await expect(page.locator("[data-check]")).toContainText(SENT);
      await expect(page.locator("[data-check]")).not.toContainText(MARK);
    }
    await shot(page, `cycle1-${t.code}-360`);
    await button(page, t.donePolicy === "submit" ? EN.client.submit : EN.client.markDone).click();
    await expect(page.getByText(t.donePolicy === "submit" ? /^Submission received/ : /^You marked this as done/).first()).toBeVisible();
  }
  expect(found).toEqual([]);
  await page.goto("/programmes/learn");
  await expect(page.locator("#main-content")).toContainText("7 of 7 required done");
  await expect(page.locator("#main-content")).toContainText("4 of 4 required done");
  await expect(page.locator("#main-content")).toContainText("2 of 2 required done");
  await shot(page, "cycle1-all-done-360");
  await page.goto("/programmes/notes");
  await expect(page.locator("#main-content")).toContainText(MARK);
  await page.context().close();
});
