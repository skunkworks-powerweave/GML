// LOCAL UAT ONLY. Exercises the tour controls in a real browser with the throwaway account.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const { chromium, devices } = createRequire(join(process.cwd(), "tests/e2e/package.json"))("@playwright/test");
const BASE = "http://localhost:3202";
const probe = JSON.parse(readFileSync(process.env.PROBE_ACCOUNTS_FILE, "utf8")).accounts[0];
let failed = 0;
const check = (name, ok, extra = "") => {
  if (!ok) failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? `  (${extra})` : ""}`);
};

const browser = await chromium.launch();
for (const [label, opts] of [["desktop", { viewport: { width: 1366, height: 900 } }], ["phone", devices["Pixel 7"]]]) {
  const ctx = await browser.newContext({ baseURL: BASE, ...opts });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message.split("\n")[0]));
  await page.goto("/login");
  await page.locator('input[type="email"]').fill(probe.email);
  await page.locator('input[type="password"]').fill(probe.password);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30000 });
  const later = page.getByRole("button", { name: "Maybe later" });
  if (await later.waitFor({ timeout: 6000 }).then(() => true, () => false)) await later.click();

  const card = page.locator(".ftux-root [role=dialog], [role=dialog].ftux-caption, .ftux-caption").first();
  const help = async () => {
    await page.locator('[data-help-anchor="topbar-help"]:visible').first().click();
    await page.locator("[data-help-panel]").waitFor();
  };
  const onScreen = async () => {
    const box = await card.boundingBox();
    const size = page.viewportSize();
    return Boolean(box) && box.x >= -1 && box.y >= -1 && box.x + box.width <= size.width + 1 && box.y + box.height <= size.height + 1;
  };

  try {
    await page.goto("/rtt");
    await help();
    await page.getByRole("button", { name: /Take a tour of this page/i }).click();
    await card.waitFor({ timeout: 15000 });
    check(`${label}: page tour opens with its card on screen`, await onScreen());
    const first = await card.innerText();
    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(600);
    const second = await card.innerText();
    check(`${label}: arrow key moves to the next step`, second !== first && (await onScreen()));
    for (let i = 0; i < 6; i += 1) await page.keyboard.press("Tab");
    check(`${label}: Tab stays inside the card`, await page.evaluate(() => Boolean(document.activeElement?.closest(".ftux-caption, .ftux-root"))));
    await page.keyboard.press("Escape");
    check(`${label}: Escape closes the tour`, (await card.count()) === 0 || !(await card.isVisible()));

    await page.goto("/dashboard");
    await help();
    await page.getByRole("button", { name: /Continue my previous tour/i }).click();
    await page.waitForURL(/\/rtt$/, { timeout: 15000 });
    await card.waitFor({ timeout: 15000 });
    check(`${label}: continue returns to the unfinished tour at its step`, (await card.innerText()) === second);
    await page.keyboard.press("Escape");

    await help();
    await page.getByRole("button", { name: /Restart my introduction/i }).click();
    await page.getByRole("button", { name: "Start my tour" }).waitFor({ timeout: 15000 });
    check(`${label}: restart brings the welcome back`, await onScreen());
    await page.getByRole("button", { name: "Start my tour" }).click();
    await page.waitForTimeout(800);
    check(`${label}: introduction steps start`, await card.isVisible());
    await page.keyboard.press("Escape");
    await page.waitForTimeout(800);
    await page.reload();
    check(`${label}: dismissed introduction stays away`, !(await page.getByRole("button", { name: "Start my tour" }).waitFor({ timeout: 5000 }).then(() => true, () => false)));

    // The saved preference decides the language; set it and put it back.
    const setLang = (uiLanguage) => page.evaluate((body) => fetch("/api/user-prefs", { method: "PUT", headers: { "content-type": "application/json" }, body }).then((r) => r.status), JSON.stringify({ uiLanguage }));
    check(`${label}: language preference saved`, (await setLang("hi")) < 300);
    await page.goto("/settings");
    await help();
    check(`${label}: help menu follows the language`, /[ऀ-ॿ]/.test(await page.locator("[data-help-panel]").innerText()));
    await page.getByRole("button", { name: /इस पेज|टूर/ }).first().click();
    await card.waitFor({ timeout: 15000 });
    check(`${label}: page tour is in Hindi`, /[ऀ-ॿ]/.test(await card.innerText()) && (await onScreen()));
    await page.keyboard.press("Escape");
    await setLang("en");
  } catch (e) {
    check(`${label}: run`, false, e.message.split("\n")[0]);
  }
  check(`${label}: no page errors`, errors.length === 0, errors.slice(0, 2).join("; "));
  await ctx.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
