// What the workbook's browser journeys share: the texts of the pages, the invented people, screenshots, moving by
// keyboard, and the accessibility check. Passwords are read from the stack's private files and never printed.
import { mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Browser, Locator, Page } from "@playwright/test";
import { signInWith } from "./support";

export const EN = JSON.parse(readFileSync(resolve(__dirname, "../../apps/web/src/i18n/locales/en/workbook.json"), "utf8"));
export const ADMIN = JSON.parse(readFileSync(resolve(__dirname, "../../apps/web/src/i18n/locales/en/workbookAdmin.json"), "utf8"));
const people = JSON.parse(readFileSync(process.env.E2E_ASCEND_ACCOUNTS!, "utf8")) as { key: string; email: string; password: string; name: string }[];
export const person = (key: string) => {
  const a = people.find((p) => p.key === key);
  if (!a) throw new Error(`no '${key}' in the stack's accounts file`);
  return a;
};
export const signInAs = (page: Page, key: string) => signInWith(page, person(key).email, person(key).password);

const SHOTS = process.env.E2E_SHOTS ?? resolve(__dirname, "../../workspace/e2e-shots-workbook");
export const shot = async (page: Page, name: string) => {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: resolve(SHOTS, `${name}.png`), fullPage: true });
};

/** A small screen also says that it is a phone, as a real one does: the first page is laid out by that, before any script runs. */
const PHONE_NAME = "Mozilla/5.0 (Linux; Android 13; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36";
export const fresh = async (browser: Browser, viewport?: { width: number; height: number }) =>
  (await browser.newContext(viewport ? { viewport, ...(viewport.width < 768 ? { userAgent: PHONE_NAME } : {}) } : {})).newPage();

/** Presses Tab until the control has the focus: proof that it can be reached without a mouse. */
export async function tabTo(page: Page, target: Locator): Promise<void> {
  for (let i = 0; i < 120; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  throw new Error("the control cannot be reached with the Tab key");
}

// The automated WCAG 2.2 AA rules of axe-core, as in 08-learning.spec.ts, on the content of the page.
const AXE = resolve(__dirname, "../../node_modules/.pnpm/axe-core@4.11.4/node_modules/axe-core/axe.min.js");
async function axe(page: Page): Promise<string[]> {
  await page.addScriptTag({ path: AXE });
  return page.evaluate(async () => {
    const root = document.querySelector("#main-content") ?? document.body;
    // A colour half way through its change of 0.15 seconds is no colour of the page. Endless movements are not waited for.
    await Promise.all(document.getAnimations().filter((a) => Number.isFinite(a.effect?.getComputedTiming().endTime as number)).map((a) => a.finished.catch(() => undefined)));
    // @ts-expect-error axe is injected above
    const r = await window.axe.run(root, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
    // At one scroll position the phone's fixed bars can cover half of a button. What counts is the button when it is in view.
    const small = r.violations.find((v: any) => v.id === "target-size");
    if (small) {
      const still = [];
      for (const n of small.nodes) {
        const el = document.querySelector(n.target[0]);
        el?.scrollIntoView({ block: "center" });
        // @ts-expect-error axe is injected above
        const again = await window.axe.run(root, { runOnly: { type: "rule", values: ["target-size"] } });
        if (!el || again.violations.some((v: any) => v.nodes.some((m: any) => document.querySelector(m.target[0]) === el))) still.push(n);
      }
      small.nodes = still;
    }
    return r.violations.filter((v: any) => v.nodes.length).map((v: any) => `${v.id}: ${v.nodes.map((n: any) => n.target.join(" ")).slice(0, 3).join(" | ")}`);
  });
}

/** What is wrong with a page at this width: accessibility rules, a page wider than the screen, words without a text. */
export async function faults(page: Page, name: string): Promise<string[]> {
  const out = (await axe(page)).map((f) => `${name}: ${f}`);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (wide > 1) out.push(`${name}: ${wide} pixels wider than the screen`);
  const raw = /\b(?:workbook|workbookAdmin)\.[a-zA-Z.]+/.exec(await page.locator("#main-content").innerText());
  if (raw) out.push(`${name}: no text for ${raw[0]}`);
  return out;
}
