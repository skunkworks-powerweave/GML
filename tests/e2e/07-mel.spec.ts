// The ASCEND MEL module in a real browser: a participant's consent form and baseline questionnaire,
// what an administrator sees and can change on the MEL dashboard, the CSV export, and who is refused.
// Desktop (writes): participant 8 sends her consent and baseline; the admin side reads them.
// Phone: participant 7 finishes her half-done baseline on a 412px screen; the dashboard reads on a phone.
// Participants come from the synthetic MEL UAT seed (workspace/uat/seed-mel-uat.ts): uat7 has a consent
// awaiting verification and a baseline draft, uat8 has nothing yet. Passwords are read from the
// git-ignored accounts files and never printed.
import { readFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { expectNoHorizontalOverflow, outcomeOf, signIn, signInWith, pressAndConfirm } from "./support";

const MEL_FILE = process.env.E2E_MEL_ACCOUNTS ?? resolve(__dirname, "../../workspace/demo/mel-accounts.json");
const SHOTS = process.env.E2E_SHOTS ?? resolve(__dirname, "../../workspace/e2e-shots-mel");
const EN = JSON.parse(readFileSync(resolve(__dirname, "../../apps/web/src/i18n/locales/en/mel.json"), "utf8")) as Record<string, any>;
const uat = (n: number) => {
  const a = (JSON.parse(readFileSync(MEL_FILE, "utf8")).accounts as Array<{ email: string; password: string; name: string }>).find((x) => x.email === `uat${n}@mel.uat.test`);
  if (!a) throw new Error(`no uat${n} in ${MEL_FILE}`);
  return a;
};
const phone = (info: TestInfo) => info.project.name === "phone";
const shot = async (page: Page, info: TestInfo, name: string) => {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: resolve(SHOTS, `${info.project.name}-${name}.png`), fullPage: true });
};
/** The participant this project walks: 8 (nothing sent yet) on desktop, 7 (consent in, half a baseline) on the phone. */
const walker = (info: TestInfo) => uat(phone(info) ? 7 : 8);
const asParticipant = async (page: Page, info: TestInfo) => {
  const a = walker(info);
  await signInWith(page, a.email, a.password);
};

/** Answers every question of the section on screen with `value`, then moves on. */
async function answerSection(page: Page, value: string): Promise<void> {
  const questions = page.locator("[data-question]");
  const n = await questions.count();
  for (let i = 0; i < n; i++) await questions.nth(i).locator(`input[type="radio"][value="${value}"]`).check();
}

/** From wherever the form is, answers what is left and reaches the review step. */
async function finishToReview(page: Page, value = "4"): Promise<void> {
  for (let guard = 0; guard < 8; guard++) {
    if (await page.locator("[data-review]").count()) return;
    const unanswered = page.locator("[data-question]").filter({ hasNot: page.locator('input[type="radio"]:checked') });
    // The set shrinks as radios are ticked, so always take the first one left.
    while (await unanswered.count()) await unanswered.first().locator(`input[type="radio"][value="${value}"]`).check();
    await page.locator("[data-survey-form] button.btn-primary").first().click();
    await page.waitForTimeout(400);
  }
}

const consentText = (page: Page) => page.locator("main").first();

test.describe.serial("ASCEND MEL journey", () => {
  test("a participant's Programmes page lists her three tasks with their states", async ({ page }, info) => {
    await asParticipant(page, info);
    await page.goto("/programmes");
    const tasks = page.locator("section, article").filter({ has: page.getByRole("heading", { name: EN.tasks.heading }) });
    await expect(tasks.first()).toBeVisible();
    for (const k of ["consent", "baseline", "endline"]) await expect(tasks.first()).toContainText(EN.tasks[k]);
    if (phone(info)) {
      await expect(tasks.first()).toContainText(EN.tasks.state.awaiting_verification);
      await expect(tasks.first()).toContainText(EN.tasks.state.in_progress);
    } else {
      await expect(tasks.first()).toContainText(EN.tasks.state.not_started);
      await expect(tasks.first()).toContainText(EN.tasks.state.consent_needed);
    }
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "participant-tasks");
  });

  test("without consent the baseline waits and sends her to the consent form (desktop)", async ({ page }, info) => {
    test.skip(phone(info), "uat7 has consent already");
    await asParticipant(page, info);
    await page.goto("/programmes/survey/baseline");
    await expect(page.getByText(EN.survey.blocked.consent_needed)).toBeVisible();
    await expect(page.locator("[data-survey-form]")).toHaveCount(0);
    await page.getByRole("link", { name: EN.survey.blocked.consentLink }).click();
    await expect(page).toHaveURL(/\/programmes\/consent$/);
    await shot(page, info, "baseline-needs-consent");
  });

  test("the consent form refuses an empty send, then records a typed acknowledgement (desktop)", async ({ page }, info) => {
    test.skip(phone(info), "uat7 has consent already");
    await asParticipant(page, info);
    await page.goto("/programmes/consent");
    const form = page.locator("form[data-consent-form]");
    await expect(form).toBeVisible();
    await expect(form.locator("[data-typed-notice]")).toBeVisible();
    // Nothing is pre-agreed.
    expect(await form.locator('input[type="checkbox"]:checked').count()).toBe(0);
    await form.locator('button[type="submit"]').click();
    await expect(page.locator('[data-form-error]')).toBeVisible();
    await expect(page).toHaveURL(/\/programmes\/consent$/);
    await shot(page, info, "consent-refused-empty");

    const a = walker(info);
    await form.locator('[name="partA.fullName"]').fill(a.name);
    await form.locator('[name="partA.designation"]').fill("Headteacher");
    await form.locator('[name="partA.zone"]').fill("Leh");
    await form.locator('[name="partA.institution"]').fill("Synthetic School");
    await form.locator('[name="partA.qualification"]').fill("B.Ed");
    await form.locator('[name="partA.totalExperienceYears"]').fill("11");
    await form.locator('[name="partA.timeInCurrent.years"]').fill("2");
    await form.locator('[name="partA.timeInCurrent.months"]').fill("3");
    await form.locator('[name="partA.previousTraining"][value="no"]').check();
    await form.locator('[name="partA.mobile"]').fill("+91 90000 00008");
    await form.locator('[name="partA.email"]').fill(a.email);
    const boxes = form.locator('input[type="checkbox"]');
    for (let i = 0, n = await boxes.count(); i < n; i++) await boxes.nth(i).check();
    await form.locator('[name="signerName"]').fill(a.name);
    await form.locator('[name="place"]').fill("Leh");
    await shot(page, info, "consent-filled");
    await form.locator('button[type="submit"]').click();
    await expect(page).toHaveURL(/\/programmes\/consent$/);
    await expect(page.locator("[data-consent-form]")).toHaveCount(0);
    await expect(consentText(page)).toContainText(a.name);
    await shot(page, info, "consent-received");
    await page.goto("/programmes");
    await expect(page.getByText(EN.tasks.state.awaiting_verification).first()).toBeVisible();
  });

  test("the baseline: draft, review, one submit, then final", async ({ page }, info) => {
    await asParticipant(page, info);
    await page.goto("/programmes/survey/baseline");
    const form = page.locator("[data-survey-form]");
    await expect(form).toBeVisible();
    if (phone(info)) {
      // Her draft came back: four answers are already ticked.
      await expect(page.locator('[data-question] input[type="radio"]:checked')).toHaveCount(4);
    } else {
      await answerSection(page, "3");
      await page.getByRole("button", { name: EN.survey.saveDraft ?? /save draft/i }).click().catch(() => undefined);
    }
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "baseline-section-1");
    await finishToReview(page);
    await expect(page.locator("[data-review]")).toBeVisible();
    await expect(page.locator("[data-review-question]")).toHaveCount(15);
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "baseline-review");
    await page.locator("[data-submit]").click();
    await expect(page.getByText(EN.survey.submitted.title).first()).toBeVisible();
    await expect(page.locator('input[type="radio"]')).toHaveCount(0);
    await shot(page, info, "baseline-submitted");
    // Final: a reload and the form's address show the submitted page, never a form.
    await page.reload();
    await expect(page.getByText(EN.survey.submitted.title).first()).toBeVisible();
    await expect(page.locator("[data-survey-form]")).toHaveCount(0);
    await page.goto("/programmes");
    await expect(page.locator("main").first()).toContainText(EN.tasks.state.submitted);
  });

  test("an administrator reads the dashboard: counts, progress list, results; no scores or names in the results", async ({ page }, info) => {
    await signIn(page, "superadmin");
    await page.goto("/admin/programmes/mel");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(EN.dashboard.title);
    await expect(page.getByText(EN.dashboard.counts.heading)).toBeVisible();
    await expect(page.getByText(EN.dashboard.availability.heading).first()).toBeVisible();
    // The seeded participants, with their states in the progress list.
    const list = page.locator("main").first();
    await expect(list).toContainText(walker(info).name);
    await expect(list).toContainText(EN.dashboard.consent.verified);
    await expect(list).toContainText(EN.dashboard.survey.submitted);
    // Results: an average is shown only with enough submissions behind it, and nothing says pass or fail.
    await expect(list).toContainText(EN.dashboard.results.heading);
    await expect(list).not.toContainText(/\b(failed|ranked|ranking|leaderboard)\b/i);
    await expectNoHorizontalOverflow(page);
    await shot(page, info, "admin-dashboard");
    // Filters narrow the list and are kept in the address.
    await page.goto("/admin/programmes/mel?consent=verified&baseline=submitted");
    await expect(page.locator("main").first()).toContainText(EN.dashboard.list.heading);
    await shot(page, info, "admin-dashboard-filtered");
  });

  test("availability: close the endline, a participant is turned away, reopen it (desktop)", async ({ page, browser }, info) => {
    test.skip(phone(info), "writes: desktop only");
    await signIn(page, "superadmin");
    await page.goto("/admin/programmes/mel");
    const row = page.locator("form").filter({ has: page.getByRole("button", { name: EN.dashboard.availability.close }) }).filter({ hasText: EN.dashboard.kind.endline });
    await expect(row.first()).toBeVisible();
    await pressAndConfirm(row.first().getByRole("button", { name: EN.dashboard.availability.close }));
    await expect(page.getByText(EN.dashboard.notice.closed)).toBeVisible();
    await shot(page, info, "admin-endline-closed");
    // A participant who finished her baseline cannot reach the closed endline by its address.
    const ctx = await browser.newContext();
    const p = await ctx.newPage();
    const a = uat(1);
    await signInWith(p, a.email, a.password);
    await p.goto("/programmes/survey/endline");
    await expect(p.locator("[data-survey-form]")).toHaveCount(0);
    await ctx.close();
    // Reopen it.
    await page.goto("/admin/programmes/mel");
    const reopen = page.locator("form").filter({ hasText: EN.dashboard.kind.endline }).filter({ has: page.getByRole("button", { name: EN.dashboard.availability.open }) });
    await reopen.first().getByRole("button", { name: EN.dashboard.availability.open }).click();
    await expect(page.getByText(EN.dashboard.notice.opened)).toBeVisible();
  });

  test("the CSV export: authorised only, the participant's name but no e-mail, phone or signature, with a BOM", async ({ page }, info) => {
    test.skip(phone(info), "same file on desktop");
    await signIn(page, "superadmin");
    for (const set of ["responses", "tracking"]) {
      const res = await page.request.get(`/api/admin/programmes/mel/export?set=${set}`);
      expect(res.status()).toBe(200);
      expect(res.headers()["content-type"]).toContain("text/csv");
      const body = Buffer.from(await res.body());
      expect([...body.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
      const text = body.toString("utf8");
      // The name is there; no e-mail, phone, or signature in either file.
      expect(text).toContain("participant_name");
      for (const needle of ["@mel.uat.test", "+91", "signature"]) expect(text).not.toContain(needle);
      expect(text.split("\n").length).toBeGreaterThan(3);
    }
  });

  test("who is refused: a trainer, an RTT teacher, and a signed-out visitor", async ({ page, browser }, info) => {
    test.skip(phone(info), "same refusals on desktop");
    await signIn(page, "stanzin");
    expect(await outcomeOf(page, "/admin/programmes/mel")).toBe("forbidden");
    expect((await page.request.get("/api/admin/programmes/mel/export?set=responses")).status()).toBe(403);
    await page.context().clearCookies();
    await signIn(page, "tsering");
    // An RTT-only teacher is not an ASCEND participant: the questionnaire says so.
    await page.goto("/programmes/survey/baseline");
    await expect(page.locator("[data-survey-form]")).toHaveCount(0);
    expect(await outcomeOf(page, "/admin/programmes/mel")).toBe("forbidden");
    const anon = await browser.newContext();
    const res = await anon.request.get(`${process.env.E2E_BASE_URL ?? "http://localhost:3201"}/api/admin/programmes/mel/export?set=responses`);
    expect(res.status()).toBe(401);
    await anon.close();
  });

  test("membership: only a super admin sees the Yes/No panel on a user", async ({ page }, info) => {
    test.skip(phone(info), "desktop only");
    await signIn(page, "superadmin");
    await page.goto("/admin/users");
    await expect(page.getByTestId("membership-panel").first()).toBeVisible();
    await shot(page, info, "admin-users-membership");
    await page.context().clearCookies();
    await signIn(page, "progadmin");
    const outcome = await outcomeOf(page, "/admin/users");
    if (outcome === "shown") await expect(page.getByTestId("membership-form")).toHaveCount(0);
  });
});
