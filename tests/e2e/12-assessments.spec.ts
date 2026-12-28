// Assessments in a real browser: an administrator writes a quiz of the programme in the form, by keyboard on a 360 pixel
// screen, moves a question, approves it and switches it on; a participant takes it on a phone; the report says nothing
// about fewer than 5 people and the list names her; a practice quiz stores nothing; every page in three languages and at
// 320 pixels, which is a 1280 pixel screen at 400 % (WCAG 1.4.10). Questions are invented. It makes its own quizzes, so a second run needs other addresses: E2E_RUN.
import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expectNoHorizontalOverflow, outcomeOf, pressAndConfirm, signIn } from "./support";
import { faults, fresh, person, shot, signInAs, tabTo } from "./workbook-support";

const words = (file: string, lang = "en") => JSON.parse(readFileSync(resolve(__dirname, `../../apps/web/src/i18n/locales/${lang}/${file}.json`), "utf8"));
const A = words("adminData").quizzes;
const F = words("adminData").client.questionForm;
const P = words("adminData").client.problems;
const NEW = words("adminData").client.newQuiz;
const R = words("rtt").client.quizRunner;
const L = words("programmes").assessments;

const RUN = process.env.E2E_RUN ?? "1";
const TITLE = `Invented check ${RUN}`;
const SLUG = `invented-check-${RUN}`;
const PHONE = { width: 360, height: 740 };
const HER = "stanzin2";

test.describe.configure({ mode: "serial" });

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const n = (text: string, values: Record<string, string | number>) => Object.entries(values).reduce((s, [k, v]) => s.replace(`{${k}}`, String(v)), text);
const question = (page: Page, i: number) => page.locator("fieldset[data-q]").nth(i);
const language = async (page: Page, uiLanguage: string) => {
  const r = await page.evaluate((body) => fetch("/api/user-prefs", { method: "PUT", headers: { "content-type": "application/json" }, body }).then((x) => x.status), JSON.stringify({ uiLanguage }));
  expect(r, `language ${uiLanguage}`).toBe(200);
};
let quiz = "";

async function write(page: Page, i: number, prompt: string, options: string[], right: number[]) {
  const q = question(page, i);
  await q.getByRole("textbox", { name: F.prompt, exact: true }).fill(prompt);
  for (let j = 0; j < options.length; j++) {
    if (j > 1) await q.getByRole("button", { name: F.addOption, exact: true }).click();
    await q.getByRole("textbox", { name: n(F.option, { n: j + 1 }), exact: true }).fill(options[j]!);
    if (right.includes(j)) await q.getByRole("checkbox").nth(j).check();
  }
}

test("an administrator writes, moves, approves and switches on a programme quiz on a 360 pixel screen", async ({ browser }) => {
  test.setTimeout(240_000);
  const page = await fresh(browser, PHONE);
  await signIn(page, "progadmin");
  await page.goto("/admin/quizzes");
  const found = await faults(page, "list 360");
  await page.getByTestId("new-quiz-open").click().catch(() => undefined);
  const form = page.getByTestId("new-quiz-form");
  await form.getByLabel(NEW.title, { exact: true }).fill(TITLE);
  await form.locator('input[name="slug"]').fill(SLUG);
  await form.locator('select[name="programmeId"]').selectOption({ index: 1 });
  await button(page, NEW.create).click();
  await expect(page).toHaveURL(/\/admin\/quizzes\/[0-9a-f-]{36}$/);
  quiz = page.url().split("/").pop()!;

  // By keyboard: the first question, and what is wrong with it in words.
  await tabTo(page, button(page, F.addQuestion));
  await page.keyboard.press("Enter");
  await expect(page.getByText(n(P.empty_prompt, { n: 1 }), { exact: true })).toBeVisible();
  await tabTo(page, question(page, 0).getByRole("textbox", { name: F.prompt, exact: true }));
  await page.keyboard.type("Which colour is the sky on a clear day?");
  await write(page, 0, "Which colour is the sky on a clear day?", ["Blue", "Green"], [0]);
  await button(page, F.addQuestion).click();
  await write(page, 1, "Which of these are fruits?", ["Apple", "Stone", "Apricot"], [0, 2]);
  await expect(page.getByText(n(P.no_answer, { n: 2 }), { exact: true })).toHaveCount(0);
  found.push(...(await faults(page, "form 360")));
  await shot(page, "assessment-form-360");
  await button(page, F.save).click();
  await expect(page.getByText("Saved: 2 questions.", { exact: true })).toBeVisible();

  // The second question goes up; the keyboard stays on it.
  const up = question(page, 1).getByRole("button", { name: n(F.upNamed, { n: 2 }), exact: true });
  await tabTo(page, up);
  await page.keyboard.press("Enter");
  await expect(question(page, 0).getByRole("textbox", { name: F.prompt, exact: true })).toHaveValue("Which of these are fruits?");
  expect(await question(page, 0).evaluate((e) => e.contains(document.activeElement)), "the focus stays on the question that moved").toBe(true);
  await expect(page.getByText("Saved: 2 questions.", { exact: true }), "the new order is not saved yet").toHaveCount(0);
  await button(page, F.save).click();
  await expect(page.getByText("Saved: 2 questions.", { exact: true })).toBeVisible();
  await page.reload();
  await expect(question(page, 0).getByRole("textbox", { name: F.prompt, exact: true })).toHaveValue("Which of these are fruits?");

  await page.getByRole("link", { name: A.detail.approve, exact: true }).first().click();
  await expect(page.locator("h1")).toHaveText(n(A.approve.title, { quiz: TITLE }));
  found.push(...(await faults(page, "approve 360")));
  await shot(page, "assessment-approve-360");
  await page.getByLabel(A.approve.note, { exact: true }).fill("Invented note");
  await button(page, n(A.approve.button, { n: 1 })).click();
  await expect(page.getByText(n(A.approve.doneOff, { n: 1 }), { exact: true })).toBeVisible();

  // Switched on under Advanced: the same JSON as before, with one word changed.
  await page.goto(`/admin/quizzes/${quiz}`);
  await page.getByText(A.detail.advanced, { exact: true }).click();
  const json = page.locator("textarea").filter({ hasText: '"passThreshold"' });
  await json.fill((await json.inputValue()).replace('"active": false', '"active": true'));
  await button(page, words("adminData").client.quizEditor.save).click();
  await expect.poll(async () => (await page.request.get(`/admin/quizzes/${quiz}`)).text()).toContain("&quot;active&quot;: true");
  expect(found).toEqual([]);
});

test("a participant takes it on her phone; the report hides her, the list names her, others are refused", async ({ browser }) => {
  test.setTimeout(240_000);
  const her = await fresh(browser, PHONE);
  await signInAs(her, HER);
  await her.goto("/programmes/assessments");
  const found = await faults(her, "assessments 360");
  await shot(her, "assessments-360");
  await her.locator(`[data-assessment="${SLUG}"]`).getByRole("link", { name: L.take, exact: true }).click();
  await expect(her.getByText(R.chooseSeveral, { exact: true })).toBeVisible();
  found.push(...(await faults(her, "runner 360")));
  for (const right of ["Apple", "Apricot"]) await her.getByRole("button", { name: new RegExp(`\\b${right}\\b`) }).click();
  found.push(...(await faults(her, "runner picked 360")));
  await shot(her, "assessment-runner-360");
  await button(her, R.next).click();
  await her.getByRole("button", { name: /\bGreen\b/ }).click();
  await pressAndConfirm(her.getByRole("button", { name: new RegExp(`^(${R.submit}|${R.submitAnswers})$`) }));
  await expect(her).toHaveURL(/\/programmes\/assessments\/[a-z0-9-]+\/result\/[0-9a-f-]{36}$/);
  await expect(her.locator("#main-content")).toContainText("50");
  found.push(...(await faults(her, "result 360")));
  await shot(her, "assessment-result-360");
  await her.goto(`/programmes/assessments/${SLUG}/history`);
  found.push(...(await faults(her, "history 360")));

  const page = await fresh(browser, { width: 1280, height: 900 });
  await signIn(page, "progadmin");
  await page.goto(`/admin/quizzes/${quiz}/report`);
  await expect(page.getByText(A.report.tooFew, { exact: true })).toBeVisible();
  await expect(page.locator("#main-content table")).toHaveCount(0);
  found.push(...(await faults(page, "report 1280")));
  await shot(page, "assessment-report-1280");
  await page.goto(`/admin/quizzes/${quiz}/results`);
  await expect(page.locator("tbody tr").filter({ hasText: person(HER).name })).toContainText("50");
  found.push(...(await faults(page, "results 1280")));
  await shot(page, "assessment-results-1280");
  for (const path of [`/admin/quizzes/${quiz}`, `/admin/quizzes/${quiz}/approve`, `/admin/quizzes/${quiz}/report`, `/admin/quizzes/${quiz}/results`]) expect(await outcomeOf(her, path), path).toBe("forbidden");

  // An RTT teacher outside the programme does not get it.
  const other = await fresh(browser);
  await signIn(other, "tsering");
  expect(await outcomeOf(other, `/programmes/assessments/${SLUG}`)).not.toBe("shown");
  expect(found).toEqual([]);
});

test("a practice quiz explains each answer and stores nothing", async ({ browser }) => {
  test.setTimeout(180_000);
  const page = await fresh(browser, { width: 1280, height: 900 });
  await signIn(page, "progadmin");
  await page.goto(`/admin/quizzes/${quiz}/approve`);
  await page.getByLabel(A.approve.practice, { exact: true }).check();
  await button(page, n(A.approve.button, { n: 2 })).click();
  await expect(page.getByText(n(A.approve.done, { n: 2 }), { exact: true })).toBeVisible();

  const her = await fresh(browser, PHONE);
  await signInAs(her, HER);
  await her.goto("/programmes/assessments");
  await her.locator(`[data-assessment="${SLUG}"]`).getByRole("link", { name: L.practise, exact: true }).click();
  await her.getByRole("button", { name: /\bStone\b/ }).click();
  await button(her, R.check).click();
  await expect(her.getByText(R.incorrect, { exact: true })).toBeVisible();
  const found = await faults(her, "practice 360");
  await shot(her, "assessment-practice-360");
  await button(her, R.next).click();
  await her.getByRole("button", { name: /\bBlue\b/ }).click();
  await button(her, R.check).click();
  await button(her, R.finish).click();
  await expect(her.getByText(n(R.practiceDone, { right: 1, total: 2 }), { exact: true })).toBeVisible();
  await page.goto(`/admin/quizzes/${quiz}/results`);
  await expect(page.locator("tbody tr").filter({ hasText: person(HER).name }).locator("td").nth(2)).toHaveText("1");
  expect(found).toEqual([]);
});

test("every page of it in Hindi and Bhoti, and at 320 pixels", async ({ browser }) => {
  test.setTimeout(240_000);
  const found: string[] = [];
  const pages = [
    { who: "admin", paths: ["", "/approve", "/report", "/results"].map((p) => `/admin/quizzes/${quiz}${p}`) },
    { who: HER, paths: ["/programmes/assessments", `/programmes/assessments/${SLUG}`, `/programmes/assessments/${SLUG}/history`] },
  ];
  for (const { who, paths } of pages) {
    const page = await fresh(browser, PHONE);
    if (who === "admin") await signIn(page, "progadmin");
    else await signInAs(page, who);
    for (const locale of ["hi", "bo"]) {
      await language(page, locale);
      for (const path of paths) {
        await page.goto(path);
        await expect(page.locator("h1").first()).toBeVisible();
        found.push(...(await faults(page, `${path} ${locale}`)));
      }
    }
    await language(page, "en");
    await page.setViewportSize({ width: 320, height: 640 });
    for (const path of paths) {
      await page.goto(path);
      await expectNoHorizontalOverflow(page);
    }
  }
  expect(found).toEqual([]);
});
