// Cycle 1, the optional photo (spec 175, P6): only where the site has ASCEND_PHOTO=on. The card on Home on a 360 pixel
// screen, later, a crop with the keyboard, what is saved is what the frame showed, replace, remove. Run like
// 16-cycle1.spec.ts. The picture is invented: red on the left, blue on the right.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { expectNoHorizontalOverflow } from "./support";
import { faults, fresh, shot, signInAs } from "./workbook-support";

const P = JSON.parse(readFileSync(resolve(__dirname, "../../apps/web/src/i18n/locales/en/programmes.json"), "utf8")).client.photo;
const card = (page: Page) => page.locator("section[data-photo]");
const button = (page: Page, name: string) => card(page).getByRole("button", { name, exact: true });
const picture = async (page: Page) =>
  Buffer.from(
    await page.evaluate(() => {
      const c = Object.assign(document.createElement("canvas"), { width: 1600, height: 900 });
      const g = c.getContext("2d")!;
      for (const [colour, x] of [["#c22", 0], ["#22c", 800]] as const) {
        g.fillStyle = colour;
        g.fillRect(x, 0, 800, 900);
      }
      return c.toDataURL("image/jpeg", 0.9).split(",")[1]!;
    }),
    "base64",
  );
const choose = (page: Page, buffer: Buffer) => card(page).locator("[data-photo-input=choose]").setInputFiles({ name: "invented.jpg", mimeType: "image/jpeg", buffer });
/** The colour in the middle of a canvas or picture: "red" or "blue". */
const middle = (page: Page, selector: string) =>
  card(page).locator(selector).evaluate((el) => {
    const c = Object.assign(document.createElement("canvas"), { width: 9, height: 9 });
    c.getContext("2d")!.drawImage(el as HTMLImageElement, 0, 0, 9, 9);
    const [r, , b] = c.getContext("2d")!.getImageData(4, 4, 1, 1).data;
    return r! > b! ? "red" : "blue";
  });

test("the photo card: later, crop with the keyboard, save, replace, remove", async ({ browser }) => {
  const page = await fresh(browser, { width: 360, height: 740 });
  await signInAs(page, "asha");
  await page.goto("/programmes/profile");
  if (await button(page, P.remove).count()) {
    await button(page, P.remove).click(); // an earlier run stopped half way
    await expect(button(page, P.remove)).toHaveCount(0);
  }

  await page.goto("/dashboard");
  await expect(card(page)).toContainText(P.title);
  await expectNoHorizontalOverflow(page);
  expect(await faults(page, "photo card")).toEqual([]);
  await shot(page, "photo-card");
  await button(page, P.later).click();
  await expect(card(page)).toHaveCount(0);
  await page.reload();
  await expect(page.locator("h1").first()).toBeVisible();
  await expect(card(page)).toHaveCount(0);

  // A week later it comes back.
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.startsWith("gml-photo:"))!;
    localStorage.setItem(key, JSON.stringify({ n: 1, at: Date.now() - 8 * 24 * 60 * 60 * 1000 }));
  });
  await page.reload();
  const jpeg = await picture(page);
  await choose(page, Buffer.from("no picture"));
  await expect(card(page).getByRole("status")).toHaveText(P.error.not_a_photo);
  await choose(page, jpeg);
  await expect(card(page).locator("canvas")).toBeVisible();
  const sideways = card(page).getByLabel(P.x, { exact: true });
  await sideways.focus();
  await page.keyboard.press("End");
  await expect.poll(() => middle(page, "canvas")).toBe("blue");
  await page.keyboard.press("Home");
  await expect.poll(() => middle(page, "canvas")).toBe("red");
  await expectNoHorizontalOverflow(page);
  expect(await faults(page, "photo crop")).toEqual([]);
  await shot(page, "photo-crop");
  await button(page, P.save).click();

  await page.waitForURL("**/programmes/profile");
  const mine = card(page).locator("img");
  await expect(mine).toBeVisible();
  await expect.poll(() => mine.evaluate((i: HTMLImageElement) => [i.naturalWidth, i.naturalHeight])).toEqual([480, 600]);
  expect(await middle(page, "img"), "saved is what the frame showed").toBe("red");
  const first = (await mine.getAttribute("src"))!;
  await shot(page, "photo-profile");

  await choose(page, jpeg);
  await card(page).getByLabel(P.x, { exact: true }).focus();
  await page.keyboard.press("End");
  await button(page, P.save).click();
  await expect(card(page).getByRole("status")).toHaveText(P.saved);
  await expect(mine).not.toHaveAttribute("src", first);
  await expect.poll(() => middle(page, "img")).toBe("blue");
  expect((await page.request.get(first)).status(), "the old address is dead").toBe(404);
  const second = (await mine.getAttribute("src"))!;

  const staff = await fresh(browser);
  await signInAs(staff, "trainerleh");
  expect((await staff.request.get(second)).status(), "her trainer").toBe(404);

  await button(page, P.remove).click();
  await expect(card(page).getByRole("status")).toHaveText(P.removed);
  expect((await page.request.get(second)).status()).toBe(404);
});
