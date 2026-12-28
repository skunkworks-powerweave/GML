// The curriculum editor in a real browser: an administrator builds an activity from a starting point by following the
// list of problems, by keyboard on a 360 pixel screen, publishes it and releases its module; every kind of item is
// opened at phone and computer width; two administrators change one draft; the network goes away while somebody types.
// Everything written here is invented. It makes a module of its own, so a second run needs a cleared stack.
import { expect, test, type Page } from "@playwright/test";
import { expectNoHorizontalOverflow, pressAndConfirm, signIn } from "./support";
import { ADMIN, EN, faults, fresh, shot, signInAs, tabTo } from "./workbook-support";

const C = ADMIN.client;
const MODULE = "MX";
const TITLE = "Invented small steps";
const COHORT = "ASCEND 0.2";
const PHONE = { width: 360, height: 740 };

test.describe.configure({ mode: "serial" });

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const saved = (page: Page) => expect(page.locator("[data-tour='workbook-editor'] > p[role='status']")).toHaveText(C.state.saved);
const field = (page: Page, id: string) => page.locator(`[id="${id}"]`);
const problems = (page: Page) => page.locator("[data-problems]");
const openModule = async (page: Page) => {
  await page.goto("/admin/programmes/workbook");
  await page.getByRole("link", { name: ADMIN.home.editModuleNamed.replace("{name}", `${MODULE} Invented module`) }).click();
};
const openActivity = async (page: Page, code: string) => {
  await openModule(page);
  await page.getByRole("link", { name: new RegExp(`^${code.replace(".", "\\.")}\\b`) }).click();
  await expect(field(page, "f-title-en")).toBeVisible();
};
const newActivity = async (page: Page, code: string, start: string) => {
  await openModule(page);
  await page.locator(`input[name="start"][value="${start}"]`).check();
  await page.locator('[data-tour="workbook-new-activity"] input[name="code"]').fill(code);
  await button(page, ADMIN.module.create).click();
  await expect(field(page, "f-title-en")).toBeVisible();
};

test("a reflection is built by following the problems, by keyboard on a 360 pixel screen, published and released with its module", async ({ browser }) => {
  test.setTimeout(300_000);
  const page = await fresh(browser, PHONE);
  await signIn(page, "progadmin");
  await page.goto("/admin/programmes/workbook");
  const add = page.locator('[data-tour="workbook-new-module"]');
  await add.locator('input[name="code"]').fill(MODULE);
  await add.locator('input[name="title"]').fill("Invented module");
  await button(page, ADMIN.home.addModule).click();
  await expect(page.locator("h1")).toHaveText("Invented module");
  await newActivity(page, `${MODULE}.1`, "reflection");
  const found = await faults(page, "new activity 360");
  await shot(page, "editor-new-360");

  // Each problem is a link to the field that is still empty: nothing else has to be known.
  const left = Number(await problems(page).getAttribute("data-problems"));
  expect(left).toBeGreaterThan(3);
  for (let n = left; n > 0; n--) {
    await tabTo(page, problems(page).getByRole("link").first());
    await page.keyboard.press("Enter");
    const id = await page.evaluate(() => document.activeElement?.id ?? "");
    expect(id).toMatch(/-en$/);
    await page.keyboard.type(id === "f-title-en" ? TITLE : `Invented words for ${n}`);
    await saved(page);
    if (n > 1) await expect(problems(page)).toHaveAttribute("data-problems", String(n - 1));
    else await expect(page.getByText(C.noProblems, { exact: true })).toBeVisible();
  }
  found.push(...(await faults(page, "finished activity 360")));
  await expectNoHorizontalOverflow(page);
  await shot(page, "editor-finished-360");

  await page.reload();
  await expect(field(page, "f-title-en")).toHaveValue(TITLE);
  await expect(page.locator("[data-player]").first()).toBeVisible();
  await pressAndConfirm(button(page, C.publish));
  await expect(page.getByText(ADMIN.done.published, { exact: true })).toBeVisible();

  await openModule(page);
  found.push(...(await faults(page, "module 360")));
  await page.locator('#releases select[name="cohortId"]').selectOption({ label: COHORT });
  await button(page, ADMIN.release.continue).click();
  found.push(...(await faults(page, "module release 360")));
  await shot(page, "editor-release-module-360");
  await page.locator('textarea[name="reason"]').fill("Invented reason").catch(() => undefined);
  await button(page, ADMIN.release.send).click();
  await expect(page.getByText(ADMIN.done.released, { exact: true })).toBeVisible();
  expect(found).toEqual([]);

  const her = await fresh(browser);
  await signInAs(her, "stanzin2");
  await her.goto("/programmes/learn");
  await her.locator('a[href*="/programmes/learn/"]').filter({ hasText: "Invented module" }).first().click();
  await her.locator('a[href*="/programmes/learn/"]').filter({ hasText: TITLE }).first().click();
  await expect(her.locator("h1")).toContainText(TITLE);
  await expect(button(her, EN.page.start)).toBeVisible();
});

test("every kind of item can be added and opened, at phone and computer width, without a fault", async ({ browser }) => {
  test.setTimeout(420_000);
  const page = await fresh(browser, PHONE);
  await signIn(page, "progadmin");
  await newActivity(page, `${MODULE}.2`, "classActivity");
  const kind = field(page, "f-parts-0-add");
  const kinds = await kind.locator("option").evaluateAll((all) => all.map((o) => (o as HTMLOptionElement).value));
  expect(kinds.length).toBe(Object.keys(C.type).length);
  const found: string[] = [];
  let at = 2; // the starting point has two items
  for (const k of kinds) {
    await kind.selectOption(k);
    await button(page, C.addBlock).click();
    const form = field(page, `f-parts-0-blocks-${at}-form`);
    await expect(form).toBeVisible();
    expect(await form.evaluate((e) => e.contains(document.activeElement)), `${k}: the first field has the focus`).toBe(true);
    found.push(...(await faults(page, `${k} 360`)));
    at++;
  }
  await saved(page);
  await page.getByLabel(C.translations, { exact: true }).check();
  found.push(...(await faults(page, "translations 360")));
  await shot(page, "editor-all-360");

  const wide = await fresh(browser, { width: 1280, height: 900 });
  await signIn(wide, "progadmin");
  await openActivity(wide, `${MODULE}.2`);
  for (let i = 0; i < at; i++) {
    await field(wide, `f-parts-0-blocks-${i}`).click();
    await expect(field(wide, `f-parts-0-blocks-${i}-form`)).toBeVisible();
    found.push(...(await faults(wide, `item ${i + 1} 1280`)));
  }
  await shot(wide, "editor-all-1280");

  // Up and down by keyboard: the item moves and the button keeps the focus.
  const second = await field(wide, "f-parts-0-blocks-1").innerText();
  await tabTo(wide, field(wide, "f-parts-0-blocks-1-up"));
  await wide.keyboard.press("Enter");
  await expect(field(wide, "f-parts-0-blocks-0")).toHaveText(second);
  await expect(field(wide, "f-parts-0-blocks-0")).toBeFocused();
  await saved(wide);
  expect(found).toEqual([]);
});

test("two administrators change one draft: both texts are shown and the chosen one is kept", async ({ browser }) => {
  const [one, two] = [await fresh(browser), await fresh(browser, PHONE)];
  await signIn(one, "progadmin");
  await signIn(two, "superadmin");
  await openActivity(one, `${MODULE}.1`);
  await openActivity(two, `${MODULE}.1`);
  await field(two, "f-title-en").fill("Title of the second person");
  await saved(two);
  await field(one, "f-title-en").fill("Title of the first person");
  const panel = one.getByRole("region", { name: C.conflict.title });
  await expect(panel).toBeVisible();
  await expect(panel).toContainText("Title of the first person");
  await expect(panel).toContainText("Title of the second person");
  expect(await faults(one, "conflict")).toEqual([]);
  await shot(one, "editor-conflict");
  await panel.getByRole("radio", { name: new RegExp(`^${C.conflict.mine}`) }).check();
  await button(one, C.conflict.save).click();
  await expect(panel).toHaveCount(0);
  await saved(one);
  await two.reload();
  await expect(field(two, "f-title-en")).toHaveValue("Title of the first person");
});

test("no network while somebody types: it says so, asks before leaving, and saves the text afterwards", async ({ page, context }) => {
  await signIn(page, "progadmin");
  await openActivity(page, `${MODULE}.2`);
  await context.setOffline(true);
  await field(page, "f-purpose-en").fill("Written without a network");
  await expect(page.getByText(C.trouble.retry, { exact: true })).toBeVisible();
  await page.getByRole("link", { name: ADMIN.activity.back }).first().click();
  await expect(page.locator("[data-confirm-ok]")).toBeVisible();
  await page.keyboard.press("Escape");
  await context.setOffline(false);
  // It may have been tried again by itself already.
  await button(page, C.saveNow).click({ timeout: 2_000 }).catch(() => undefined);
  await saved(page);
  await page.reload();
  await expect(field(page, "f-purpose-en")).toHaveValue("Written without a network");
});
