// All activities of the workbook, after the pilot (09-workbook.spec.ts). An administrator opens every one as a
// participant sees it, at phone and computer width. Three activities that together hold the question types the pilot
// has not (tables, practice, a diagram, class steps, words to tap, files) are released and done by keyboard on a
// 360 pixel screen. Needs the whole content folder (the folder of E2E_WORKBOOK) loaded as drafts.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { expectNoHorizontalOverflow, pressAndConfirm, signIn } from "./support";
import { ADMIN, EN, faults, fresh, person, shot, signInAs, tabTo } from "./workbook-support";

type Text = { en: string };
type Item = { id: string; options: { id: string }[]; correct?: string[]; explanation?: Text };
type Block = { id: string; type: string; label: Text; columns?: { id: string }[]; rows?: { id: string }[]; items?: Item[]; words?: { label: Text; words: Text[] }[] };
type File = { code: string; donePolicy: string; definition: { title: Text; parts: { blocks: Block[] }[] } };
const load = (code: string) => JSON.parse(readFileSync(resolve(dirname(process.env.E2E_WORKBOOK!), `${code}.json`), "utf8")) as File;
const PRACTICE = load("M1-A04");
const TABLES = load("M1-A08");
const FILES = load("M2-A06");
const COHORT = "ASCEND 0.2";
const WHO = "stanzin2";

test.describe.configure({ mode: "serial" });

const box = (page: Page, id: string) => page.locator(`[id="wb-${id}"]`);
const saved = (page: Page) => expect(page.getByText(EN.client.saved, { exact: true })).toBeVisible();
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const open = async (page: Page, file: File) => {
  await page.goto("/programmes/learn");
  // The page of all modules shows only the current one open.
  const link = page.locator('a[href*="/programmes/learn/"]').filter({ hasText: file.definition.title.en }).first();
  if (!(await link.count())) await page.locator(`a[href$="/programmes/learn/${file.code.split("-")[0]!.toLowerCase()}"], a[href$="/programmes/learn/${file.code.split("-")[0]}"]`).first().click();
  await link.click();
  await expect(page.locator("h1")).toContainText(file.definition.title.en);
};

/** Answers one block with the keyboard. A block with nothing to answer is only read. */
async function answer(page: Page, b: Block): Promise<void> {
  const type = async (id: string, text: string) => {
    await tabTo(page, box(page, id));
    await page.keyboard.type(text);
  };
  if (b.type === "longText" || b.type === "shortText" || b.type === "note") {
    await type(b.id, `invented ${b.id}`);
    if (b.words) {
      const word = b.words[0]!.words[0]!.en;
      await tabTo(page, page.locator("summary").filter({ hasText: b.words[0]!.label.en }).first());
      await page.keyboard.press("Enter");
      await tabTo(page, button(page, word).first());
      await page.keyboard.press("Enter");
      await expect(box(page, b.id)).toHaveValue(new RegExp(word));
    }
  } else if (b.type === "rows" && b.rows) {
    for (const r of b.rows) for (const c of b.columns!) await type(`${b.id}.${r.id}.${c.id}`, `invented ${r.id} ${c.id}`);
  } else if (b.type === "practice") {
    for (const item of b.items!) {
      const field = box(page, `${b.id}.${item.id}`);
      await tabTo(page, field);
      if ((await field.evaluate((e) => e.tagName)) === "SELECT") await page.keyboard.press("ArrowDown");
      else await page.keyboard.press("Space");
      if (!item.correct && !item.explanation) continue;
      const here = field.locator("xpath=ancestor-or-self::*[following-sibling::div[@role='status']][1]/..");
      await tabTo(page, here.getByRole("button", { name: EN.client.check, exact: true }));
      await page.keyboard.press("Enter");
      if (item.correct) await expect(here.getByRole("status")).toContainText(item.correct.includes(item.options[0]!.id) ? EN.client.matches : EN.client.noMatch);
    }
  }
}

/** Does all parts of an activity by keyboard and stops on the last one. `during` runs on every part. */
async function doAll(page: Page, file: File, during?: (part: number) => Promise<void>): Promise<string[]> {
  const found: string[] = [];
  await open(page, file);
  await tabTo(page, button(page, EN.page.start));
  await page.keyboard.press("Enter");
  const { parts } = file.definition;
  for (let i = 0; i < parts.length; i++) {
    await expect(page.locator("[data-part]")).toContainText(`${i + 1}`);
    await expectNoHorizontalOverflow(page);
    for (const b of parts[i]!.blocks) await answer(page, b);
    await during?.(i);
    found.push(...(await faults(page, `${file.code} part ${i + 1}`)));
    await shot(page, `whole-${file.code}-${i + 1}-360`);
    if (i < parts.length - 1) {
      await tabTo(page, button(page, EN.client.next));
      await page.keyboard.press("Enter");
    }
  }
  return found;
}

test("administrator: every activity opens as a participant sees it, at phone and computer width, without a fault", async ({ browser }) => {
  test.setTimeout(600_000);
  const list = await fresh(browser);
  await signIn(list, "progadmin");
  await list.goto("/admin/programmes/workbook");
  const hrefs = await list.locator("a[href^='/admin/programmes/workbook/']").evaluateAll((all) => [...new Set(all.map((a) => a.getAttribute("href")!.split("?")[0]!))].filter((h) => /workbook\/[0-9a-f-]{36}$/.test(h)));
  expect(hrefs).toHaveLength(34);
  const state = await list.context().storageState();
  const found: string[] = [];
  // Two pages at once: the machine this runs on has memory for no more.
  await Promise.all(
    [360, 1280].map(async (width) => {
      const context = await browser.newContext({ storageState: state, viewport: { width, height: 800 } });
      // The copied sign-in remembers the shell of the window it was made in.
      await context.addCookies([{ name: "gml-device", value: width === 360 ? "mobile" : "desktop", url: new URL(list.url()).origin }]);
      const page = await context.newPage();
      for (const href of hrefs) {
        await page.goto(`${href}${width === 360 ? "?width=phone" : ""}`);
        const code = /M\d-[A-Z0-9]+/.exec(await page.locator("#main-content").innerText())?.[0] ?? href;
        const player = page.locator("[data-player]").first();
        await expect(player, code).toBeVisible();
        found.push(...(await faults(page, `${code} ${width}`)));
      }
      await context.close();
    }),
  );
  await list.context().close();
  expect(found).toEqual([]);
});

test("administrator: releases the three activities with the other question types", async ({ page }) => {
  await signIn(page, "progadmin");
  for (const file of [PRACTICE, TABLES, FILES]) {
    await page.goto("/admin/programmes/workbook");
    await page.getByRole("link", { name: new RegExp(`${file.code}\\b(?!C|P)`) }).first().click();
    await pressAndConfirm(button(page, ADMIN.client.publish));
    await expect(page.getByText(ADMIN.done.published, { exact: true })).toBeVisible();
    const release = page.locator("#releases");
    await release.locator('select[name="cohortId"]').selectOption({ label: COHORT });
    await expect(release.locator('select[name="donePolicy"]').last()).toHaveValue(file.donePolicy);
    await button(page, ADMIN.release.continue).click();
    const reason = page.locator('textarea[name="reason"]');
    if (await reason.count()) await reason.fill("Invented reason");
    await button(page, ADMIN.release.send).click();
    await expect(page.getByText(ADMIN.done.released, { exact: true })).toBeVisible();
  }
});

test("participant: practice questions by keyboard, the result in words, no score, marked as done", async ({ browser }) => {
  const page = await fresh(browser, { width: 360, height: 740 });
  await signInAs(page, WHO);
  const found = await doAll(page, PRACTICE, async () => {
    await expect(page.locator("[data-player]")).not.toContainText(/your score|\d ?%|\d of \d+ (correct|right|match)/i);
  });
  await saved(page);
  await tabTo(page, button(page, EN.client.markDone));
  await page.keyboard.press("Enter");
  await expect(page.getByText(EN.state.done, { exact: true }).first()).toBeVisible();
  await page.context().close();
  expect(found).toEqual([]);
});

test("participant: tables, words and a diagram by keyboard, handed in and read by the administrator", async ({ browser, page: admin }) => {
  test.setTimeout(400_000);
  const page = await fresh(browser, { width: 360, height: 740 });
  await signInAs(page, WHO);
  const found = await doAll(page, TABLES);
  await saved(page);
  await tabTo(page, button(page, EN.client.submit));
  await page.keyboard.press("Enter");
  await expect(page.getByText(/^Submission received/)).toBeVisible();
  // Read only now: the same tables, with her words as text.
  const cell = page.locator("p").filter({ hasText: "invented late feel" });
  for (let i = 0; i < TABLES.definition.parts.length && !(await cell.count()); i++) await button(page, EN.client.back).click();
  await expect(cell).toBeVisible();
  await page.context().close();

  await signIn(admin, "progadmin");
  await admin.goto("/admin/programmes/workbook/progress");
  await admin.locator("[data-people]").getByRole("row").filter({ hasText: person(WHO).name }).filter({ hasText: TABLES.code }).getByRole("link", { name: ADMIN.progress.view, exact: true }).click();
  const answers = admin.locator("[data-answers]");
  await expect(answers).toContainText("invented late feel");
  await expect(answers).not.toContainText("invented felt"); // her private note
  found.push(...(await faults(admin, "answers of tables")));
  await shot(admin, "whole-admin-tables");
  expect(found).toEqual([]);
});

/** A real photo of invented pixels that says it was taken at 34 N 77 E. */
async function photoWithPlace(page: Page): Promise<Buffer> {
  const plain = Buffer.from(
    await page.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = 640;
      c.height = 480;
      const g = c.getContext("2d")!;
      g.fillStyle = "#2a6";
      g.fillRect(40, 40, 400, 300);
      return c.toDataURL("image/jpeg").split(",")[1]!;
    }),
    "base64",
  );
  const u16 = (n: number) => Buffer.from([n & 255, n >> 8]);
  const u32 = (n: number) => Buffer.from([n & 255, (n >> 8) & 255, 0, 0]);
  const degrees = Buffer.concat([34, 1, 9, 1, 0, 1].map(u32));
  const tiff = Buffer.concat([Buffer.from("II*\0"), u32(8), u16(1), u16(0x8825), u16(4), u32(1), u32(26), u32(0), u16(1), u16(2), u16(5), u32(3), u32(44), u32(0), degrees]);
  const body = Buffer.concat([Buffer.from("Exif\0\0"), tiff]);
  return Buffer.concat([plain.subarray(0, 2), Buffer.from([0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 255]), body, plain.subarray(2)]);
}

test("participant: adds a photo and a PDF to a plan; the place in the photo stays behind; the reviewer opens them", async ({ browser, page: admin }) => {
  test.setTimeout(400_000);
  const page = await fresh(browser, { width: 360, height: 740 });
  await signInAs(page, WHO);
  const photo = await photoWithPlace(page);
  expect(photo.includes("Exif")).toBe(true);
  const found = await doAll(page, FILES, async (part) => {
    if (part !== 1) return;
    const add = page.locator("label").filter({ hasText: EN.client.addFile }).locator("input");
    await add.setInputFiles({ name: "invented plan.jpg", mimeType: "image/jpeg", buffer: photo });
    await expect(page.getByRole("link", { name: "invented plan.jpg" })).toBeVisible();
    await add.setInputFiles({ name: "invented notes.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n") });
    await expect(page.getByRole("link", { name: "invented notes.pdf" })).toBeVisible();
    await add.setInputFiles({ name: "invented wrong.jpg", mimeType: "image/jpeg", buffer: Buffer.from("not a photo") });
    await expect(page.getByRole("alert").filter({ hasText: EN.client.fileBroken })).toBeVisible();
    await tabTo(page, button(page, EN.client.removeFileNamed.replace("{name}", "invented notes.pdf")));
    await page.keyboard.press("Enter");
    await expect(page.getByRole("link", { name: "invented notes.pdf" })).toHaveCount(0);
  });
  const link = page.getByRole("link", { name: "invented plan.jpg" });
  await expect(link).toBeVisible(); // on the check page too
  const mine = await page.request.get((await link.getAttribute("href"))!);
  expect(mine.status()).toBe(200);
  const kept = await mine.body();
  expect([kept.subarray(0, 2).toString("hex"), kept.includes("Exif")]).toEqual(["ffd8", false]);
  await tabTo(page, button(page, EN.client.submit));
  await page.keyboard.press("Enter");
  await expect(page.getByText(/waiting for review/)).toBeVisible();

  await signIn(admin, "progadmin");
  await admin.goto("/approvals?type=assignment_submission");
  await admin.locator(".card").filter({ hasText: person(WHO).name }).getByRole("link", { name: "Open request" }).first().click();
  await expect(admin.locator("[data-answers]")).toContainText("invented vision mine");
  const theirs = admin.locator("a[href^='/api/documents/']").first();
  await expect(theirs).toContainText("invented plan.jpg");
  expect((await admin.request.get((await theirs.getAttribute("href"))!)).status()).toBe(200);
  await shot(admin, "whole-admin-files");
  await page.context().close();
  expect(found).toEqual([]);
});
