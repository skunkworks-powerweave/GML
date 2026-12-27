// The administrator's journeys in the browser: onboarding a new person (a login
// whose password the administrator hands over, which she must replace before
// anything else), giving her a programme duty, the enrolment form's rule that a
// teacher is never enrolled in ASCEND, a new participant enrolled from the data
// grid, the Programmes panel on Home, and then what the approved rules added: a
// new teacher enrolled in RTT automatically (AP-A), a designation typed as text
// (AP-H), a completion rule turned on and completing someone live, then revoked
// (AP-J), participants onboarded from a CSV (AP-I), the consent retention dry
// run (AP-G), and signing out.
//
// The steps run in order and share the demo data: run on a fresh
// `bash scripts/demo/up.sh --reset --no-app`. The new people's addresses and
// names are made unique per run, so a repeat on the same data creates others.
import { readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { fetchHref, figure, istToday, navHrefs, openSheet, openTable, parseCsv, SEEDED_ACTIVE_TEACHERS, signIn, signInWith, signOut, pressAndConfirm } from "./support";


const run = Date.now().toString(36);
const NEWBIE = { name: "Tenzin Demo Volunteer", email: `volunteer-${run}@demo.gml.test`, initial: "", own: `Own-${run}-Pw!7x` };
const PARTICIPANT = { name: `Demo New Participant ${run}`, phone: "+919419100077" };
const TEACHER = { name: `Demo New Teacher ${run}`, phone: "+919419100066" };
/** The person the onboarding file creates, and the first password the admin hands her. */
const ONBOARDED = { name: `Demo Onboarded ${run}`, email: `onboarded-${run}@demo.gml.test`, phone: `+9194191${String(Date.now()).slice(-5)}`, handover: `Hand-${run}-Pw!4k` };
const ASCEND_ID = "00000000-0000-0000-0000-000000000102";
const RTT_ID = "00000000-0000-0000-0000-000000000101";
const DEMO_B = "ASCEND 0.1 demo B";
const DEMO_B_SESSION_2 = "Demo B session 2: Using data for school improvement";

/** A fresh browser, as a different person would have: it shares nothing with the page under test. */
async function otherBrowser(browser: import("@playwright/test").Browser): Promise<{ page: Page; close: () => Promise<void> }> {
  const context = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  return { page: await context.newPage(), close: () => context.close() };
}

/** Adds a row in the admin data grid form (the form is open on the page). */
async function addRow(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Add row" }).click();
}

/** Opens a row of the table on the page in the grid's Edit panel, and returns that panel. */
async function editRow(page: Page, row: string) {
  await page.locator("tbody tr").filter({ hasText: row }).getByRole("link", { name: "Edit", exact: true }).click();
  const panel = page.locator('section[data-row-panel="edit"]');
  await expect(panel).toBeVisible();
  return panel;
}

/** Opens a cohort's page from Programmes and cohorts. */
async function openCohort(page: Page, label: string): Promise<void> {
  await page.goto("/admin/programmes");
  await page.getByRole("link", { name: label, exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/programmes\/cohorts\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(label);
}

/** One person's row on a cohort page. */
const enrolmentRow = (page: Page, name: string) => page.locator("li[data-enrolment-id]").filter({ hasText: name });

/** Only a Super Admin lets somebody into ASCEND, back into it, or opens a participant's login (spec 175, D2). */
const ONLY_SUPER_ADMIN = /Only a Super Admin (lets somebody into ASCEND|can do that)/;

/** A Programmes-panel figure on Home for one programme. */
async function homeFigure(page: Page, programme: string, key: string): Promise<number> {
  await page.goto(`/dashboard?programme=${programme}`);
  return figure(page, key);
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
    // The form is ready for the next account: her starting password left with her (WT-04).
    // Its length, not its value, so a failure never prints the password.
    await expect.poll(async () => (await password.inputValue()).length, "the password box is empty after a create").toBe(0);
    const listed = page.locator("div, li, tr").filter({ hasText: NEWBIE.email }).filter({ hasText: "Member" }).last();
    await expect(listed).toContainText("never signed in");
  });

  test("the new person signs in, is sent to choose her own password first, then reaches Home", async ({ browser }) => {
    const { page, close } = await otherBrowser(browser);
    try {
      await signInWith(page, NEWBIE.email, NEWBIE.initial);
      // The sign-in itself goes to Settings, so the address names the page shown (it read /dashboard, ea9ebed).
      await expect(page).toHaveURL(/\/settings\?password=required$/);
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
      await expect(page.getByRole("heading", { level: 1 })).toContainText(/(Good (morning|afternoon|evening)|Late night), Tenzin\./);
      await expect(page.getByText("Nothing pending — your queue is clear.")).toBeVisible();
      // A member with no duties: no Training, no Programmes, no admin.
      const offered = await navHrefs(page);
      for (const href of ["/training", "/programmes", "/admin"]) expect(offered).not.toContain(href);
      // Now the whole app opens to her, and the old password is dead.
      await page.goto("/inbox");
      await expect(page).toHaveURL(/\/inbox/);
      await signOut(page);
      await page.locator('input[name="email"]').fill(NEWBIE.email);
      await page.locator('input[type="password"]').fill(NEWBIE.initial);
      await page.locator('button[type="submit"]').click();
      // Wait for the answer: navigating while the sign-in is in flight would abort it, and pass for any password.
      await expect(page.getByRole("alert").filter({ hasText: "Incorrect email or password." })).toBeVisible();
      await page.goto("/dashboard");
      await expect(page).toHaveURL(/\/login/);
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
      // A support role names no session, so she is on none yet, and support never reads attendance.
      await expect(person.page.getByText("You have no training duties at the moment.")).toBeVisible();
      await expect(person.page.getByRole("link", { name: "View attendance" })).toHaveCount(0);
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
    // Said over the button, naming the field as the form labels it (it read "teacherId: ..."), and under the field.
    const refusal = "ASCEND enrols ASCEND participants, not teachers. A teacher who leads a school joins through an ASCEND participant profile linked to her login.";
    await expect(page.getByRole("alert").filter({ hasText: `Teacher: ${refusal}` })).toBeVisible();
    await expect(page.getByText(refusal, { exact: true })).toBeVisible();
    // The form keeps what was chosen, so it can be corrected (the choices fell back to blank).
    await expect(page.locator('select[name="programmeId"]').first()).toHaveValue(ASCEND_ID);
    await expect(page.locator('select[name="teacherId"]').first().locator("option:checked")).toHaveText("Fatima Bano");

    await openTable(page, "Programme enrolments");
    await expect(page.locator("tbody tr")).toHaveCount(rows);
    // The other way round is refused too: an ASCEND participant in RTT.
    await page.locator('select[name="programmeId"]').first().selectOption({ label: "Refresher Teacher Training" });
    await page.locator('select[name="cohortId"]').first().selectOption({ label: "RTT · All RTT participants" });
    await page.locator('select[name="ascendParticipantId"]').first().selectOption({ label: "Tashi Palmo" });
    await addRow(page);
    await expect(page.getByRole("alert").filter({ hasText: /enrols teachers, not ASCEND participants\. Choose the teacher instead\./ })).toBeVisible();
  });

  test("progadmin creates a new ASCEND participant in the grid and may not enrol her; superadmin does; the cohort, Home and her page agree", async ({ page, browser }) => {
    await signIn(page, "progadmin");
    await page.goto("/dashboard");
    const enrolled = await figure(page, "activeEnrolments");

    await openTable(page, "ASCEND participants");
    await page.locator('input[name="fullName"]').first().fill(PARTICIPANT.name);
    await page.locator('input[name="phone"]').first().fill(PARTICIPANT.phone);
    await page.locator('select[name="institutionKind"]').first().selectOption({ label: "a school on the roster" });
    await page.locator('select[name="schoolId"]').first().selectOption({ label: "GMS Khaltsi (GMS-KHA)" });
    // Free text (AP-H, PLAN L-22): the designations list is gone.
    await page.locator('input[name="designation"]').first().fill("Headmaster");
    await page.locator('input[name="roleJoinedYear"]').first().fill("2022");
    await page.locator('select[name="preferredTrainingLanguage"]').first().selectOption({ label: "English" });
    await addRow(page);
    const person = page.locator("tbody tr").filter({ hasText: PARTICIPANT.name });
    await expect(person).toHaveCount(1);
    await expect(person).toContainText("GMS Khaltsi");
    await expect(person).toContainText("Headmaster");
    // Her zone, district and state were filled in from the school.
    await expect(person).toContainText("Khaltsi");
    await expect(person).toContainText("Leh");
    await expect(person).toContainText("Ladakh");

    const enrol = async (p: Page) => {
      await openTable(p, "Programme enrolments");
      await p.locator('select[name="programmeId"]').first().selectOption({ label: "ASCEND" });
      await p.locator('select[name="cohortId"]').first().selectOption({ label: "ASCEND · ASCEND 0.1" });
      await p.locator('select[name="ascendParticipantId"]').first().selectOption({ label: PARTICIPANT.name });
      await addRow(p);
    };
    await enrol(page);
    await expect(page.getByRole("alert").filter({ hasText: ONLY_SUPER_ADMIN }).first()).toBeVisible();
    await page.goto("/admin/data/programme-enrolments");
    await expect(page.locator("tbody tr").filter({ hasText: PARTICIPANT.name })).toHaveCount(0);
    const lead = await otherBrowser(browser);
    try {
      await signIn(lead.page, "superadmin");
      await enrol(lead.page);
      await expect(lead.page.locator("tbody tr").filter({ hasText: PARTICIPANT.name })).toHaveCount(1);
    } finally {
      await lead.close();
    }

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
    // Every active seeded teacher is enrolled in RTT-ALL (_post/024), and no journey has added one yet.
    expect(rtt.enrolments).toBe(SEEDED_ACTIVE_TEACHERS);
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

  test("progadmin: a teacher added in the Teachers table is enrolled in RTT at once: the RTT-ALL cohort lists her, her enrolment says so, and Home's RTT figure goes up by 1", async ({ page }) => {
    await signIn(page, "progadmin");
    expect(await homeFigure(page, RTT_ID, "activeEnrolments")).toBe(SEEDED_ACTIVE_TEACHERS);

    await openTable(page, "Teachers");
    const add = page.locator('form[data-form-mode="create"]');
    await add.locator('input[name="fullName"]').fill(TEACHER.name);
    await add.locator('select[name="schoolId"]').selectOption({ label: "GMS Khaltsi (GMS-KHA)" });
    await add.locator('input[name="phone"]').fill(TEACHER.phone);
    await addRow(page);
    await expect(page.locator("tbody tr").filter({ hasText: TEACHER.name })).toHaveCount(1);

    // Nobody enrolled her by hand: the RTT-ALL cohort lists her, active.
    await openCohort(page, "All RTT participants");
    await expect(enrolmentRow(page, TEACHER.name)).toHaveCount(1);
    await expect(enrolmentRow(page, TEACHER.name).locator(".chip").first()).toHaveText("Active");
    // Her enrolment's row says where it came from.
    await openTable(page, "Programme enrolments");
    const enrolment = page.locator("tbody tr").filter({ hasText: TEACHER.name });
    await expect(enrolment).toHaveCount(1);
    await expect(enrolment).toContainText("All RTT participants");
    await expect(enrolment).toContainText("added automatically with the teacher");

    expect(await homeFigure(page, RTT_ID, "activeEnrolments")).toBe(SEEDED_ACTIVE_TEACHERS + 1);
  });

  test("progadmin: types Phuntsog's designation, DIET Coordinator, in the participants table; the cohort page and its CSV show it", async ({ page }) => {
    const DESIGNATION = "DIET Coordinator";
    await signIn(page, "progadmin");
    await openTable(page, "ASCEND participants");
    const panel = await editRow(page, "Phuntsog Wangyal");
    await expect(panel.locator('input[name="designation"]')).toHaveValue("Principal");
    await panel.locator('input[name="designation"]').fill(DESIGNATION);
    await panel.getByRole("button", { name: "Save changes" }).click();
    await expect(panel.getByText("Row updated.")).toBeVisible();
    await page.goto("/admin/data/ascend-participants");
    await expect(page.locator("tbody tr").filter({ hasText: "Phuntsog Wangyal" })).toContainText(DESIGNATION);

    await openCohort(page, "ASCEND 0.1");
    await expect(enrolmentRow(page, "Phuntsog Wangyal").getByTestId("designation")).toHaveText(DESIGNATION);
    const csv = await fetchHref(page, page.getByRole("link", { name: "Download as CSV" }));
    expect(csv.status).toBe(200);
    const by = Object.fromEntries(parseCsv(csv.body.toString("utf8")).map((r) => [r.name, r]));
    expect(by["Phuntsog Wangyal"]).toMatchObject({ designation: DESIGNATION });
  });

  test("progadmin: turns Demo B completion on; marking Sonam present at the second session completes her automatically and Home counts it; superadmin alone revokes it, with a reason, which reopens her", async ({ page, browser }) => {
    await signIn(page, "progadmin");
    const completions = await homeFigure(page, ASCEND_ID, "completions");
    /** Sonam's block for the rule, on the demo B cohort page. */
    const rule = (p = page) => enrolmentRow(p, "Sonam Dolkar").locator("[data-rule-id]").filter({ hasText: "Completion requirements: Demo B completion" });

    // Off, as seeded: the page says what it would decide, and nothing completes.
    await openCohort(page, DEMO_B);
    await expect(rule()).toHaveAttribute("data-active", "false");
    await expect(rule()).toContainText("Automatic completion is off for this rule");
    await expect(enrolmentRow(page, "Sonam Dolkar").locator(".chip").first()).toHaveText("Active");

    await openTable(page, "Completion rules");
    const panel = await editRow(page, "Demo B completion");
    await panel.locator('select[name="active"]').selectOption("true");
    await panel.getByRole("button", { name: "Save changes" }).click();
    await expect(panel.getByText("Row updated.")).toBeVisible();

    // On, and not met yet: present at one of the two sessions it lists.
    await openCohort(page, DEMO_B);
    await expect(rule()).toHaveAttribute("data-active", "true");
    await expect(rule()).not.toContainText("Automatic completion is off");
    await expect(rule()).toContainText("Required sessions attended: 1 of 2 (50%), at least 80% needed");
    await expect(enrolmentRow(page, "Sonam Dolkar").locator(".chip").first()).toHaveText("Active");

    await openSheet(page, DEMO_B_SESSION_2);
    await page.locator("li[data-enrolment-id]").filter({ hasText: "Sonam Dolkar" }).getByRole("radio", { name: "Present", exact: true }).check();
    await page.getByRole("button", { name: "Save attendance" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Saved: 1 mark changed." })).toBeVisible();

    // The mark met the rule: she is completed, automatically, today.
    await openCohort(page, DEMO_B);
    await expect(enrolmentRow(page, "Sonam Dolkar").locator(".chip").first()).toHaveText("Completed");
    await expect(rule()).toHaveAttribute("data-met", "true");
    await expect(rule()).toContainText("Required sessions attended: 2 of 2 (100%)");
    await expect(rule().locator('[data-method="auto"]')).toContainText(`Completed automatically on ${istToday()}`);
    expect(await homeFigure(page, ASCEND_ID, "completions")).toBe(completions + 1);

    // Revoking would let her into ASCEND again: this administrator reads who may, and has no form for it.
    await openCohort(page, DEMO_B);
    await expect(rule().getByTestId("revoke-super-admin-only")).toHaveText(ONLY_SUPER_ADMIN);
    await expect(rule().getByRole("button", { name: "Revoke completion" })).toHaveCount(0);
    // A Super Admin needs a reason too; with one, her enrolment is open again and Home counts it no more.
    const lead = await otherBrowser(browser);
    try {
      await signIn(lead.page, "superadmin");
      await openCohort(lead.page, DEMO_B);
      const revoke = rule(lead.page).locator("form").filter({ has: lead.page.getByRole("button", { name: "Revoke completion" }) });
      await revoke.getByLabel("Why it is revoked").fill("Marked present at session 2 by mistake: she joined the recording later.");
      await pressAndConfirm(revoke.getByRole("button", { name: "Revoke completion" }));
      await expect(lead.page.getByRole("status").filter({ hasText: "Completion revoked." })).toBeVisible();
    } finally {
      await lead.close();
    }
    await openCohort(page, DEMO_B);
    await expect(enrolmentRow(page, "Sonam Dolkar").locator(".chip").first()).toHaveText("Active");
    // The rule never records it again by itself.
    await expect(rule()).toContainText("A completion under this rule was revoked: record any new one by hand");
    await expect(rule().locator("[data-completion-id]")).toHaveCount(0);
    expect(await homeFigure(page, ASCEND_ID, "completions")).toBe(completions);
  });

  test("progadmin checks a CSV of three rows for ASCEND 0.1 and superadmin applies it: a new person, Phuntsog matched, a bad row refused; the same file again changes nothing", async ({ page, browser }) => {
    await signIn(page, "progadmin");
    await page.goto("/admin/programmes");
    await page.getByRole("link", { name: "Onboard participants" }).click();
    await expect(page).toHaveURL(/\/admin\/programmes\/onboarding$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Onboard participants");
    await expect(page.getByTestId("onboarding-activation")).toContainText("Nobody knows the password of a new login.");

    // The sample downloads as the page shows it: a header of the file's columns, then example rows.
    const [sample] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download sample" }).click()]);
    expect(sample.suggestedFilename()).toBe("onboarding-sample.csv");
    const sampleText = readFileSync(await sample.path(), "utf8");
    expect(sampleText.trim()).toBe((await page.getByTestId("onboarding-sample").innerText()).trim());
    expect(sampleText.split(/\r?\n/)[0]).toMatch(/^fullName,email,phone,/);
    expect(parseCsv(sampleText).length).toBeGreaterThan(0);

    // A new person with an e-mail; Phuntsog by his name and phone, no e-mail; a row with neither.
    const file = Buffer.from(
      [
        "fullName,email,phone,identityVerified,institutionKind,institutionName,designation",
        `${ONBOARDED.name},${ONBOARDED.email},${ONBOARDED.phone},yes,institution,DIET Leh,Lecturer`,
        "Phuntsog Wangyal,,+919419100022,yes,na,,",
        "Demo No Contact,,,yes,na,,",
        "",
      ].join("\n"),
      "utf8",
    );
    /** Picks the cohort and the file and presses "Check only"; the check's number. */
    const check = async (p: Page) => {
      await p.goto("/admin/programmes/onboarding");
      await p.locator('select[name="cohortId"]').selectOption({ label: "ASCEND · ASCEND 0.1" });
      await p.locator('input[name="file"]').setInputFiles({ name: "onboarding.csv", mimeType: "text/csv", buffer: file });
      await p.getByRole("button", { name: "Check only", exact: true }).click();
      return p.getByTestId("onboarding-fingerprint").innerText();
    };
    const checked = (p: Page, name: string) => p.getByTestId("onboarding-check").locator("tr[data-state]").filter({ hasText: name });

    const number = await check(page);
    await expect(checked(page, ONBOARDED.name)).toHaveAttribute("data-state", "new");
    await expect(checked(page, "Phuntsog Wangyal")).toHaveAttribute("data-state", "unchanged");
    await expect(checked(page, "Phuntsog Wangyal")).toContainText("Already in this cohort (Active)");
    await expect(checked(page, "Demo No Contact")).toHaveAttribute("data-state", "refused");
    await expect(checked(page, "Demo No Contact")).toContainText("Give an email address or a phone number.");
    await expect(page.getByTestId("onboarding-not-you")).toContainText("Only Super Admin can apply this list.");
    await expect(page.getByRole("button", { name: /^Apply/ })).toHaveCount(0);

    const lead = await otherBrowser(browser);
    try {
      await signIn(lead.page, "superadmin");
      expect(await check(lead.page), "the same file has the same number for the other administrator").toBe(number);
      await pressAndConfirm(lead.page.getByRole("button", { name: "Apply this one row" }));
      const report = lead.page.getByTestId("onboarding-report");
      await expect(report.locator('tr[data-outcome="created_login"]')).toContainText(ONBOARDED.name);
      await expect(checked(lead.page, ONBOARDED.name)).toHaveAttribute("data-state", "unchanged");

      await check(lead.page);
      await expect(checked(lead.page, ONBOARDED.name)).toHaveAttribute("data-state", "unchanged");
      await expect(checked(lead.page, "Phuntsog Wangyal")).toHaveAttribute("data-state", "unchanged");
      await expect(lead.page.getByRole("button", { name: "Nothing to apply" })).toBeDisabled();
    } finally {
      await lead.close();
    }

    // She is enrolled once, with her profile as the file gave it, and a login that has never been used.
    await openCohort(page, "ASCEND 0.1");
    await expect(enrolmentRow(page, ONBOARDED.name)).toHaveCount(1);
    await expect(enrolmentRow(page, ONBOARDED.name).locator(".chip").first()).toHaveText("Active");
    await expect(enrolmentRow(page, ONBOARDED.name).getByTestId("designation")).toHaveText("Lecturer");
    // Phuntsog's profile is never overwritten: his designation is still the one typed in the grid.
    await expect(enrolmentRow(page, "Phuntsog Wangyal").getByTestId("designation")).toHaveText("DIET Coordinator");
    await enrolmentRow(page, ONBOARDED.name).getByRole("link", { name: ONBOARDED.name }).click();
    const login = page.locator('[data-section="login"]');
    await expect(login).toContainText(ONBOARDED.email);
    await expect(login).toContainText("Has never signed in");
    // She opens it herself with a one-time code; the way over Users is only offered where no code is given.
    await expect(login.locator('[data-section="sign-in-code"]').getByRole("button").first()).toBeVisible();
    await expect(login.getByRole("link", { name: "Set a first password on Users" })).toHaveCount(0);
  });

  test("the onboarded person cannot sign in until superadmin sets a first password on Users, which progadmin may not; then she signs in and lands on Settings", async ({ page, browser }) => {
    const person = await otherBrowser(browser);
    try {
      // Nobody knows the password the onboarding gave her login.
      await person.page.goto("/login");
      await person.page.locator('input[name="email"]').fill(ONBOARDED.email);
      await person.page.locator('input[type="password"]').fill(`Guess-${run}-1`);
      await person.page.locator('button[type="submit"]').click();
      await expect(person.page.getByRole("alert").filter({ hasText: "Incorrect email or password." })).toBeVisible();

      const row = page.getByTestId("admin-user-row").filter({ hasText: ONBOARDED.email });
      await signIn(page, "progadmin");
      await page.goto("/admin/users");
      await expect(row).toContainText("Member");
      await expect(row).toContainText("never signed in");
      await expect(row).toContainText("ASCEND participant: only a Super Admin sets the password");
      await expect(row.getByRole("button", { name: "Set password" })).toHaveCount(0);
      await signOut(page);
      await signIn(page, "superadmin");
      await page.goto("/admin/users");
      await row.getByRole("button", { name: "Set password" }).click();
      await row.locator('input[name="password"]').fill(ONBOARDED.handover);
      await row.getByRole("button", { name: "Save password" }).click();
      await expect(row.getByRole("status")).toContainText("Password set.");

      // The handed-over password works once, and only to choose her own.
      await signInWith(person.page, ONBOARDED.email, ONBOARDED.handover);
      await expect(person.page).toHaveURL(/\/settings\?password=required$/);
      await expect(person.page.getByTestId("password-required-banner")).toContainText("Choose your own password to continue");
    } finally {
      await person.close();
    }
  });

  test("superadmin and progadmin: the consent retention page is a dry run with no delete button, and changes neither the consent queue nor Home", async ({ page, browser }) => {
    for (const key of ["superadmin", "progadmin"] as const) {
      const admin = key === "superadmin" ? { page, close: async () => undefined } : await otherBrowser(browser);
      try {
        await signIn(admin.page, key);
        const waiting = await homeFigure(admin.page, ASCEND_ID, "consentWaiting");
        await admin.page.goto("/admin/programmes/consent");
        await expect(admin.page.getByText("Nothing is waiting.")).toBeVisible();
        await admin.page.getByRole("link", { name: "Retention" }).click();

        await expect(admin.page).toHaveURL(/\/admin\/programmes\/consent\/retention$/);
        await expect(admin.page.getByRole("heading", { level: 1 })).toHaveText("Consent form retention");
        const gate = admin.page.locator("[data-retention-gate]");
        await expect(gate).toHaveAttribute("data-retention-gate", "off");
        await expect(gate).toHaveText("Deleting originals is switched off. IT turns it on only after GML's written legal approval (see the runbook). Until then this page is a report only.");
        // Phuntsog is still taking part; Tashi completed today, so hers is not due for 90 days.
        await expect(admin.page.locator("tr[data-state]").filter({ hasText: "Phuntsog Wangyal" })).toContainText("Still taking part");
        await expect(admin.page.locator("tr[data-state]").filter({ hasText: "Tashi Palmo" })).toHaveAttribute("data-state", "not_yet");
        await expect(admin.page.locator('tr[data-state="due"]')).toHaveCount(0);
        await expect(admin.page.getByText("No originals are due for deletion.")).toBeVisible();
        // Nothing on the page deletes anything.
        await expect(admin.page.getByRole("button", { name: /Delete/ })).toHaveCount(0);
        await expect(admin.page.locator('input[name="confirm"]')).toHaveCount(0);

        await admin.page.goto("/admin/programmes/consent");
        await expect(admin.page.getByText("Nothing is waiting.")).toBeVisible();
        await expect(admin.page.locator("li[data-consent-id]").filter({ hasText: "Phuntsog Wangyal" })).toContainText("Verified");
        expect(await homeFigure(admin.page, ASCEND_ID, "consentWaiting")).toBe(waiting);
      } finally {
        await admin.close();
      }
    }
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
