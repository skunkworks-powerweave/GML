// The workbook pilot in a real browser: an administrator previews, publishes and releases an activity; a participant
// does all of it by keyboard on a 360 pixel screen; a paused participant writes in two browsers, is asked for changes
// and is approved; and who is refused. The questions come from the activity's own file (E2E_WORKBOOK), so the test
// does not depend on their wording. All people and texts are invented; passwords are read from the stack's private
// files and never printed.
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { tourForPath } from "../../apps/web/src/lib/tour/registry";
import { expectNoHorizontalOverflow, outcomeOf, pressAndConfirm, signIn, signInWith } from "./support";

type Text = { en: string };
type Block = { id: string; type: string; label?: Text; required?: boolean; options?: { id: string; label: Text }[]; showIf?: { block: string; is: string[] } };
const file = JSON.parse(readFileSync(process.env.E2E_WORKBOOK!, "utf8")) as { code: string; definition: { title: Text; parts: { id: string; title: Text; blocks: Block[] }[] } };
const EN = JSON.parse(readFileSync(resolve(__dirname, "../../apps/web/src/i18n/locales/en/workbook.json"), "utf8"));
const ADMIN = JSON.parse(readFileSync(resolve(__dirname, "../../apps/web/src/i18n/locales/en/workbookAdmin.json"), "utf8"));
const people = JSON.parse(readFileSync(process.env.E2E_ASCEND_ACCOUNTS!, "utf8")) as { key: string; email: string; password: string; name: string }[];
const person = (key: string) => {
  const a = people.find((p) => p.key === key);
  if (!a) throw new Error(`no '${key}' in the stack's accounts file`);
  return a;
};
const signInAs = (page: Page, key: string) => signInWith(page, person(key).email, person(key).password);

const SHOTS = process.env.E2E_SHOTS ?? resolve(__dirname, "../../workspace/e2e-shots-workbook");
const shot = async (page: Page, name: string) => {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: resolve(SHOTS, `${name}.png`), fullPage: true });
};

const { parts } = file.definition;
const blocks = parts.flatMap((p) => p.blocks);
const noteBlock = blocks.find((b) => b.type === "note")!;
const longBlock = blocks.find((b) => b.type === "longText" && !b.showIf)!;
const partOf = (id: string) => parts.findIndex((p) => p.blocks.some((b) => b.id === id));
const run = randomBytes(4).toString("hex");
const NOTE = `invented private note ${run}`;
const UNSENT = `invented unsent answer ${run}`;
const SENT = `invented sent answer ${run}`;
const box = (page: Page, id: string) => page.locator(`#wb-${id}`);
const partLine = (page: Page) => page.locator("[data-part]");
const next = (page: Page) => page.getByRole("button", { name: EN.client.next, exact: true });
const saved = (page: Page) => expect(page.getByText(EN.client.saved, { exact: true })).toBeVisible();
const activityPath = async (page: Page) => {
  await page.goto("/programmes/learn");
  await page.locator('a[href*="/programmes/learn/"]').filter({ hasText: file.definition.title.en }).first().click();
  await expect(page.locator("h1")).toContainText(file.definition.title.en);
  return page.url();
};
const goToPart = async (page: Page, index: number) => {
  for (let guard = 0; guard < parts.length; guard++) {
    const at = Number(/\d+/.exec(await partLine(page).innerText())![0]) - 1;
    if (at === index) return;
    await page.getByRole("button", { name: at < index ? EN.client.next : EN.client.back, exact: true }).click();
    await expect(partLine(page)).not.toHaveText(EN.client.partOf.replace("{current}", String(at + 1)).replace("{total}", String(parts.length)));
  }
  throw new Error(`part ${index + 1} was not reached`);
};
const fresh = async (browser: Browser, viewport?: { width: number; height: number }) => (await browser.newContext(viewport ? { viewport } : {})).newPage();

/** Presses Tab until the control has the focus: proof that it can be reached without a mouse. */
async function tabTo(page: Page, target: Locator): Promise<void> {
  for (let i = 0; i < 120; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  throw new Error("the control cannot be reached with the Tab key");
}

// The automated WCAG 2.2 AA rules of axe-core, as in 08-learning.spec.ts, on the content of the page.
const AXE = resolve(__dirname, "../../node_modules/.pnpm/axe-core@4.11.4/node_modules/axe-core/axe.min.js");
async function axe(page: Page): Promise<string[]> {
  await page.addScriptTag({ path: AXE });
  return page.evaluate(async () => {
    const root = document.querySelector("#main-content") ?? document.body;
    // @ts-expect-error axe is injected above
    const r = await window.axe.run(root, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
    return r.violations.map((v: any) => `${v.id}: ${v.nodes.map((n: any) => n.target.join(" ")).slice(0, 3).join(" | ")}`);
  });
}

/** What is wrong with a page at this width: accessibility rules, a page wider than the screen, words without a text. */
async function faults(page: Page, name: string): Promise<string[]> {
  const out = (await axe(page)).map((f) => `${name}: ${f}`);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (wide > 1) out.push(`${name}: ${wide} pixels wider than the screen`);
  const raw = /\b(?:workbook|workbookAdmin)\.[a-zA-Z.]+/.exec(await page.locator("#main-content").innerText());
  if (raw) out.push(`${name}: no text for ${raw[0]}`);
  return out;
}

test.describe.configure({ mode: "serial" });

// Runs before the activity is loaded: the loader needs the media record's id (written to E2E_MEDIA_ID). Needs the worker.
test("demo video: an administrator uploads it, records its rights, and adds captions, chapters and transcript", async ({ page }) => {
  const dir = process.env.E2E_VIDEO_DIR;
  test.skip(!dir, "no E2E_VIDEO_DIR");
  test.setTimeout(900_000);
  const read = (name: string) => readFileSync(resolve(dir!, name), "utf8");
  await signIn(page, "progadmin");
  await page.goto("/uploads?context=generic");
  await page.locator('input[type="file"][accept="video/*"]').setInputFiles(resolve(dir!, "eight-styles-demo.mp4"));
  await expect(page.getByText(/^ready$/i).first()).toBeVisible({ timeout: 840_000 });

  await page.goto("/admin/programmes/workbook/media");
  const add = page.locator('[data-tour="workbook-add-media"]');
  await add.locator('select[name="kind"]').selectOption("video");
  await add.locator('select[name="videoSubmissionId"]').selectOption({ index: 1 });
  await add.locator('input[name="title"]').fill("Eight leadership styles (demo)");
  await add.getByRole("button", { name: ADMIN.media.addButton }).click();
  await page.getByRole("link", { name: "Open record: Eight leadership styles (demo)" }).click();
  await page.locator('input[name="attribution"]').first().fill("DEMO made for testing, invented examples, computer voice");
  await page.locator('input[name="licence"]').first().fill("DEMO, not approved content");
  await page.getByRole("button", { name: ADMIN.media.approve }).click();
  await expect(page.getByText(ADMIN.done.saved, { exact: true })).toBeVisible();

  await page.locator('input[name="file"]').setInputFiles(resolve(dir!, "captions.en.vtt"));
  await page.getByRole("button", { name: ADMIN.media.saveCaptions }).click();
  await expect(page.getByText(/^English.*63/).first()).toBeVisible();
  const chapters = JSON.parse(read("chapters.json")) as { start: number; title: string }[];
  const clock = (n: number) => `${Math.floor(n / 60)}:${String(Math.floor(n % 60)).padStart(2, "0")}`;
  await page.locator('textarea[name="chapters"]').fill(chapters.map((c) => `${clock(c.start)} ${c.title}`).join("\n"));
  // The page is drawn anew after a save: what is typed before that is lost, so the new page is waited for.
  await page.locator('textarea[name="chapters"]').evaluate((e) => e.setAttribute("data-old", ""));
  await page.getByRole("button", { name: ADMIN.media.saveChapters }).click();
  await expect(page.locator('textarea[name="chapters"]:not([data-old])')).toHaveValue(new RegExp(chapters[1]!.title));
  await page.locator('textarea[name="text"][lang="en"]').fill(read("transcript.en.md").replace(/^#+ |\*\*/gm, ""));
  await page.getByRole("button", { name: ADMIN.media.saveTranscript }).first().click();
  await expect(page.locator('textarea[name="text"][lang="en"]')).toHaveValue(/eight styles/);
  await shot(page, "admin-media");
  writeFileSync(process.env.E2E_MEDIA_ID!, new URL(page.url()).searchParams.get("id")!);
});

test("administrator: previews at phone width, publishes, and releases to two cohorts", async ({ page }) => {
  await signIn(page, "progadmin");
  await page.goto("/admin/programmes/workbook");
  await page.getByRole("link", { name: new RegExp(file.code) }).click();
  await expect(page.getByText(ADMIN.activity.noProblems)).toBeVisible();
  await page.getByRole("link", { name: ADMIN.activity.phone }).click();
  await expect(page.locator("[data-player]").first()).toBeVisible();
  await shot(page, "admin-preview-phone");
  await expect(page.locator("[data-tour='workbook-publish']")).toBeVisible();
  await pressAndConfirm(page.getByRole("button", { name: ADMIN.activity.publish, exact: true }));
  await expect(page.getByText(ADMIN.done.published, { exact: true })).toBeVisible();

  for (const [cohort, policy] of [["ASCEND 0.2", "submit"], ["ASCEND 0.1", "approve"]] as const) {
    const release = page.locator("#releases");
    await release.locator('select[name="cohortId"]').selectOption({ label: cohort });
    await release.locator('select[name="donePolicy"]').last().selectOption(policy);
    await release.getByRole("button", { name: ADMIN.release.continue }).click();
    await expect(page.locator("[data-people]")).toBeVisible();
    const reason = page.locator('textarea[name="reason"]');
    if (await reason.count()) await reason.fill("Invented reason: first activity of the workbook");
    await page.getByRole("button", { name: ADMIN.release.send, exact: true }).click();
    await expect(page.getByText(ADMIN.done.released, { exact: true })).toBeVisible();
  }
  await shot(page, "admin-activity");
});

test("participant: all parts by keyboard alone on a 360 pixel screen, continued in a second browser, submitted", async ({ browser }) => {
  let page = await fresh(browser, { width: 360, height: 740 });
  await signInAs(page, "stanzin2");
  const url = await activityPath(page);
  await tabTo(page, page.getByRole("button", { name: EN.page.start, exact: true }));
  await page.keyboard.press("Enter");
  await expect(partLine(page)).toBeVisible();

  const half = partOf(longBlock.id);
  for (let i = 0; i < parts.length; i++) {
    await expect(partLine(page)).toContainText(`${i + 1}`);
    await expectNoHorizontalOverflow(page);
    for (const b of parts[i]!.blocks) {
      if (!(await box(page, b.id).count())) continue; // hidden, or nothing to answer
      if (b.type === "acknowledge") {
        await tabTo(page, box(page, b.id));
        await page.keyboard.press("Space");
        await expect(box(page, b.id)).toBeChecked();
      } else if (b.type === "choice") {
        // The first choice of a radio group takes the focus when none is chosen.
        const first = box(page, b.id).locator("input").first();
        await tabTo(page, first);
        await page.keyboard.press("Space");
        await expect(first).toBeChecked();
      } else if (b.type === "longText" || b.type === "note") {
        await tabTo(page, box(page, b.id));
        await page.keyboard.type(b.id === noteBlock.id ? NOTE : b.id === longBlock.id ? SENT : `invented text for ${b.id}`);
      }
    }
    await saved(page);
    if (i === half) {
      // Another browser, the same person: the same text at the same part.
      const other = await fresh(browser, { width: 360, height: 740 });
      await signInAs(other, "stanzin2");
      await other.goto(url);
      await expect(partLine(other)).toContainText(`${half + 1}`);
      await expect(box(other, longBlock.id)).toHaveValue(SENT);
      await shot(other, "participant-resumed-360");
      await page.context().close();
      page = other;
    }
    if (i < parts.length - 1) {
      await tabTo(page, next(page));
      await page.keyboard.press("Enter");
      await expect(partLine(page)).toContainText(`${i + 2}`);
    }
  }
  const check = page.locator("[data-check]");
  await expect(check).toContainText(SENT);
  await expect(check).not.toContainText(NOTE);
  await shot(page, "participant-check-360");
  await tabTo(page, page.getByRole("button", { name: EN.client.submit, exact: true }));
  await page.keyboard.press("Enter");
  await expect(page.getByText(/^Submission received/)).toBeVisible();
  await expect(page.locator("[data-player] textarea").filter({ hasText: SENT })).toHaveCount(0);
  await shot(page, "participant-submitted-360");
  await page.context().close();
});

test("paused participant: two browsers change one answer, both texts are kept, and the work is sent for review", async ({ browser }) => {
  const a = await fresh(browser);
  await signInAs(a, "paused");
  const url = await activityPath(a);
  await a.getByRole("button", { name: EN.page.start, exact: true }).click();
  await goToPart(a, partOf(longBlock.id));
  await box(a, longBlock.id).fill(SENT);
  await saved(a);

  const b = await fresh(browser);
  await signInAs(b, "paused");
  await b.goto(url);
  await expect(box(b, longBlock.id)).toHaveValue(SENT);
  await box(a, longBlock.id).fill(`${SENT} first browser`);
  await saved(a);
  await box(b, longBlock.id).fill(`${SENT} ${UNSENT}`);
  const conflict = b.getByRole("group", { name: EN.client.conflict });
  await expect(conflict).toContainText("first browser");
  await expect(conflict).toContainText(UNSENT);
  await shot(b, "participant-conflict");
  await conflict.getByRole("button", { name: EN.client.keepThere }).click();
  await saved(b);
  await expect(box(b, longBlock.id)).toHaveValue(`${SENT} first browser`);
  await a.context().close();

  await goToPart(b, partOf(noteBlock.id));
  await box(b, noteBlock.id).fill(NOTE);
  await saved(b);
  await b.goto("/programmes/notes");
  await expect(b.locator("body")).toContainText(NOTE);
  await expect(b.locator("body")).toContainText(UNSENT); // the text that lost, in her saved copies

  await b.goto(url);
  for (let i = 0; i < parts.length; i++) {
    await goToPart(b, i);
    for (const q of parts[i]!.blocks) {
      if (!(await box(b, q.id).count())) continue;
      if (q.type === "acknowledge" && !(await box(b, q.id).isChecked())) await box(b, q.id).check();
      if (q.type === "choice") await box(b, q.id).locator("input").first().check();
      if (q.type === "longText" && !(await box(b, q.id).inputValue())) await box(b, q.id).fill(`invented text for ${q.id}`);
    }
    await saved(b);
  }
  await b.getByRole("button", { name: EN.client.submit, exact: true }).click();
  await expect(b.getByText(/waiting for review/)).toBeVisible();
  await b.context().close();
});

test("video: captions on, a chapter seeks without starting it, it plays, and captions can be switched off", async ({ browser }) => {
  const video = blocks.find((b) => b.type === "video");
  test.skip(!process.env.E2E_VIDEO_DIR || !video, "no demo video");
  const page = await fresh(browser);
  await signIn(page, "progadmin");
  await page.goto("/admin/programmes/workbook");
  await page.getByRole("link", { name: new RegExp(file.code) }).click();
  await page.locator("[data-player]").getByRole("button", { name: EN.client.next, exact: true }).click();
  const frame = page.locator("[data-video]");
  await expect(frame).toContainText(EN.client.demoMedia);
  const element = frame.locator("video");
  const at = () => element.evaluate((v: HTMLVideoElement) => v.currentTime);
  await expect.poll(() => element.evaluate((v: HTMLVideoElement) => v.readyState), { timeout: 60_000 }).toBeGreaterThan(0);
  expect(await element.evaluate((v: HTMLVideoElement) => [...v.textTracks].filter((t) => t.kind === "captions").map((t) => t.mode))).toEqual(["showing"]);
  await expect.poll(() => element.evaluate((v: HTMLVideoElement) => [...v.textTracks].find((t) => t.kind === "captions")!.cues?.length ?? 0)).toBeGreaterThan(50);
  await frame.getByRole("navigation", { name: EN.client.chapters }).getByRole("button").nth(1).click();
  await expect.poll(at).toBeGreaterThan(20);
  expect(await element.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
  await element.evaluate((v: HTMLVideoElement) => { v.muted = true; return v.play(); });
  const before = await at();
  await expect.poll(at, { timeout: 60_000 }).toBeGreaterThan(before + 2);
  await shot(page, "video-playing");
  await frame.getByRole("button", { name: EN.client.captionsOff, exact: true }).click();
  expect(await element.evaluate((v: HTMLVideoElement) => [...v.textTracks].filter((t) => t.kind === "captions").map((t) => t.mode))).toEqual(["disabled"]);
  await page.context().close();
});

test("administrator: asks for changes; the participant revises; approved; every screen shows the same state", async ({ page, browser }) => {
  const COMMENT = `Invented comment ${run}`;
  const decide = async (button: string, comment?: string) => {
    await page.goto("/approvals?type=assignment_submission");
    await page.locator(".card").filter({ hasText: person("paused").name }).getByRole("link", { name: "Open request" }).first().click();
    await expect(page.locator("[data-answers]")).toContainText(longBlock.label!.en);
    await expect(page.locator("[data-answers]")).toContainText(SENT);
    if (comment) await page.getByLabel("Comment").fill(comment);
    const press = page.getByRole("button", { name: button });
    await press.click();
    const ok = page.locator("[data-confirm-ok]");
    if (await ok.isVisible({ timeout: 2_000 }).catch(() => false)) await ok.click();
    await expect(page.getByRole("region", { name: "Decision" })).toBeVisible();
  };
  await signIn(page, "progadmin");
  await decide("Request changes", COMMENT);
  await shot(page, "admin-decision");

  const p = await fresh(browser);
  await signInAs(p, "paused");
  await activityPath(p);
  await expect(p.locator("body")).toContainText(COMMENT);
  await p.getByRole("button", { name: EN.page.revise, exact: true }).click();
  await expect(p.getByRole("button", { name: EN.page.revise, exact: true })).toHaveCount(0);
  await goToPart(p, partOf(longBlock.id));
  await expect(box(p, longBlock.id)).toHaveValue(new RegExp(SENT));
  await box(p, longBlock.id).fill(`${SENT} revised`);
  await saved(p);
  await goToPart(p, parts.length - 1);
  await p.getByRole("button", { name: EN.client.submit, exact: true }).click();
  await expect(p.getByText(/waiting for review/)).toBeVisible();

  await decide("Approve");
  await activityPath(p);
  await expect(p.getByText(EN.state.done, { exact: true }).first()).toBeVisible();
  await p.goto("/record");
  await expect(p.locator("body")).toContainText(file.definition.title.en);
  await p.context().close();

  await page.goto("/admin/programmes/workbook/progress");
  await expect(page.locator("[data-people]").getByRole("row").filter({ hasText: person("paused").name })).toContainText(ADMIN.progress.completed);
  await shot(page, "admin-progress");
});

test("private text is on no staff page, in no export", async ({ page }) => {
  await signIn(page, "progadmin");
  await page.goto("/admin/programmes/workbook/progress");
  const links = await page.$$eval('a[href^="/admin/programmes/"], a[href^="/approvals"]', (els) => [...new Set(els.map((e) => e.getAttribute("href")!))]);
  const seen: string[] = [];
  for (const path of [...links, "/admin/programmes/workbook/progress", "/admin/programmes/assignments", "/approvals?status=approved&type=assignment_submission", "/approvals?status=changes_requested&type=assignment_submission"]) {
    if ((await page.goto(path))?.status() !== 200) continue;
    const html = await page.content();
    for (const secret of [NOTE, UNSENT]) expect(html.includes(secret), `private text on ${path}`).toBe(false);
    if (html.includes(SENT)) seen.push(path);
  }
  expect(seen.length, "the sent answer is found, so the search works").toBeGreaterThan(0);
  const csv = await page.request.get("/api/admin/programmes/workbook/export");
  expect(csv.status()).toBe(200);
  const body = await csv.text();
  for (const text of [NOTE, UNSENT, SENT]) expect(body.includes(text)).toBe(false);
});

test("refusals: other programmes, withdrawn, deactivated, signed out, and the trainers' page while it is switched off", async ({ page, browser }) => {
  await signInAs(page, "stanzin2");
  const url = new URL(await activityPath(page)).pathname;
  for (const key of ["tsering", "anjali", "observer"] as const) {
    const p = await fresh(browser);
    await signIn(p, key);
    expect(await outcomeOf(p, url), key).toMatch(/forbidden|not_found|login/);
    expect(await outcomeOf(p, "/admin/programmes/workbook"), key).toMatch(/forbidden|not_found/);
    await p.context().close();
  }
  const trainer = await fresh(browser);
  await signIn(trainer, "stanzin");
  expect(await outcomeOf(trainer, "/programmes/cohort-workbook")).toBe("not_found");
  await trainer.context().close();

  const gone = await fresh(browser);
  await signInAs(gone, "withdrawn");
  await gone.goto("/programmes/learn");
  await expect(gone.getByRole("button", { name: EN.page.start })).toHaveCount(0);
  await gone.goto(url);
  await expect(gone.locator("[data-player] textarea")).toHaveCount(0);
  await gone.context().close();

  const off = await fresh(browser);
  await off.goto("/login");
  await off.locator('input[type="email"]').fill(person("deactivated").email);
  await off.locator('input[type="password"]').fill(person("deactivated").password);
  await off.locator('button[type="submit"]').click();
  await expect(off).toHaveURL(/\/login/);
  await off.goto(url);
  await expect(off).toHaveURL(/\/login/);
  await off.context().close();
});

test("every workbook page: accessibility rules, width, texts and tour targets, in three languages", async ({ browser }) => {
  test.setTimeout(900_000);
  const found: string[] = [];
  const missing = new Map<string, Set<string>>();
  const check = async (page: Page, name: string) => {
    found.push(...(await faults(page, name)));
    const tour = tourForPath(new URL(page.url()).pathname);
    if (!tour) found.push(`${name}: no tour`);
    for (const step of tour?.steps ?? []) {
      const seen = await page.locator(step.target).first().isVisible();
      const gone = missing.get(`${tour!.id} ${step.target}`) ?? new Set();
      gone.add(seen ? "seen" : name);
      missing.set(`${tour!.id} ${step.target}`, gone);
    }
  };
  const look = async (page: Page, path: string, name: string) => {
    await page.goto(path);
    await page.locator("h1").first().waitFor();
    await check(page, name);
  };

  for (const width of [360, 1280]) {
    const page = await fresh(browser, { width, height: 800 });
    await signIn(page, "padma"); // has not begun
    const begin = new URL(await activityPath(page)).pathname;
    for (const path of [begin, begin.split("/").slice(0, -1).join("/"), "/programmes/learn"]) await look(page, path, `${path.split("/").length} not begun ${width}`);
    await page.goto(begin);
    const start = page.getByRole("button", { name: EN.page.start, exact: true });
    if (await start.count()) await start.click();
    await expect(partLine(page)).toBeVisible();
    for (let i = 0; i < parts.length; i++) {
      await goToPart(page, i);
      await check(page, `part ${i + 1} ${width}`);
    }
    await page.context().close();

    const two = await fresh(browser, { width, height: 800 });
    await signInAs(two, "paused"); // has a kept copy
    await look(two, "/programmes/notes", `kept copies ${width}`);
    await two.context().close();

    const done = await fresh(browser, { width, height: 800 });
    await signInAs(done, "stanzin2");
    const own = new URL(await activityPath(done)).pathname;
    const admin = await fresh(browser, { width, height: 800 });
    await signIn(admin, "progadmin");
    await admin.goto("/admin/programmes/workbook");
    const edit = await admin.locator("a[href^='/admin/programmes/workbook/']").filter({ hasText: file.definition.title.en }).first().getAttribute("href");
    const media = process.env.E2E_VIDEO_DIR ? `?id=${readFileSync(process.env.E2E_MEDIA_ID!, "utf8").trim()}` : "";
    for (const lang of ["en", "hi", "bo"]) {
      for (const [p, paths] of [
        [done, ["/programmes/learn", own.split("/").slice(0, -1).join("/"), own, "/programmes/notes"]],
        [admin, ["/admin/programmes/workbook", edit!, `/admin/programmes/workbook/media${media}`, "/admin/programmes/workbook/progress"]],
      ] as const) {
        // The other page was busy for longer than the server keeps an idle connection: only a reset is tried again.
        expect((await p.request.put("/api/user-prefs", { data: { uiLanguage: lang }, maxRetries: 2 })).status()).toBe(200);
        for (const path of paths) {
          await look(p, path, `${path.replace(/[0-9a-f-]{36}/g, "id")} ${lang} ${width}`);
          await expect(p.locator(`[lang="${lang}"]`).first()).toBeAttached();
          if (width === 360 || lang === "en") await shot(p, `page-${path.split("?")[0]!.split("/").slice(-2).join("-").replace(/[0-9a-f-]{36}/g, "id")}-${lang}-${width}`);
        }
        await p.request.put("/api/user-prefs", { data: { uiLanguage: "en" }, maxRetries: 2 });
      }
    }
    await done.context().close();
    await admin.context().close();
  }
  // A step may point at something only some states have; one that is never there is a mistake.
  missing.delete("admin-workbook-activity [data-tour='workbook-publish']"); // only on a draft: seen in the first journey
  for (const [target, where] of missing) if (!where.has("seen")) found.push(`tour step never found: ${target}`);
  expect(found).toEqual([]);
});

test("video: withdrawn rights hide it at once, in the page and by its address", async ({ page, browser }) => {
  test.skip(!process.env.E2E_VIDEO_DIR || !blocks.some((b) => b.type === "video"), "no demo video");
  const id = readFileSync(process.env.E2E_MEDIA_ID!, "utf8").trim();
  const reader = await fresh(browser);
  await signInAs(reader, "stanzin2");
  expect((await reader.request.get(`/api/media/captions/${id}`)).status()).toBe(200);
  await signIn(page, "progadmin");
  await page.goto(`/admin/programmes/workbook/media?id=${id}`);
  await page.locator('input[name="reason"]').fill("Invented reason: end of the demonstration");
  await pressAndConfirm(page.getByRole("button", { name: ADMIN.media.withdraw }));
  await expect(page.getByText(ADMIN.done.saved, { exact: true })).toBeVisible();
  expect((await reader.request.get(`/api/media/captions/${id}`)).status()).toBe(404);
  await activityPath(reader);
  await goToPart(reader, partOf(blocks.find((b) => b.type === "video")!.id));
  await expect(reader.getByText(/no longer available/).first()).toBeVisible();
  await expect(reader.locator("video")).toHaveCount(0);
  await reader.context().close();
});
