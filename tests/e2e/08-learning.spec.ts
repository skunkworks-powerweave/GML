// The learning experience in a real browser (desktop and a 412px phone): a teacher's Home, hub, subject and
// lesson pages, a mentor's attention list, an administrator's curriculum tree, report and learner preview,
// an ASCEND participant's journey, and who is refused. Data comes from the synthetic LX UAT seed
// (workspace/uat/seed-lx-uat.ts); passwords are read from git-ignored accounts files and never printed.
// Desktop writes once (marks a lesson done and undoes it); the phone only reads.
import { readFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { expectNoHorizontalOverflow, outcomeOf, parseCsv, signIn, signInWith, signOut, unlockSection } from "./support";

const LX_FILE = process.env.E2E_LX_ACCOUNTS ?? resolve(__dirname, "../../workspace/demo/lx-accounts.json");
const SHOTS = process.env.E2E_SHOTS ?? resolve(__dirname, "../../workspace/e2e-shots-lx");
const uat = (n: number) => {
  const a = (JSON.parse(readFileSync(LX_FILE, "utf8")).accounts as Array<{ email: string; password: string }>).find((x) => x.email === `uat${n}@lx.uat.test`);
  if (!a) throw new Error(`no uat${n} in ${LX_FILE}`);
  return a;
};
const phone = (info: TestInfo) => info.project.name === "phone";
const shot = async (page: Page, info: TestInfo, name: string) => {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: resolve(SHOTS, `${info.project.name}-${name}.png`), fullPage: true });
};

test("teacher: Home continues to the next lesson, lists her sessions and assignment; the hub shows bars and My assignments", async ({ page }, info) => {
  await signIn(page, "tsering");
  await page.goto("/dashboard");
  const lessonLink = page.locator('a[href*="/lesson/"]').first();
  await expect(lessonLink).toBeVisible();
  await expect(page.getByText("Continue learning").first()).toBeVisible();
  await expect(page.locator("[data-home-sessions]")).toContainText("Webinar: questions that make children think");
  await expect(page.locator("[data-home-feedback]")).toBeVisible();
  await expect(page.getByRole("link", { name: /Plan one why-question lesson/ }).first()).toHaveAttribute("href", "/programmes/assignments");
  if (phone(info)) await expectNoHorizontalOverflow(page);
  await shot(page, info, "teacher-home");

  await page.goto("/rtt");
  await expect(page.locator('[role="progressbar"]').first()).toBeVisible();
  await expect(page.getByRole("link", { name: "My assignments" })).toHaveAttribute("href", "/programmes/assignments");
  if (phone(info)) await expectNoHorizontalOverflow(page);
  await shot(page, info, "teacher-rtt-hub");

  await page.getByRole("link", { name: "My assignments" }).click();
  await expect(page).toHaveURL(/\/programmes\/assignments$/);
  await expect(page.getByText("Plan one why-question lesson").first()).toBeVisible();
});

test("teacher: the subject page shows module bars; a lesson opens, is marked done and undone, and Next moves on", async ({ page }, info) => {
  await signIn(page, "tsering");
  await page.goto("/dashboard");
  await page.locator('a[href*="/lesson/"]').first().click();
  await expect(page).toHaveURL(/\/rtt\/subject\/[0-9a-f-]{36}\/lesson\/[0-9a-f-]{36}$/);
  const lessonUrl = page.url();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Giving children time to answer");
  await expect(page.locator('[role="progressbar"]').first()).toBeVisible();
  if (phone(info)) await expectNoHorizontalOverflow(page);
  await shot(page, info, "lesson");

  if (!phone(info)) {
    await page.getByRole("button", { name: "Mark done" }).click();
    await expect(page).toHaveURL(lessonUrl);
    await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(page).toHaveURL(lessonUrl);
    await expect(page.getByRole("button", { name: "Mark done" })).toBeVisible();
  }
  await page.getByRole("link", { name: /^Next/ }).first().click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Questions children can ask each other");
  await page.getByRole("link", { name: /^Next/ }).first().click(); // across the module boundary
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("A two-minute check at the end");

  // The subject page: a bar per module, the empty module says so.
  await page.getByRole("link", { name: /Reading comprehension/ }).first().click();
  await expect(page.locator('[role="progressbar"]').first()).toBeVisible();
  await expect(page.getByText("No lessons yet").first()).toBeVisible();
  if (phone(info)) await expectNoHorizontalOverflow(page);
  await shot(page, info, "subject");
});

test("mentor: her mentees who need a word, behind the mentorship password", async ({ page }, info) => {
  await signIn(page, "anjali");
  await unlockSection(page, "mentorship", "/mentorship");
  await page.getByRole("link", { name: "Mentees needing attention" }).click();
  await expect(page).toHaveURL(/\/mentorship\/attention$/);
  await expect(page.locator("[data-attention] [data-mentee]").first()).toBeVisible();
  await expect(page.locator('[data-flags~="never_started"]').first()).toBeVisible();
  await expect(page.locator('[data-flags~="idle"]').first()).toBeVisible();
  await expect(page.locator("body")).not.toContainText(/score|pass mark|rank/i);
  if (phone(info)) await expectNoHorizontalOverflow(page);
  await shot(page, info, "mentor-attention");
});

test("administrator: curriculum tree, inert learner preview, completion report and its CSV", async ({ page }, info) => {
  await signIn(page, "progadmin");
  await page.goto("/admin/curriculum");
  await expect(page.locator("[data-curriculum]")).toContainText("Reading comprehension");
  await expect(page.locator("[data-curriculum]")).toContainText("Coming soon: reading across subjects");
  await shot(page, info, "admin-curriculum");

  // Preview: the learner's layout, the action switched off.
  await page.locator("[data-curriculum] details", { hasText: "Reading comprehension" }).first().locator("summary").click();
  await page.getByRole("link", { name: "Preview" }).first().click();
  await expect(page.locator("[data-preview] button[disabled]")).toBeVisible();
  await expect(page.locator("form button", { hasText: "Mark done" })).toHaveCount(0);

  await page.goto("/admin/curriculum/completion");
  await expect(page.locator("[data-module-report]")).toBeVisible();
  await shot(page, info, "admin-completion");
  const csv = await page.request.get("/api/admin/curriculum/completion");
  expect(csv.status()).toBe(200);
  const rows = parseCsv(await csv.text());
  expect(rows.length).toBeGreaterThan(0);
  expect(Object.keys(rows[0]!)).toEqual(["phase", "term", "subject", "subject_active", "module_sequence", "module", "lessons", "teachers_started", "teachers_completed"]);
  const planning = rows.find((r) => r.module === "Asking better questions")!;
  expect(planning.lessons).toBe("3");
  expect(Number(planning.teachers_started)).toBeGreaterThanOrEqual(1);
});

test("ASCEND participants: the journey names where she is; withdrawal wins over an older general consent", async ({ page }, info) => {
  const a = uat(1);
  await signInWith(page, a.email, a.password);
  await page.goto("/programmes");
  const journey = page.locator("[data-journey]");
  await expect(journey).toBeVisible();
  await expect(journey.locator('[aria-current="step"]')).toHaveCount(1);
  await expect(journey).not.toContainText(/score|pass mark|rank|%/i);
  if (phone(info)) await expectNoHorizontalOverflow(page);
  await shot(page, info, "ascend-journey");
  await signOut(page);

  // uat4: a verified general consent, then an ASCEND consent that was withdrawn: no questionnaire.
  const w = uat(4);
  await signInWith(page, w.email, w.password);
  await page.goto("/programmes/survey/baseline");
  await expect(page.locator("[data-survey-form]")).toHaveCount(0);
  await shot(page, info, "ascend-withdrawn");
  await signOut(page);

  // The dual-programme teacher has both: her RTT learning and her ASCEND journey.
  await signIn(page, "padma");
  await page.goto("/programmes");
  await expect(page.locator("[data-journey]")).toBeVisible();
  await page.goto("/rtt");
  await expect(page.locator('[role="progressbar"]').first()).toBeVisible();
});

test("refusals: a teacher has no curriculum admin, mentees list or someone else's reports; a member has no RTT", async ({ page }) => {
  await signIn(page, "tsering");
  for (const path of ["/admin/curriculum", "/admin/curriculum/completion"]) expect(["forbidden", "not_found", "login"]).toContain(await outcomeOf(page, path));
  expect((await page.request.get("/api/admin/curriculum/completion")).status()).toBe(403);
  expect(["forbidden", "not_found", "gated", "login"]).toContain(await outcomeOf(page, "/mentorship/attention"));
  await signOut(page);

  await signIn(page, "stanzin"); // a member: a trainer, not a teacher
  expect(["forbidden", "not_found", "login"]).toContain(await outcomeOf(page, "/rtt"));
  expect((await page.request.get("/api/admin/curriculum/completion")).status()).toBe(403);
});

// ── WCAG 2.2 AA, automated (axe-core 4.11, the copy eslint-plugin-jsx-a11y already installs; no new dependency) ──
// Runs inside the page content (#main-content): the new pages and components. Automated rules find roughly a
// third of real issues; keyboard and screen-reader checks stay manual (see the UAT guide).
const AXE = resolve(__dirname, "../../node_modules/.pnpm/axe-core@4.11.4/node_modules/axe-core/axe.min.js");
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
type Violation = { id: string; impact: string | null; help: string; nodes: Array<{ target: unknown[] }> };
async function axeScan(page: Page, info: TestInfo, name: string): Promise<void> {
  await page.addScriptTag({ path: AXE });
  const found = (await page.evaluate(async (tags) => {
    const root = document.querySelector("#main-content") ?? document.querySelector("main") ?? document.body;
    // @ts-expect-error axe is injected above
    const r = await window.axe.run(root, { runOnly: { type: "tag", values: tags } });
    return r.violations.map((v: any) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.map((n: any) => ({ target: n.target })) }));
  }, TAGS)) as Violation[];
  mkdirSync(SHOTS, { recursive: true });
  const { writeFileSync } = await import("node:fs");
  writeFileSync(resolve(SHOTS, `axe-${info.project.name}-${name}.json`), JSON.stringify(found, null, 2));
  expect(found.map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(" | ")}`), `axe on ${name}`).toEqual([]);
}

test("accessibility: teacher pages (Home, hub, subject, lesson, assignments)", async ({ page }, info) => {
  await signIn(page, "tsering");
  await page.goto("/dashboard");
  await axeScan(page, info, "teacher-home");
  await page.goto("/rtt");
  await axeScan(page, info, "teacher-hub");
  await page.locator('a[href*="/rtt/subject/"]').first().click();
  await axeScan(page, info, "teacher-subject");
  await page.goto("/dashboard");
  await page.locator('a[href*="/lesson/"]').first().click(); // Continue: the lessons on the subject page sit in folded module boxes
  await axeScan(page, info, "teacher-lesson");
  await page.goto("/programmes/assignments");
  await axeScan(page, info, "teacher-assignments");
});

test("accessibility: mentor list, curriculum admin and report, ASCEND journey", async ({ page }, info) => {
  await signIn(page, "anjali");
  await unlockSection(page, "mentorship", "/mentorship/attention");
  await axeScan(page, info, "mentor-attention");
  await signOut(page);
  await signIn(page, "progadmin");
  await page.goto("/admin/curriculum");
  await axeScan(page, info, "admin-curriculum");
  await page.goto("/admin/curriculum/completion");
  await axeScan(page, info, "admin-completion");
  await signOut(page);
  const a = uat(1);
  await signInWith(page, a.email, a.password);
  await page.goto("/programmes");
  await axeScan(page, info, "ascend-journey");
});
