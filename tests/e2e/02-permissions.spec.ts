// Role-by-role permissions in the browser: each demo person opens the pages and
// API routes of every area, and gets exactly what plan.md E.8 gives her role
// and duties. Signed out, everything sends her to sign in. Then what the
// approved rules (AP-C, AP-E, AP-F, AP-M) close off: the locked login, a
// reviewer's queue, a trainer's material, a teacher's unsent lesson plan.
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { account, outcomeOf, signIn, type Key } from "./support";

type Outcome = "shown" | "gated" | "forbidden" | "not_found";
const ADMIN_PAGES = ["/admin", "/admin/programmes", "/admin/programmes/reports", "/admin/programmes/consent", "/admin/users"];

/** Expected outcome per path; a path not listed for a person is not checked for her. */
const MATRIX: Record<Key, Record<string, Outcome>> = {
  superadmin: { ...admin("shown"), "/repo/teachers": "shown", "/rtt": "shown", "/training": "shown", "/programmes": "not_found", "/attendance": "shown" },
  progadmin: { ...admin("shown"), "/repo/teachers": "shown", "/rtt": "shown", "/training": "shown", "/programmes": "not_found", "/attendance": "shown" },
  tsering: { ...admin("forbidden"), "/repo/teachers": "shown", "/rtt": "shown", "/teaching": "shown", "/training": "shown", "/programmes": "not_found", "/attendance": "forbidden", "/mentorship": "gated", "/observation": "gated" },
  anjali: { ...admin("forbidden"), "/repo/teachers": "shown", "/rtt": "shown", "/training": "shown", "/programmes": "not_found", "/attendance": "forbidden", "/mentorship": "gated" },
  observer: { ...admin("forbidden"), "/rtt": "shown", "/training": "shown", "/programmes": "not_found", "/attendance": "forbidden", "/observation": "gated" },
  // His ASCEND trainer role has "Reviews submissions" ticked: his queue opens (AP-E).
  stanzin: { ...admin("forbidden"), ...legacy("forbidden"), "/training": "shown", "/programmes": "not_found", "/attendance": "forbidden", "/approvals": "shown" },
  deachen: { ...admin("forbidden"), ...legacy("forbidden"), "/training": "shown", "/programmes": "not_found", "/attendance": "forbidden", "/approvals": "forbidden" },
  karma: { ...admin("forbidden"), ...legacy("forbidden"), "/training": "shown", "/programmes": "not_found", "/attendance": "forbidden", "/approvals": "forbidden" },
  tashi: { ...admin("forbidden"), ...legacy("forbidden"), "/training": "shown", "/programmes": "shown", "/programmes/assignments": "shown", "/attendance": "forbidden", "/approvals": "forbidden" },
  // She trains too, but her role is not ticked: no queue.
  rinchen: { ...admin("forbidden"), "/teaching": "shown", "/rtt": "shown", "/training": "shown", "/programmes": "not_found", "/attendance": "forbidden", "/approvals": "forbidden" },
  padma: { ...admin("forbidden"), "/teaching": "shown", "/rtt": "shown", "/training": "shown", "/programmes": "shown", "/attendance": "forbidden" },
  iqbal: { ...admin("forbidden"), "/rtt": "shown", "/training": "shown", "/programmes": "not_found", "/attendance": "forbidden", "/mentorship": "gated" },
  // A kept login (AP-C): her teacher record is closed, so the teacher's pages are refused; her trainer duty opens Training.
  dawa: { ...admin("forbidden"), ...legacy("forbidden"), "/training": "shown", "/programmes": "not_found", "/attendance": "forbidden" },
};
function admin(o: Outcome): Record<string, Outcome> {
  return Object.fromEntries(ADMIN_PAGES.map((p) => [p, o]));
}
/** The pre-spec-172 surfaces, which a member (trainer, volunteer, participant) never reaches. */
function legacy(o: Outcome): Record<string, Outcome> {
  return Object.fromEntries(["/repo/teachers", "/rtt", "/teaching", "/mentorship", "/observation", "/videos", "/uploads"].map((p) => [p, o]));
}

for (const [key, paths] of Object.entries(MATRIX) as Array<[Key, Record<string, Outcome>]>) {
  test(`${key}: each area is shown, gated, refused or not found as her role and duties allow`, async ({ page }) => {
    await signIn(page, key);
    const got: Record<string, string> = {};
    for (const path of Object.keys(paths)) got[path] = await outcomeOf(page, path);
    expect(got).toEqual(paths);

    // The API answers the same way: an admin export is the admins', nobody reads a document by guessing its id.
    const report = await page.request.get("/api/admin/programmes/reports");
    expect(report.status(), "programme report CSV").toBe(key === "superadmin" || key === "progadmin" ? 200 : 403);
    const doc = await page.request.get("/api/documents/00000000-0000-4000-8000-000000000000");
    expect(doc.status(), "an unknown document").toBe(404);
  });
}

test("dawa (kept login): the teacher's pages answer 403, Training answers 200", async ({ page }) => {
  await signIn(page, "dawa");
  for (const path of ["/teaching", "/rtt"]) {
    const res = await page.goto(path);
    // Refused whichever way the page says it: the status, or the /forbidden page it sends her to.
    expect(res?.status() === 403 || new URL(page.url()).pathname === "/forbidden", `${path} is refused`).toBe(true);
  }
  // The way back is readable: Go home's text keeps its own colour on its teal, at rest and hovered (WT-09).
  await page.goto("/forbidden");
  const home = page.getByTestId("forbidden-page").getByRole("link", { name: "Go home" });
  await expect.poll(() => contrastOf(home), "Go home at rest: text against its background").toBeGreaterThanOrEqual(4.5);
  await home.hover();
  await expect.poll(() => contrastOf(home), "Go home hovered: text against its background").toBeGreaterThanOrEqual(4.5);
  expect((await page.goto("/training"))?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Training");
  await expect(page.locator("li[data-session-id]").filter({ hasText: "Activity-based EVS: live webinar" })).toContainText("Trainer");
});

test("nawang (locked login): every programme role revoked, so sign-in is refused in words and nobody is signed in", async ({ page }) => {
  const a = account("nawang");
  await page.goto("/login");
  await page.locator('input[type="email"]').fill(a.email);
  await page.locator('input[type="password"]').fill(a.password);
  await page.locator('button[type="submit"]').click();
  // Wait for the answer: navigating while the sign-in is in flight would abort it.
  await expect(page.getByRole("alert").filter({ hasText: "This account is not active. Contact your programme administrator." })).toBeVisible();
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login/);
});

test("karma (training observer): the material page of the webinar she observes answers not found", async ({ page }) => {
  await signIn(page, "karma");
  await page.goto("/training");
  const id = await page.locator("li[data-session-id]").filter({ hasText: "Reading comprehension: live webinar" }).getAttribute("data-session-id");
  expect(id).toBeTruthy();
  await expect(page.getByRole("link", { name: "Session material" })).toHaveCount(0);
  expect(await outcomeOf(page, `/training/material/${id}`)).toBe("not_found");
});

/** WCAG contrast ratio of an element's computed text colour against its own background; 1 when they are the same. */
function contrastOf(el: Locator): Promise<number> {
  return el.evaluate((node) => {
    const style = getComputedStyle(node);
    const luminance = (rgb: string) => {
      const [r, g, b] = (rgb.match(/[\d.]+/g) ?? []).slice(0, 3).map((v) => {
        const s = Number(v) / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const [hi, lo] = [luminance(style.color), luminance(style.backgroundColor)].sort((a, b) => b - a);
    return (hi + 0.05) / (lo + 0.05);
  });
}

/** A fresh browser for another person: it shares nothing with the page under test. */
async function as(browser: Browser, key: Key): Promise<{ page: Page; close: () => Promise<void> }> {
  const context = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  const page = await context.newPage();
  await signIn(page, key);
  return { page, close: () => context.close() };
}

test("tsering's unsent lesson plan is hers alone: the mentor, the observer and the programme admin neither list nor open it", async ({ page, browser }) => {
  const DRAFT = "Fractions, Grade 4, Term 2";
  await signIn(page, "tsering");
  await page.goto("/teaching/plans");
  const href = await page.getByRole("link", { name: DRAFT, exact: true }).first().getAttribute("href");
  expect(href).toMatch(/^\/teaching\/plans\/[0-9a-f-]{36}$/);
  const id = href!.split("/").pop()!;
  // Her own repository list has it: the lists below lack it because it is a draft, not because they are empty of plans.
  await page.goto("/repo/outlines");
  await expect(page.locator("main")).toContainText(DRAFT);

  for (const key of ["anjali", "observer"] as const) {
    const other = await as(browser, key);
    try {
      await other.page.goto("/repo/outlines");
      await expect(other.page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(other.page.locator("main"), `${key}'s outline list`).not.toContainText(DRAFT);
      expect(await outcomeOf(other.page, `/repo/outline/${id}`), `${key} opens the draft`).toBe("not_found");
    } finally {
      await other.close();
    }
  }

  const admin = await as(browser, "progadmin");
  try {
    expect(await outcomeOf(admin.page, href!)).toBe("not_found");
    await admin.page.goto("/admin/data/course-outlines");
    await expect(admin.page.getByRole("heading", { level: 1 })).toHaveText("Course outlines");
    await expect(admin.page.locator("main").first()).not.toContainText(DRAFT);
  } finally {
    await admin.close();
  }
});

test("signed out, every area sends the visitor to sign in and the API answers 401", async ({ page }) => {
  for (const path of [...ADMIN_PAGES, "/dashboard", "/training", "/programmes", "/rtt", "/attendance"]) {
    await page.goto(path);
    await expect(page, path).toHaveURL(/\/login/);
  }
  expect((await page.request.get("/api/admin/programmes/reports")).status()).toBe(401);
  expect((await page.request.get("/api/documents/00000000-0000-4000-8000-000000000000")).status()).toBe(401);
});
