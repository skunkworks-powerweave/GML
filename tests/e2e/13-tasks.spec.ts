// An ordinary task written in two browsers at once (WP 7.3): the second save writes over nothing, shows both versions, and
// sends nothing; she takes the other version by keyboard on a 360 pixel screen. In three languages and at 320 pixels.
// It never sends the task, so it can run again.
import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expectNoHorizontalOverflow, pressAndConfirm, signIn } from "./support";
import { faults, fresh, shot, tabTo } from "./workbook-support";

const words = (lang: string) => JSON.parse(readFileSync(resolve(__dirname, `../../apps/web/src/i18n/locales/${lang}/programmes.json`), "utf8")).attempt;
const T = words("en");
const TASK = "Reflection on Webinar 1";
const PHONE = { width: 360, height: 740 };

const answer = (page: Page) => page.getByRole("textbox", { name: T.answer, exact: true });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

test("one draft in two browsers: nothing is written over, nothing is sent unseen", async ({ browser }) => {
  test.setTimeout(240_000);
  const one = await fresh(browser, { width: 1280, height: 900 });
  await signIn(one, "tashi");
  await one.goto("/programmes/assignments");
  const row = one.locator("li[data-assignment-id]").filter({ hasText: TASK });
  await row.locator("a, button").first().click();
  await expect(one).toHaveURL(/\/programmes\/assignments\/[0-9a-f-]{36}$/);
  const url = new URL(one.url()).pathname;

  const two = await fresh(browser, PHONE);
  await signIn(two, "tashi");
  await two.goto(url);
  const found = await faults(two, "draft 360");

  const stamp = String(Date.now());
  await answer(one).fill(`Written at the desk ${stamp}`);
  await button(one, T.save).click();
  await expect(one.getByText(T.saved, { exact: true })).toBeVisible();

  // The phone still shows what was there before.
  await answer(two).fill(`Written on the phone ${stamp}`);
  await button(two, T.save).click();
  await expect(two.getByText(T.changedElsewhere, { exact: true })).toBeVisible();
  await expect(two.getByText(`Written at the desk ${stamp}`, { exact: true })).toBeVisible();
  await expect(answer(two)).toHaveValue(`Written on the phone ${stamp}`);
  found.push(...(await faults(two, "conflict 360")));
  await shot(two, "task-conflict-360");
  await one.reload();
  await expect(answer(one)).toHaveValue(`Written at the desk ${stamp}`);

  await tabTo(two, button(two, T.useOther));
  await two.keyboard.press("Enter");
  await expect(answer(two)).toHaveValue(`Written at the desk ${stamp}`);
  await answer(two).fill(`Both joined ${stamp}`);
  await button(two, T.save).click();
  await expect(two.getByText(T.saved, { exact: true })).toBeVisible();

  // The desk has an old page now: Send must not send, nor write.
  await answer(one).fill(`Old page ${stamp}`);
  await pressAndConfirm(button(one, T.submit));
  await expect(one.getByText(T.changedElsewhere, { exact: true })).toBeVisible();
  await two.reload();
  await expect(answer(two)).toHaveValue(`Both joined ${stamp}`);

  for (const lang of ["hi", "bo", "en"]) {
    expect(await two.evaluate((body) => fetch("/api/user-prefs", { method: "PUT", headers: { "content-type": "application/json" }, body }).then((r) => r.status), JSON.stringify({ uiLanguage: lang }))).toBe(200);
    await two.goto(url);
    await expect(two.getByRole("textbox", { name: words(lang).answer ?? T.answer, exact: true })).toBeVisible();
    found.push(...(await faults(two, `draft ${lang}`)));
  }
  await two.setViewportSize({ width: 320, height: 640 });
  await two.goto(url);
  await expectNoHorizontalOverflow(two);
  expect(found).toEqual([]);
});
