// The journeys' screens on a phone, after 03 to 05 have run on desktop: each
// person opens the pages the demo shows on a phone (DEMO-SCRIPT's 📱 steps and
// the admin's review pages), each renders with nothing wider than the screen,
// and the pages that hold the journeys' results show them (consent verified,
// the approved attempt and its feedback, the trainer's decision in his queue,
// the marks on his read-only sheet, Home's figures). Read only: it opens pages
// and writes nothing beyond what any sign-in records.
import { expect, test, type Page } from "@playwright/test";
import { expectNoHorizontalOverflow, figure, signIn, unlockSection, type Key } from "./support";

const WEBINAR_1 = "Webinar 1: Leading learning";
const PLAN = "School improvement plan";

async function opens(page: Page, path: string, shows: string | RegExp): Promise<void> {
  await page.goto(path);
  // Visible text only: a filter's <option> can carry the same words.
  await expect(page.getByText(shows).filter({ visible: true }).first(), `${path} shows ${shows}`).toBeVisible();
  await expectNoHorizontalOverflow(page);
}

const PAGES: Array<[Key, string, string | RegExp]> = [
  ["tashi", "/dashboard", "Today"],
  ["tashi", "/programmes", "ASCEND 0.1"],
  ["tashi", "/programmes", "Received and verified."],
  ["tashi", "/programmes/assignments", PLAN],
  ["stanzin", "/training", WEBINAR_1],
  // The reviewer's queue (AP-E): what he sent back in 03.
  ["stanzin", "/approvals?status=changes_requested&type=assignment_submission", `${PLAN} · #1`],
  ["deachen", "/training", WEBINAR_1],
  ["rinchen", "/training", /Reading comprehension/],
  ["karma", "/training", /Reading comprehension/],
  ["padma", "/programmes", "ASCEND 0.1"],
  ["iqbal", "/training", /CPA/],
  ["progadmin", "/admin/programmes", "ASCEND 0.1"],
  ["progadmin", "/admin/programmes/consent", "Tashi Palmo"],
  ["progadmin", "/approvals", "Approvals"],
  ["superadmin", "/admin/programmes/reports", "ASCEND 0.1"],
];

for (const key of [...new Set(PAGES.map(([k]) => k))]) {
  test(`${key}: the journey's pages work on a phone and show what was saved`, async ({ page }) => {
    await signIn(page, key);
    for (const [, path, shows] of PAGES.filter(([k]) => k === key)) await opens(page, path, shows);
  });
}

test("tashi: her approved attempt opens on a phone, with the feedback on attempt 1", async ({ page }) => {
  await signIn(page, "tashi");
  await page.goto("/programmes/assignments");
  const plan = page.locator("li[data-assignment-id]").filter({ hasText: PLAN });
  await expect(plan).toContainText("Approved");
  await plan.getByRole("link", { name: "Open" }).click();
  await expect(page.locator("li[data-submission-id]").first()).toBeVisible();
  await expect(page.getByText("Add how you will measure the goal each month").first()).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test("stanzin: the Webinar 1 sheet on a phone holds the marks the admin took, read only", async ({ page }) => {
  await signIn(page, "stanzin");
  await page.goto("/training");
  await page.locator("li[data-session-id]").filter({ hasText: WEBINAR_1 }).getByRole("link", { name: "View attendance" }).click();
  await expect(page).toHaveURL(/\/attendance\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId("attendance-tally")).toContainText("1 present · 1 late · 1 absent");
  await expect(page.getByText("Attendance is recorded and corrected by GML administrators. This is a read-only view.")).toBeVisible();
  await expect(page.getByRole("radio")).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
});

test("superadmin: Home's Programmes panel on a phone counts what the journeys did", async ({ page }) => {
  await signIn(page, "superadmin");
  await page.goto("/dashboard");
  // ASCEND by default: Tashi completed (03); active are Padma, Phuntsog, 05's new and onboarded
  // participants in ASCEND 0.1, and demo B's Sonam, whose automatic completion 05 revoked.
  expect(await figure(page, "completions")).toBe(1);
  expect(await figure(page, "activeEnrolments")).toBe(5);
  await expectNoHorizontalOverflow(page);
});

test("anjali: Mentorship on a phone, behind its section password", async ({ page }) => {
  await signIn(page, "anjali");
  await unlockSection(page, "mentorship", "/mentorship");
  await expect(page.getByText("Tsering Dolma").first()).toBeVisible();
  await expectNoHorizontalOverflow(page);
});
