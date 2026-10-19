// Shared steps for the browser E2E specs: the demo cast, signing in and out,
// the first-run tour, and the section passwords. Passwords are read from the
// git-ignored workspace/demo/accounts.json that scripts/demo/up.sh writes, and
// never printed.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, type Page } from "@playwright/test";

type Account = { key: string; email: string; password: string; name: string; role: string; persona: string };
type Demo = { accounts: Account[]; sectionPasswords: Record<string, string | null> };

const file = process.env.E2E_ACCOUNTS ?? resolve(__dirname, "../../workspace/demo/accounts.json");
let demo: Demo | null = null;
function load(): Demo {
  demo ??= JSON.parse(readFileSync(file, "utf8")) as Demo;
  return demo;
}

export const KEYS = ["superadmin", "progadmin", "tsering", "anjali", "observer", "stanzin", "deachen", "rinchen", "karma", "tashi", "padma", "iqbal"] as const;
export type Key = (typeof KEYS)[number];

export function account(key: Key): Account {
  const a = load().accounts.find((x) => x.key === key);
  if (!a) throw new Error(`no demo account '${key}' in ${file}: run scripts/demo/up.sh --reset`);
  return a;
}

/** Signs in through the login form, as a person would; lands wherever the app sends her. */
export async function signIn(page: Page, key: Key): Promise<void> {
  const a = account(key);
  await page.goto("/login");
  await page.locator('input[type="email"]').fill(a.email);
  await page.locator('input[type="password"]').fill(a.password);
  await page.locator('button[type="submit"]').click();
  await expect(page).not.toHaveURL(/\/login(\?|$)/);
  await skipTour(page);
}

/** The first-run tour covers the page on a login's first visits; a person would close it. */
export async function skipTour(page: Page): Promise<void> {
  const skip = page.getByRole("button", { name: /skip tour/i });
  if (await skip.isVisible({ timeout: 1500 }).catch(() => false)) await skip.click();
}

export async function signOut(page: Page): Promise<void> {
  await page.goto("/dashboard");
  await skipTour(page);
  await page.getByRole("button", { name: /^sign out/i }).first().click();
  await expect(page).toHaveURL(/\/login/);
}

/** Opens a password-gated section (observation, mentorship) with the demo's section password. */
export async function unlockSection(page: Page, slug: "observation" | "mentorship", next: string): Promise<void> {
  const pw = load().sectionPasswords[slug];
  if (!pw) throw new Error(`no section password for '${slug}' in ${file}`);
  await page.goto(next);
  if (!page.url().includes("/gate/")) return;
  await page.locator('input[type="password"]').fill(pw);
  await page.getByRole("button", { name: /unlock/i }).click();
  await expect(page).not.toHaveURL(/\/gate\//);
}

/** The hrefs of every link in the app's navigation (sidebar, phone tabs, menus). */
export async function navHrefs(page: Page): Promise<string[]> {
  return page.$$eval("nav a[href], aside a[href]", (els) => [...new Set(els.map((e) => e.getAttribute("href") ?? ""))]);
}

/** How a signed-in visit to `path` ended: shown, behind its section password, refused (403), or not found (404). */
export async function outcomeOf(page: Page, path: string): Promise<"shown" | "gated" | "forbidden" | "not_found" | "login"> {
  const res = await page.goto(path);
  const status = res?.status() ?? 0;
  const url = new URL(page.url());
  if (url.pathname.startsWith("/login")) return "login";
  if (url.pathname.startsWith("/gate/")) return "gated";
  if (url.pathname === "/forbidden" || status === 403) return "forbidden";
  if (status === 404) return "not_found";
  const body = await page.locator("body").innerText();
  if (/^\s*403\s*Forbidden/m.test(body)) return "forbidden";
  if (/^\s*404\b/m.test(body) && /not found/i.test(body)) return "not_found";
  return "shown";
}

/** No sideways scrolling at the current viewport. */
export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, "page wider than the viewport").toBeLessThanOrEqual(1);
}
