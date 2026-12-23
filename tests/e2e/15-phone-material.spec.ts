// RTT material as an administrator prepares it for the phone app (WP 7.2 and 7.5): a lesson package, a reading's PDF and
// a lesson's video with their rights records, allowed to be kept on phones. The app is then looked at by hand.
// All of it is invented. Each run adds a package and a reading of its own; the video is set once.
import { existsSync, readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { account, openTable, signIn } from "./support";
import { ADMIN, fresh, shot } from "./workbook-support";
import { buildZip, manifest12 } from "../behaviour/_zip";

const RUN = String(Date.now()).slice(-6);
const SUBJECT = "Reading comprehension";
const LESSON = "Retell it in your own words";

/** Two pages with words on them. */
function pdf(): Buffer {
  const text = (page: number) => `BT /F1 20 Tf 40 700 Td (Invented reading ${RUN}, page ${page}) Tj 0 -40 Td /F1 13 Tf (Read the story aloud. Stop and ask: what comes next?) Tj ET`;
  const stream = (page: number) => `<</Length ${text(page).length}>>stream\n${text(page)}\nendstream`;
  const page = (content: number) => `<</Type/Page/Parent 2 0 R/MediaBox[0 0 420 760]/Resources<</Font<</F1 7 0 R>>>>/Contents ${content} 0 R>>`;
  const objects = ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R 4 0 R]/Count 2>>", page(5), page(6), stream(1), stream(2), "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>"];
  let out = "%PDF-1.4\n";
  const at = objects.map((o, i) => {
    const from = out.length;
    out += `${i + 1} 0 obj${o}endobj\n`;
    return from;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

/** A lesson that finds the player as the packages of the usual tools do, and ends with 80 of 100. */
const PAGE = `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Invented lesson</title>
<body style="font:18px sans-serif;margin:16px"><h1>Invented lesson ${RUN}</h1><p>Which of these is a story?</p>
<button id="done" style="font-size:18px;padding:12px">A fox and an apricot tree</button><p id="said"></p>
<script>
let w = window, api = null; while (w && !(api = w.API) && w !== w.parent) w = w.parent;
if (api) api.LMSInitialize("");
document.getElementById("said").textContent = api ? "Name: " + api.LMSGetValue("cmi.core.student_name") : "no player";
document.getElementById("done").onclick = () => {
  api.LMSSetValue("cmi.core.score.raw", "80"); api.LMSSetValue("cmi.core.lesson_status", "passed"); api.LMSCommit(""); api.LMSFinish("");
  document.getElementById("said").textContent = "Done: 80 of 100";
};
</script></body></html>`;

async function record(page: Page, fill: (form: ReturnType<Page["locator"]>) => Promise<unknown>, title: string) {
  await page.goto("/admin/programmes/workbook/media");
  const add = page.locator('[data-tour="workbook-add-media"]');
  await fill(add);
  await add.locator('input[name="title"]').fill(title);
  await add.getByRole("button", { name: ADMIN.media.addButton }).click();
  await page.getByRole("link", { name: `Open record: ${title}` }).click();
  await page.locator('input[name="attribution"]').first().fill("DEMO made for testing");
  await page.locator('input[name="licence"]').first().fill("DEMO, not approved content");
  await page.getByRole("button", { name: ADMIN.media.approve }).click();
  await expect(page.getByText(ADMIN.done.saved, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: ADMIN.media.allowOffline, exact: true }).click();
  await expect(page.getByRole("button", { name: ADMIN.media.stopOffline, exact: true })).toBeVisible();
}

test("a super administrator adds a lesson package to a subject", async ({ page }) => {
  await signIn(page, "superadmin");
  await page.goto("/admin/scorm");
  const form = page.locator('[data-tour="scorm-upload"]');
  await form.locator('select[name="rttSubjectId"]').selectOption({ label: await form.locator("option").filter({ hasText: SUBJECT }).first().innerText() });
  const zip = buildZip([{ name: "imsmanifest.xml", data: manifest12({ title: `Invented lesson ${RUN}` }) }, { name: "index.html", data: PAGE }]);
  await form.locator('input[name="file"]').setInputFiles({ name: "invented.zip", mimeType: "application/zip", buffer: zip });
  await form.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/\/admin\/scorm\/[0-9a-f-]{36}$/);
  await shot(page, "admin-scorm");
});

test("the lesson opens from the phone's one-time address, keeps the result, and opens nothing else", async ({ browser, request }) => {
  const app = "/api/app/v1";
  const { email, password } = account("padma");
  const signedIn = await request.post(`${app}/session`, { data: { email, password } });
  expect(signedIn.status()).toBe(200);
  const headers = { authorization: `Bearer ${(await signedIn.json()).accessToken}` };
  const { subjects } = await (await request.get(`${app}/rtt`, { headers })).json();
  const subject = subjects.find((s: { name: string }) => s.name === SUBJECT).id;
  const lessons = async () => (await (await request.get(`${app}/rtt/subjects/${subject}`, { headers })).json()).scorm;
  const lesson = (await lessons()).at(-1);
  const { path } = await (await request.post(`${app}/scorm/${lesson.id}/ticket`, { headers })).json();

  const page = await fresh(browser, { width: 360, height: 740 });
  await page.goto(path);
  const inside = page.frameLocator("iframe");
  await expect(inside.locator("#said")).toContainText("Name: ");
  await shot(page, "scorm-phone-window");
  await inside.locator("#done").click();
  await expect(inside.locator("#said")).toHaveText("Done: 80 of 100");
  await expect.poll(async () => JSON.stringify((await lessons()).find((p: { id: string }) => p.id === lesson.id))).toMatch(/passed/i);

  // The window's cookie is for this lesson only, and the address does not work twice.
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login/);
  const again = await fresh(browser, { width: 360, height: 740 });
  await again.goto(path);
  await expect(again.locator("iframe")).toHaveCount(0);
  await shot(again, "scorm-phone-window-again");
});

test("an administrator adds a reading's PDF and allows keeping it on phones", async ({ page }) => {
  const title = `Invented reading ${RUN}`;
  await signIn(page, "progadmin");
  await page.goto("/admin/data/rtt-readings");
  const subject = page.locator('select[name="rttSubjectId"]').first();
  await subject.selectOption({ label: await subject.locator("option").filter({ hasText: SUBJECT }).first().innerText() });
  await page.locator('input[name="sequence"]').first().fill(String(Number(RUN) % 900));
  await page.locator('input[name="title"]').first().fill(title);
  await page.locator('input[type="file"][accept*="pdf"]').first().setInputFiles({ name: "invented-reading.pdf", mimeType: "application/pdf", buffer: pdf() });
  await expect(page.locator('input[type="hidden"][name="fileKey"]').first()).toHaveValue(/^rtt-readings\//);
  await page.getByRole("button", { name: "Add row", exact: true }).click();
  await expect(page.locator("tbody tr").filter({ hasText: title })).toHaveCount(1);
  await record(
    page,
    async (add) => {
      await add.locator('select[name="kind"]').selectOption("file");
      const file = add.locator('select[name="fileId"]');
      await file.selectOption(await file.locator("option").filter({ hasText: title }).getAttribute("value"));
    },
    title,
  );
  await shot(page, "admin-reading-record");
});

test("an administrator gives a lesson its video and allows keeping it on phones", async ({ page }) => {
  const file = process.env.E2E_MEDIA_ID;
  test.skip(!file || !existsSync(file), "no demo video (pilot.sh video makes one)");
  await signIn(page, "progadmin");
  await page.goto("/uploads");
  const video = (await page.locator('tbody a[href^="/videos/"]').first().getAttribute("href"))!.split("/").pop()!; // the newest
  await openTable(page, "RTT Lessons");
  await page.locator("tbody tr").filter({ hasText: LESSON }).getByRole("link", { name: "Edit", exact: true }).click();
  const panel = page.locator('section[data-row-panel="edit"]');
  await panel.locator('input[name="videoId"]').fill(video);
  await panel.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(panel.getByText("Row updated.")).toBeVisible();
  await page.goto(`/admin/programmes/workbook/media?id=${readFileSync(file!, "utf8").trim()}`);
  const allow = page.getByRole("button", { name: ADMIN.media.allowOffline, exact: true });
  if (await allow.isVisible()) await allow.click();
  await expect(page.getByRole("button", { name: ADMIN.media.stopOffline, exact: true })).toBeVisible();
});
