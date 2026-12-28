// Cycle 1, letting people in: a list is checked by a programme admin and applied by a super admin; one new participant
// opens the login with a one-time code on a small phone, sends the consent form and the first questionnaire, and works
// through a lost connection, a second device and an ended sign-in; a renewal ends the old sign-in; a teacher who also
// takes part keeps the login. Run like 16-cycle1.spec.ts. Each run brings its own three invented people into the cohort C1-CHECK.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { account, expectNoHorizontalOverflow, pressAndConfirm, signIn, signInWith, signOut, skipTour } from "./support";
import { EN, faults, fresh, shot, signInAs } from "./workbook-support";

const words = (file: string) => JSON.parse(readFileSync(resolve(__dirname, `../../apps/web/src/i18n/locales/${file}.json`), "utf8"));
const LIST = words("en/admin").client.onboarding;
const CODE = words("en/programmes").client.signInCode;
const LOGIN = words("en").login;
const HOME = words("en/home");
const MEL = words("en/mel");
const CARD = MEL.client.membership;
const COHORT = "Automatic checks (leave alone)";
const run = Date.now().toString(36);
const people = [
  { name: `Invented Ready ${run}`, email: `ready.${run}@demo.gml.test`, phone: `90${Date.now().toString().slice(-8)}` },
  { name: `Invented Shared One ${run}`, email: `one.${run}@demo.gml.test`, phone: `80${Date.now().toString().slice(-8)}` },
  { name: `Invented Shared Two ${run}`, email: `two.${run}@demo.gml.test`, phone: `80${Date.now().toString().slice(-8)}` },
  { name: `Invented Unverified ${run}`, email: `not.${run}@demo.gml.test`, phone: `70${Date.now().toString().slice(-8)}` },
];
const csv = Buffer.from(["fullName,email,phone,identityVerified,institutionKind", ...people.map((p, i) => [p.name, p.email, p.phone, i === 3 ? "" : "yes", "na"].join(","))].join("\n"));
const main = (page: Page) => page.locator("#main-content");
const state = (page: Page, line: number) => page.getByTestId("onboarding-check").locator("tbody tr").nth(line - 2);
const given = { username: "", code: "", password: randomBytes(9).toString("base64url") };

const PHONE = { width: 360, height: 740 };

test.describe.configure({ mode: "serial" });

async function checkList(page: Page): Promise<string> {
  await page.goto("/admin/programmes/onboarding");
  await page.locator('select[name="cohortId"]').selectOption({ label: await page.locator('select[name="cohortId"] option', { hasText: COHORT }).innerText() });
  await page.locator('input[name="file"]').setInputFiles({ name: "list.csv", mimeType: "text/csv", buffer: csv });
  await page.getByRole("button", { name: LIST.check, exact: true }).click();
  return page.getByTestId("onboarding-fingerprint").innerText();
}

/** The page of the participant, by name. */
async function openParticipant(page: Page, name: string) {
  await page.goto(`/admin/data/ascend-participants?filter[fullName]=${encodeURIComponent(name)}`);
  await page.locator("tbody tr").filter({ hasText: name }).locator("a[href^='/admin/programmes/participants/']").first().click();
  await expect(page.locator("h1")).toContainText(name);
}

async function readCode(page: Page) {
  const box = page.getByTestId("sign-in-code-given");
  await expect(box).toBeVisible();
  const [username, code] = await box.locator(".mono").allInnerTexts();
  return { username: username!, code: code! };
}

/** The page of the code, filled in and sent. */
async function start(page: Page, username: string, code: string, password: string) {
  await page.goto("/login");
  await page.getByRole("link", { name: LOGIN.start.link }).click();
  await page.locator('input[name="username"]').fill(username);
  await page.locator('input[name="code"]').fill(code);
  await page.locator('input[name="password"]').fill(password);
  await page.locator('input[name="confirm"]').fill(password);
  await page.getByRole("button", { name: LOGIN.start.submit, exact: true }).click();
}

test("the list: a programme admin only checks; a super admin sees the same number, applies the ready row and releases a held one", async ({ browser }) => {
  test.setTimeout(180_000);
  const admin = await fresh(browser);
  await signIn(admin, "progadmin");
  const seen = await checkList(admin);
  for (const [line, word] of [[2, "new"], [3, "held"], [4, "held"], [5, "refused"]] as const) await expect(state(admin, line)).toHaveAttribute("data-state", word);
  await expect(admin.getByTestId("onboarding-not-you")).toHaveText(LIST.notYou);
  await expect(admin.getByRole("button", { name: /^Apply/ })).toHaveCount(0);
  await admin.context().close();

  const page = await fresh(browser);
  await signIn(page, "superadmin");
  expect(await checkList(page), "the same list has the same number for another administrator").toBe(seen);
  await shot(page, "cycle1-list-checked");
  await pressAndConfirm(page.getByRole("button", { name: "Apply this one row" }));
  const report = page.getByTestId("onboarding-report");
  await expect(report.locator('tr[data-outcome="created_login"]')).toContainText(people[0]!.name);
  await expect(report.locator('tr[data-outcome="waiting"]')).toHaveCount(2);
  await expect(state(page, 2)).toHaveAttribute("data-state", "unchanged");
  expect((await faults(page, "list")).filter((f) => !f.includes("no text for"))).toEqual([]);

  const held = page.getByTestId("onboarding-release").filter({ hasText: people[1]!.name });
  await held.locator("summary").click();
  await held.locator('select[name="proof"]').selectOption("document");
  await held.locator('input[name="seen"]').check();
  await held.locator('input[name="reason"]').fill("Seen in person, both use one phone");
  await pressAndConfirm(held.getByRole("button", { name: LIST.release.submit }));
  await expect(state(page, 3)).toHaveAttribute("data-state", "unchanged");
  await expect(state(page, 4)).toHaveAttribute("data-state", "held");
  await shot(page, "cycle1-list-applied");
  await page.context().close();
});

test("first sign-in on a small phone: a wrong code says nothing, the right one opens the login once", async ({ browser }) => {
  test.setTimeout(180_000);
  const admin = await fresh(browser);
  await signIn(admin, "progadmin");
  await openParticipant(admin, people[0]!.name);
  await admin.getByRole("button", { name: CODE.give.first }).click();
  Object.assign(given, await readCode(admin));
  await admin.reload();
  await expect(main(admin)).not.toContainText(given.code);
  await expect(main(admin)).toContainText(given.username);

  const phone = await fresh(browser, PHONE);
  await start(phone, given.username, "aaaaa-aaaaa", given.password);
  await expect(phone.getByRole("alert").filter({ hasText: LOGIN.start.error.refused })).toBeVisible();
  await expectNoHorizontalOverflow(phone);
  await shot(phone, "cycle1-start-refused-360");
  await start(phone, ` ${given.username.toUpperCase()} `, given.code, given.password);
  await expect(phone).toHaveURL(/\/(dashboard|login\/renewed)/);
  await skipTour(phone);
  await expect(main(phone)).toContainText(/consent/i);
  await shot(phone, "cycle1-first-home-360");
  await signOut(phone);

  // The code is used up; the username and the chosen password are what stays.
  await start(phone, given.username, given.code, "Another-password-9");
  await expect(phone.getByRole("alert").filter({ hasText: LOGIN.start.error.refused })).toBeVisible();
  await signInWith(phone, given.username, given.password);
  await expect(phone).toHaveURL(/\/dashboard/);

  // From now on a programme admin cannot open this login any more.
  await admin.reload();
  await expect(main(admin)).toContainText(CODE.why.used);
  await expect(admin.getByRole("button", { name: CODE.give.first })).toHaveCount(0);
  await admin.context().close();
  await phone.context().close();
});

const asNew = async (browser: Browser) => {
  const page = await fresh(browser, PHONE);
  await signInWith(page, given.username, given.password);
  return page;
};
/** The box of the first task ("The Personal Side of Communication": one text) and what the page says about saving. */
const TASK = "/programmes/learn/M1/M1-A01";
const text = (page: Page) => page.locator("main textarea").first();
const says = (page: Page, what: string) => expect(page.getByText(what, { exact: true }).first()).toBeVisible({ timeout: 40_000 });
const press = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();

test("the first day: without consent nothing can be sent; then the consent form and the 15 questions", async ({ browser }) => {
  test.setTimeout(240_000);
  const admin = await fresh(browser);
  await signIn(admin, "progadmin");
  await admin.goto("/admin/programmes/mel");
  const row = admin.locator("form[data-window$=':baseline']").filter({ hasText: COHORT });
  if ((await row.getAttribute("data-state")) !== "open") await row.getByRole("button", { name: MEL.dashboard.availability.open }).click();
  await expect(row).toHaveAttribute("data-state", "open");
  await admin.context().close();

  const page = await asNew(browser);
  await page.goto(TASK);
  await press(page, EN.page.start);
  await text(page).fill("Invented words before the consent form");
  await says(page, EN.client.saved);
  if (await page.getByRole("button", { name: EN.client.next, exact: true }).count()) await press(page, EN.client.next);
  await says(page, EN.client.consent);
  await expect(page.getByRole("link", { name: EN.client.consentLink })).toHaveAttribute("href", "/programmes/consent");
  await press(page, EN.client.submit);
  await expect(page.getByText(EN.client.consent, { exact: true }), "the page says why, and the server says it again").toHaveCount(2);
  await shot(page, "cycle1-no-consent-360");
  await page.reload();
  await expect(text(page), "still open, nothing was sent").toHaveValue("Invented words before the consent form");

  await page.goto("/programmes/consent");
  const form = page.locator("form[data-consent-form]");
  await expect(form.locator('[name="partA.email"]')).toHaveValue(people[0]!.email);
  for (const [name, value] of Object.entries({ fullName: people[0]!.name, designation: "Headteacher", zone: "Leh", institution: "Invented School", qualification: "B.Ed", totalExperienceYears: "11", "timeInCurrent.years": "2", "timeInCurrent.months": "3", mobile: "+91 90000 00008" }))
    await form.locator(`[name="partA.${name}"]`).fill(value);
  await form.locator('[name="partA.previousTraining"][value="no"]').check();
  for (const b of await form.locator('input[type="checkbox"]').all()) await b.check();
  await form.locator('[name="signerName"]').fill(people[0]!.name);
  await form.locator('[name="place"]').fill("Leh");
  await form.locator('button[type="submit"]').click();
  await expect(page.locator("[data-consent-form]")).toHaveCount(0);

  await page.goto("/programmes/survey/baseline");
  await expect(page.locator("[data-survey-form]")).toBeVisible();
  for (let i = 0; i < 8 && !(await page.locator("[data-review]").count()); i++) {
    const open = page.locator("[data-question]").filter({ hasNot: page.locator('input[type="radio"]:checked') });
    while (await open.count()) await open.first().locator('input[type="radio"][value="4"]').check();
    await page.locator("[data-survey-form] button.btn-primary").first().click();
    await page.waitForTimeout(400);
  }
  await expect(page.locator("[data-review-question]")).toHaveCount(15);
  await expectNoHorizontalOverflow(page);
  await page.locator("[data-submit]").click();
  await expect(page.getByText(MEL.survey.submitted.title).first()).toBeVisible();
  await page.goto("/dashboard");
  await shot(page, "cycle1-home-after-first-day-360");
  await page.context().close();
});

test("trouble while writing: no connection, a second device, an ended sign-in, another person on the same phone", async ({ browser }) => {
  test.setTimeout(300_000);
  const page = await asNew(browser);
  await page.goto(TASK);
  await expect(text(page)).toHaveValue("Invented words before the consent form");
  await page.context().setOffline(true);
  await text(page).fill("Written without a connection");
  await says(page, EN.client.waiting);
  await shot(page, "cycle1-offline-360");
  await page.context().setOffline(false);
  await says(page, EN.client.saved);

  const desk = await fresh(browser);
  await signInWith(desk, people[0]!.email, given.password); // the address works beside the username
  await desk.goto(TASK);
  await expect(text(desk)).toHaveValue("Written without a connection");
  await text(desk).fill("Changed at the desk");
  await says(desk, EN.client.saved);
  await text(page).fill("Changed on the phone");
  const both = page.getByRole("group", { name: EN.client.conflict });
  await expect(both).toContainText("Changed at the desk", { timeout: 40_000 });
  await expect(both).toContainText("Changed on the phone");
  await expectNoHorizontalOverflow(page);
  await shot(page, "cycle1-two-devices-360");
  await both.getByRole("button", { name: EN.client.keepThere }).click();
  await says(page, EN.client.saved);
  await page.goto("/programmes/notes");
  await expect(main(page)).toContainText("Changed on the phone"); // the other text is kept for the author
  await desk.context().close();

  // The sign-in ends while the page is open; the text waits on the device.
  await page.goto(TASK);
  const cookies = await page.context().cookies();
  await page.context().clearCookies();
  await text(page).fill("Written after the sign-in ended");
  await page.waitForTimeout(8000);
  await page.context().addCookies(cookies.filter((c) => !/auth-token/.test(c.name)));

  // Somebody else signs in on this phone: nothing of it is on the screen.
  await signInAs(page, "asha");
  await page.goto(TASK);
  await expect(page.locator("body")).not.toContainText("Written after the sign-in ended");
  // Leaving asks first, and says whose text it may be. "No" keeps the text and the person signed in.
  const asked: string[] = [];
  page.on("dialog", (d) => { asked.push(d.message()); return d.dismiss(); });
  await page.goto("/dashboard");
  await page.getByRole("button", { name: /^sign out/i }).first().click();
  await expect.poll(() => asked).toEqual([HOME.client.signOut.discardUnsaved]);
  await expect(page).toHaveURL(/\/dashboard/);
  await page.context().clearCookies();
  await signInWith(page, given.username, given.password);
  await page.goto(TASK);
  await expect(text(page)).toHaveValue("Written after the sign-in ended");
  await says(page, EN.client.saved);

  // Submit, pressed twice in the same moment, is one submission.
  const next = page.getByRole("button", { name: EN.client.next, exact: true });
  if (await next.count()) await next.click();
  await page.getByRole("button", { name: EN.client.submit, exact: true }).dblclick();
  await expect(page.getByText(/^Submission received/).first()).toBeVisible();
  await page.goto("/programmes/assignments");
  await expect(main(page)).not.toContainText(/attempt 2/i);
  await page.context().close();
});

test("renewal by a super admin: the old password ends at once, the new code opens the login and says who renewed it", async ({ browser }) => {
  test.setTimeout(180_000);
  const page = await fresh(browser);
  await signIn(page, "superadmin");
  await openParticipant(page, people[0]!.name);
  await pressAndConfirm(page.getByRole("button", { name: CODE.give.renewal }));
  const fresher = await readCode(page);
  expect(fresher.username).toBe(given.username);
  await page.context().close();

  const phone = await fresh(browser, PHONE);
  await phone.goto("/login");
  await phone.locator('input[name="email"]').fill(given.username);
  await phone.locator('input[type="password"]').fill(given.password);
  await phone.locator('button[type="submit"]').click();
  await expect(phone.getByRole("alert").filter({ hasText: LOGIN.error.invalid_username })).toBeVisible();
  const next = randomBytes(9).toString("base64url");
  await start(phone, given.username, fresher.code, next);
  await expect(phone.locator("body")).toContainText(LOGIN.renewed.title);
  await shot(phone, "cycle1-renewed-360");
  await phone.context().close();
});

test("the membership card: the answer stays as chosen, and the person comes back into the same cohort", async ({ browser }) => {
  const page = await fresh(browser);
  await signIn(page, "superadmin");
  await page.goto("/admin/users");
  const card = page.getByTestId("admin-user-row").filter({ hasText: people[0]!.name }).getByTestId("membership-panel");
  const [yes, no] = [card.getByRole("radio", { name: CARD.yes, exact: true }), card.getByRole("radio", { name: CARD.no, exact: true })];
  const save = card.getByRole("button", { name: CARD.save });
  await no.check();
  await pressAndConfirm(save);
  await expect(card.getByRole("alert")).toContainText(MEL.membership.error.reason_required);
  await expect(no).toBeChecked();
  await card.getByLabel(CARD.reason).fill("Invented reason");
  await pressAndConfirm(save); // the box is not ticked yet: the reason must survive the refusal
  await expect(card.getByRole("alert")).toContainText(MEL.membership.error.confirm_required);
  await expect(card.getByLabel(CARD.reason)).toHaveValue("Invented reason");
  await card.getByRole("checkbox").check();
  await pressAndConfirm(save);
  await expect(card.getByRole("status")).toContainText(MEL.membership.ok.withdrawn);
  await expect(no).toBeChecked();
  await yes.check();
  await expect(card.getByLabel(CARD.cohort).locator("option:checked")).toHaveText(COHORT);
  await save.click();
  await expect(page.locator("[data-confirm-who]")).toHaveText(`${people[0]!.name}, ${COHORT}`);
  await page.locator("[data-confirm-ok]").click();
  await expect(card.getByRole("status")).toContainText(MEL.membership.ok.reopened);
  await expect(yes).toBeChecked();
  await page.context().close();
});

test("a teacher who also takes part: signs in as always, has both kinds of learning, and gets no code", async ({ browser }) => {
  const page = await fresh(browser);
  await signIn(page, "tsering");
  await expect(main(page)).toContainText(/Plan a session/);
  await expect(main(page)).toContainText(/My learning\s*Module 1/i);
  await page.goto("/programmes/learn");
  await expect(main(page)).toContainText(/Module 1/);
  await page.goto("/rtt");
  await expect(page.locator("h1")).toBeVisible();
  await page.context().close();

  const admin = await fresh(browser);
  await signIn(admin, "superadmin");
  await openParticipant(admin, account("tsering").name);
  await expect(main(admin)).toContainText(CODE.why.not_simple);
  for (const b of [CODE.give.first, CODE.give.renewal]) await expect(admin.getByRole("button", { name: b })).toHaveCount(0);
  await admin.context().close();
});

test("a participant cannot reach what lets people in", async ({ browser }) => {
  const page = await fresh(browser);
  await signInAs(page, "asha");
  for (const path of ["/admin/programmes/onboarding", "/admin/data/ascend-participants", "/programmes/review", "/admin/users"]) {
    const res = await page.goto(path);
    expect([403, 404].includes(res!.status()) || /\/(forbidden|dashboard)/.test(page.url()), path).toBe(true);
  }
  await page.context().close();
});
