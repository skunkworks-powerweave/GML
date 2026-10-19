// The administrator's journeys in the browser: onboarding a new person (a login
// whose password the administrator hands over, which she must replace before
// anything else), giving her a programme duty, the enrolment form's rule that a
// teacher is never enrolled in ASCEND, a new participant enrolled from the data
// grid, the Programmes panel on Home, and signing out.
//
// The steps run in order and share the demo data: run on a fresh
// `bash scripts/demo/up.sh --reset --no-app`. The new person's address is made
// unique per run, so a repeat on the same data creates a second one.
import { expect, test, type Page } from "@playwright/test";
import { navHrefs, signIn, signInWith, signOut } from "./support";


const run = Date.now().toString(36);
const NEWBIE = { name: "Tenzin Demo Volunteer", email: `volunteer-${run}@demo.gml.test`, initial: "", own: `Own-${run}-Pw!7x` };
const PARTICIPANT = { name: `Demo New Participant ${run}`, phone: "+919419100077" };
const ASCEND_ID = "00000000-0000-0000-0000-000000000102";
const RTT_ID = "00000000-0000-0000-0000-000000000101";

/** A fresh browser, as a different person would have: it shares nothing with the page under test. */
async function otherBrowser(browser: import("@playwright/test").Browser): Promise<{ page: Page; close: () => Promise<void> }> {
  const context = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  return { page: await context.newPage(), close: () => context.close() };
}

/** The whole number a Programmes-panel figure shows. */
async function figure(page: Page, key: string): Promise<number> {
  const text = await page.getByTestId("programmes-panel").locator(`[data-figure="${key}"]`).innerText();
  return Number(/(\d+)\s*$/.exec(text.trim())![1]);
}

/** Opens one of the data tables from the admin index (All tables), as the menu does. */
async function openTable(page: Page, table: string): Promise<void> {
  await page.goto("/admin");
  await page.locator('.page-body a[href^="/admin/data/"]').filter({ has: page.getByText(table, { exact: true }) }).click();
  await expect(page).toHaveURL(/\/admin\/data\/[a-z-]+$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(table);
}

/** Adds a row in the admin data grid form (the form is open on the page). */
async function addRow(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Add row" }).click();
}

test.describe.serial("Administrator journeys", () => {
  test("superadmin: creates a member login; the generated password is shown, to hand over", async ({ page }) => {
    await signIn(page, "superadmin");
    await page.goto("/admin/users");
    const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Create account" }) });
    await form.getByLabel("Email").fill(NEWBIE.email);
    await form.getByLabel("Full name").fill(NEWBIE.name);
    await form.getByLabel("Role").selectOption({ label: "Member" });

    // The password is made here, in plain sight, so it can be read out.
    const password = form.locator('input[name="password"]');
    await expect(password).toHaveAttribute("type", "text");
    await form.getByRole("button", { name: "Generate" }).click();
    NEWBIE.initial = await password.inputValue();
    expect(NEWBIE.initial.length).toBeGreaterThanOrEqual(8);
    await form.getByRole("button", { name: "Create account" }).click();

    const created = page.getByRole("status").filter({ hasText: `Created ${NEWBIE.email}.` });
    await expect(created).toBeVisible();
    await expect(created).toContainText("they will be asked to choose their own when they first sign in");
    const listed = page.locator("div, li, tr").filter({ hasText: NEWBIE.email }).filter({ hasText: "Member" }).last();
    await expect(listed).toContainText("never signed in");
  });

  test("the new person signs in, is sent to choose her own password first, then reaches Home", async ({ browser }) => {
    const { page, close } = await otherBrowser(browser);
    try {
      await signInWith(page, NEWBIE.email, NEWBIE.initial);
      // Every page leads back to Settings until she has replaced the password.
      await expect(page.getByTestId("password-required-banner")).toContainText("Choose your own password to continue");
      await expect(page.getByText("Menu locked. Choose your own password in Settings to open it.")).toBeVisible();
      await page.goto("/dashboard");
      await expect(page).toHaveURL(/\/settings/);
      await page.goto("/programmes");
      await expect(page).toHaveURL(/\/settings/);

      // A wrong current password changes nothing.
      await page.locator('input[name="currentPassword"]').fill("not-the-password-1");
      await page.locator('input[name="newPassword"]').fill(NEWBIE.own);
      await page.locator('input[name="confirmPassword"]').fill(NEWBIE.own);
      await page.getByRole("button", { name: "Change password" }).click();
      await expect(page.getByRole("alert").filter({ hasText: "That is not your current password." })).toBeVisible();

      await page.locator('input[name="currentPassword"]').fill(NEWBIE.initial);
      await page.locator('input[name="newPassword"]').fill(NEWBIE.own);
      await page.locator('input[name="confirmPassword"]').fill(NEWBIE.own);
      await page.getByRole("button", { name: "Change password" }).click();
      await expect(page.getByTestId("password-changed-continuing")).toContainText("Password changed.");
      await page.getByTestId("password-changed-go").click();

      await expect(page).toHaveURL(/\/dashboard/);
      await expect(page.getByRole("heading", { level: 1 })).toContainText(/Good (morning|afternoon|evening), Tenzin\./);
      await expect(page.getByText("Nothing pending — your queue is clear.")).toBeVisible();
      // A member with no duties: no Training, no Programmes, no admin.
      const offered = await navHrefs(page);
      for (const href of ["/training", "/programmes", "/admin"]) expect(offered).not.toContain(href);
      // Now the whole app opens to her, and the old password is dead.
      await page.goto("/inbox");
      await expect(page).toHaveURL(/\/inbox/);
      await signOut(page);
      await page.locator('input[type="email"]').fill(NEWBIE.email);
      await page.locator('input[type="password"]').fill(NEWBIE.initial);
      await page.locator('button[type="submit"]').click();
      await expect(page).toHaveURL(/\/login/);
      await page.goto("/dashboard");
      await expect(page).toHaveURL(/\/login/);
    } finally {
      await close();
    }
  });

  // DEFECT (minor): straight after the first sign-in with an administrator-set password the address bar still
  // reads /dashboard and the breadcrumb says Dashboard, while the page shown is Settings (the redirect happens
  // inside a client navigation; a reload goes to /settings?password=required). See the report, "Defects found".
  test.fixme("DEFECT: first sign-in with an administrator's password leaves the address at /dashboard while Settings is shown", async ({ browser }) => {
    const { page, close } = await otherBrowser(browser);
    try {
      await signInWith(page, NEWBIE.email, NEWBIE.initial);
      await expect(page).toHaveURL(/\/settings/);
    } finally {
      await close();
    }
  });

  test("superadmin: gives her a programme_staff support role for ASCEND in the data grid, and she sees Training on her next page", async ({ page, browser }) => {
    const person = await otherBrowser(browser);
    try {
      await signInWith(person.page, NEWBIE.email, NEWBIE.own);
      await expect(person.page).toHaveURL(/\/dashboard/);
      expect(await navHrefs(person.page)).not.toContain("/training");

      await signIn(page, "superadmin");
      await openTable(page, "Programme staff");
      const before = await page.locator("tbody tr").count();
      await page.locator('select[name="userId"]').first().selectOption({ label: `${NEWBIE.name} <${NEWBIE.email}>` });
      await page.locator('select[name="programmeId"]').first().selectOption({ label: "ASCEND" });
      await page.locator('select[name="staffRole"]').first().selectOption({ label: "support" });
      await addRow(page);
      const row = page.locator("tbody tr").filter({ hasText: NEWBIE.name });
      await expect(row).toHaveCount(1);
      await expect(row).toContainText("ASCEND");
      await expect(row).toContainText("support");
      await expect(page.locator("tbody tr")).toHaveCount(before + 1);

      // Her next page, in the session she already has.
      await person.page.goto("/dashboard");
      expect(await navHrefs(person.page)).toContain("/training");
      await person.page.goto("/training");
      await expect(person.page.getByRole("heading", { level: 1 })).toHaveText("Training");
      // A support role names no session, so she is on none yet and takes no attendance.
      await expect(person.page.getByText("You have no training duties at the moment.")).toBeVisible();
      await expect(person.page.getByRole("link", { name: "Take attendance" })).toHaveCount(0);
    } finally {
      await person.close();
    }
  });

  test("progadmin: the enrolment form refuses a teacher in ASCEND, in words, and saves nothing", async ({ page }) => {
    await signIn(page, "progadmin");
    await openTable(page, "Programme enrolments");
    const rows = await page.locator("tbody tr").count();
    await page.locator('select[name="programmeId"]').first().selectOption({ label: "ASCEND" });
    await page.locator('select[name="cohortId"]').first().selectOption({ label: "ASCEND · ASCEND 0.1" });
    await page.locator('select[name="teacherId"]').first().selectOption({ label: "Fatima Bano" });
    await addRow(page);
    // Said under the field and again over the button.
    const refusal = /ASCEND enrols ASCEND participants, not teachers\. A teacher who leads a school joins through an ASCEND participant profile linked to her login\./;
    await expect(page.getByText(refusal)).toHaveCount(2);
    await expect(page.getByRole("alert").filter({ hasText: refusal })).toBeVisible();

    await openTable(page, "Programme enrolments");
    await expect(page.locator("tbody tr")).toHaveCount(rows);
    // The other way round is refused too: an ASCEND participant in RTT.
    await page.locator('select[name="programmeId"]').first().selectOption({ label: "Refresher Teacher Training" });
    await page.locator('select[name="cohortId"]').first().selectOption({ label: "RTT · All RTT participants" });
    await page.locator('select[name="ascendParticipantId"]').first().selectOption({ label: "Tashi Palmo" });
    await addRow(page);
    await expect(page.getByRole("alert").filter({ hasText: /enrols teachers, not ASCEND participants\. Choose the teacher instead\./ })).toBeVisible();
  });

  test("progadmin: creates a new ASCEND participant in the grid and enrols her; the cohort, Home and her page agree", async ({ page }) => {
    await signIn(page, "progadmin");
    await page.goto("/dashboard");
    const enrolled = await figure(page, "activeEnrolments");

    await openTable(page, "ASCEND participants");
    await page.locator('input[name="fullName"]').first().fill(PARTICIPANT.name);
    await page.locator('input[name="phone"]').first().fill(PARTICIPANT.phone);
    await page.locator('select[name="institutionKind"]').first().selectOption({ label: "a school on the roster" });
    await page.locator('select[name="schoolId"]').first().selectOption({ label: "GMS Khaltsi (GMS-KHA)" });
    await page.locator('select[name="designationId"]').first().selectOption({ label: "Headmaster" });
    await page.locator('input[name="roleJoinedYear"]').first().fill("2022");
    await page.locator('select[name="preferredTrainingLanguage"]').first().selectOption({ label: "English" });
    await addRow(page);
    const person = page.locator("tbody tr").filter({ hasText: PARTICIPANT.name });
    await expect(person).toHaveCount(1);
    await expect(person).toContainText("GMS Khaltsi");
    // Her zone, district and state were filled in from the school.
    await expect(person).toContainText("Khaltsi");
    await expect(person).toContainText("Leh");
    await expect(person).toContainText("Ladakh");

    await openTable(page, "Programme enrolments");
    await page.locator('select[name="programmeId"]').first().selectOption({ label: "ASCEND" });
    await page.locator('select[name="cohortId"]').first().selectOption({ label: "ASCEND · ASCEND 0.1" });
    await page.locator('select[name="ascendParticipantId"]').first().selectOption({ label: PARTICIPANT.name });
    await addRow(page);
    await expect(page.locator("tbody tr").filter({ hasText: PARTICIPANT.name })).toHaveCount(1);

    // The cohort lists her, active, with Webinar 1 still to be marked for her.
    await page.goto("/admin/programmes");
    await page.getByRole("link", { name: "ASCEND 0.1", exact: true }).click();
    const row = page.locator("li[data-enrolment-id]").filter({ hasText: PARTICIPANT.name });
    await expect(row).toHaveCount(1);
    await expect(row.locator(".chip").first()).toHaveText("Active");
    await expect(row).toContainText("No consent form");
    await row.getByRole("link", { name: PARTICIPANT.name }).click();
    await expect(page).toHaveURL(/\/admin\/programmes\/participants\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(PARTICIPANT.name);
    await expect(page.locator('[data-section="enrolments"]')).toContainText("ASCEND 0.1");
    await expect(page.locator('[data-section="login"]')).toContainText("No login is linked to this participant.");

    // Home counts her.
    await page.goto("/dashboard");
    expect(await figure(page, "activeEnrolments")).toBe(enrolled + 1);
  });

  test("superadmin: the Programmes panel on Home switches programme with its selector", async ({ page }) => {
    await signIn(page, "superadmin");
    await page.goto("/dashboard");
    const panel = page.getByTestId("programmes-panel");
    const choose = async (label: string) => {
      await panel.getByLabel("Programme").selectOption({ label });
      await panel.getByRole("button", { name: "Show" }).click();
    };

    // ASCEND is the default.
    await expect(panel.getByLabel("Programme")).toHaveValue(ASCEND_ID);
    const ascend = { enrolments: await figure(page, "activeEnrolments"), completions: await figure(page, "completions") };
    await expect(panel.locator('[data-figure="attendance"]')).toContainText(/\d+ of \d+/);
    await expect(panel.locator('[data-figure="sessionsHeld"]')).not.toContainText("—");

    await choose("Refresher Teacher Training");
    await expect(page).toHaveURL(new RegExp(`programme=${RTT_ID}`));
    await expect(panel.getByLabel("Programme")).toHaveValue(RTT_ID);
    const rtt = { enrolments: await figure(page, "activeEnrolments") };
    expect(rtt.enrolments).toBe(4);
    // RTT sessions are not held per cohort: no figures, and it says why.
    await expect(panel.locator('[data-figure="sessionsHeld"]')).toContainText("—");
    await expect(panel.locator('[data-figure="attendance"]')).toContainText("—");
    await expect(panel.getByText("RTT sessions are not held per cohort").first()).toBeVisible();

    await choose("All programmes");
    await expect(page).toHaveURL(/programme=all/);
    await expect(panel.getByLabel("Programme")).toHaveValue("all");
    expect(await figure(page, "activeEnrolments")).toBe(ascend.enrolments + rtt.enrolments);
    expect(await figure(page, "completions")).toBe(ascend.completions);
    // Each figure opens the page behind it.
    await expect(panel.locator('[data-figure="consentWaiting"] a')).toHaveAttribute("href", "/admin/programmes/consent");
    await expect(panel.locator('[data-figure="attemptsWaiting"] a')).toHaveAttribute("href", "/approvals?type=assignment_submission");

    await choose("ASCEND");
    await expect(panel.getByLabel("Programme")).toHaveValue(ASCEND_ID);
    expect(await figure(page, "activeEnrolments")).toBe(ascend.enrolments);
  });

  test("superadmin signs out; the app asks for sign-in again", async ({ page }) => {
    await signIn(page, "superadmin");
    await signOut(page);
    for (const path of ["/dashboard", "/admin", "/admin/users", "/approvals"]) {
      await page.goto(path);
      await expect(page, path).toHaveURL(/\/login/);
    }
  });
});
