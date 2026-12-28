// Shared steps for the browser E2E specs: the demo cast, signing in and out,
// the first-run tour, and the section passwords. Passwords are read from the
// git-ignored workspace/demo/accounts.json that scripts/demo/up.sh writes, and
// never printed.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, type Locator, type Page } from "@playwright/test";

type Account = { key: string; email: string; password: string; name: string; role: string; persona: string };
type Demo = { accounts: Account[]; sectionPasswords: Record<string, string | null> };

const file = process.env.E2E_ACCOUNTS ?? resolve(__dirname, "../../workspace/demo/accounts.json");
let demo: Demo | null = null;
function load(): Demo {
  demo ??= JSON.parse(readFileSync(file, "utf8")) as Demo;
  return demo;
}

export const KEYS = ["superadmin", "progadmin", "tsering", "anjali", "observer", "stanzin", "deachen", "rinchen", "karma", "tashi", "padma", "iqbal", "dawa"] as const;
export type Key = (typeof KEYS)[number];
/** Logins the seed locks on purpose (`locked: true` in seed_demo.ts CAST): refused at sign-in, so kept out of KEYS. */
export type LockedKey = "nawang";

/**
 * The teachers the base seed (seed.ts) inserts, all active. _post/024 enrols every active teacher
 * in RTT-ALL, and seed_demo.ts adds only dawa, inactive: so RTT's active enrolments on a fresh
 * demo are exactly this many, until a journey adds a teacher.
 */
export const SEEDED_ACTIVE_TEACHERS = 10;

export function account(key: Key | LockedKey): Account {
  const a = load().accounts.find((x) => x.key === key);
  if (!a) throw new Error(`no demo account '${key}' in ${file}: run scripts/demo/up.sh --reset`);
  return a;
}

/** Signs in through the login form, as a person would; lands wherever the app sends her. */
export async function signIn(page: Page, key: Key): Promise<void> {
  const a = account(key);
  await signInWith(page, a.email, a.password);
}

/** The same, for a login that is not in the demo cast (one the journey created itself). */
export async function signInWith(page: Page, email: string, password: string): Promise<void> {
  await page.goto("/login");
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[type="password"]').fill(password);
  await page.locator('button[type="submit"]').click();
  await expect(page).not.toHaveURL(/\/login(\?|$)/);
  await skipTour(page);
}

/**
 * The first-run tour covers the page on a login's first visit; a person would close it. The layout
 * renders it for as long as the login has not saved ftux_seen_at, so this waits for the page,
 * skips the tour, and waits for that save: leaving at once would cancel it and the tour would
 * come back on the next page.
 */
export async function skipTour(page: Page): Promise<void> {
  await page.locator("nav a[href], aside a[href]").first().waitFor().catch(() => undefined);
  if ((await page.locator(".ftux-root").count()) === 0) return;
  // The welcome card says "Maybe later"; a tour already under way says "Skip tour".
  const skip = page.getByRole("button", { name: /maybe later|skip tour/i });
  await skip.waitFor({ state: "visible", timeout: 10_000 });
  const saved = page.waitForResponse((r) => r.url().includes("/api/user-prefs") && r.request().method() === "PUT", { timeout: 10_000 }).catch(() => null);
  await skip.click();
  await saved;
  await expect(page.locator(".ftux-root")).toHaveCount(0);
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
/** Press a button that asks "are you sure?", and say yes. */
export async function pressAndConfirm(button: Locator): Promise<void> {
  await button.click();
  await button.page().locator("[data-confirm-ok]").click();
}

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

/** Opens one of the data tables from the admin index (All tables), as the menu does. */
export async function openTable(page: Page, table: string): Promise<void> {
  await page.goto("/admin");
  await page.locator('.page-body a[href^="/admin/data/"]').filter({ has: page.getByText(table, { exact: true }) }).click();
  await expect(page).toHaveURL(/\/admin\/data\/[a-z-]+$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(table);
}

/** An administrator opens a session's attendance sheet as the demo does: All tables, Training sessions, the session's Take attendance. */
export async function openSheet(page: Page, session: string): Promise<void> {
  await openTable(page, "Training sessions");
  await page.locator("tbody tr").filter({ hasText: session }).getByRole("link", { name: "Take attendance" }).click();
  await expect(page).toHaveURL(/\/attendance\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(session);
}

/** Today in the programme's timezone as the pages write a date ("27 Oct 2026"). */
export function istToday(): string {
  return new Date().toLocaleDateString("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" });
}

/** The whole number a Programmes-panel figure on Home shows (exact, unlike a text match: 1 is not 10). */
export async function figure(page: Page, key: string): Promise<number> {
  const text = await page.getByTestId("programmes-panel").locator(`[data-figure="${key}"]`).innerText();
  return Number(/(\d+)\s*$/.exec(text.trim())![1]);
}

/** No sideways scrolling at the current viewport. */
export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, "page wider than the viewport").toBeLessThanOrEqual(1);
}

type Upload = { name: string; mimeType: string; buffer: Buffer };

/** A small valid PDF, in memory: the server sniffs the bytes (%PDF- ... %%EOF), so a renamed text file is refused. */
export function pdfFile(name: string, text = "Demo consent form"): Upload {
  const body = `%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 100]>>endobj\n% ${text}\ntrailer<</Root 1 0 R>>\n%%EOF\n`;
  return { name, mimeType: "application/pdf", buffer: Buffer.from(body, "latin1") };
}

/** A 1x1 PNG, in memory (an image as evidence). */
export function pngFile(name: string): Upload {
  const b64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  return { name, mimeType: "image/png", buffer: Buffer.from(b64, "base64") };
}

const BOM = String.fromCharCode(0xfeff);

/** Parses a CSV (RFC 4180 quoting, optional byte order mark) into objects keyed by its header row. */
export function parseCsv(text: string): Array<Record<string, string>> {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const src = text.startsWith(BOM) ? text.slice(1) : text;
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  const [head = [], ...body] = rows.filter((r) => r.some((v) => v !== ""));
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
}

/** Fetches a link the page offers (a stored document) with the signed-in session: its status, type and bytes. */
export async function fetchHref(page: Page, link: Locator): Promise<{ status: number; type: string; body: Buffer }> {
  const href = await link.getAttribute("href");
  expect(href, "the link has an address").toBeTruthy();
  const res = await page.request.get(href!);
  return { status: res.status(), type: res.headers()["content-type"] ?? "", body: await res.body() };
}
