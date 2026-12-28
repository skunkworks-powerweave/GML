// The ASCEND journey of docs/demo/DEMO-SCRIPT.md, start to finish, in the order
// a demonstration runs it: a participant hands in her consent form and a task,
// the programme admin verifies the form, the trainer who reviews (his role has
// "Reviews submissions" ticked, AP-E) sends the task back, the super admin
// approves the second attempt, the programme admin takes attendance with
// minutes while the trainer and the assistant read it (AP-D), the participant
// writes her own designation (AP-H), and the super admin records her
// completion with a reason (AP-J), after which the cohort CSV, the reports and
// Home all give the one set of figures. Each step asserts what the page shows
// and what was saved (a reload, a download, a fresh sign-in), not that a click
// happened.
//
// The steps run in order and share the demo data: run on a fresh
// `bash scripts/demo/up.sh --reset --no-app`.
import { expect, test, type Page } from "@playwright/test";
import { fetchHref, figure, istToday, openSheet, outcomeOf, parseCsv, pdfFile, pngFile, signIn, signOut, pressAndConfirm } from "./support";


const WEBINAR_1 = "Webinar 1: Leading learning";
const PLAN = "School improvement plan";
const FEEDBACK = "Add how you will measure the goal each month";
const DESIGNATION = "Zonal Education Officer";
const REASON = "Attended Webinar 1 and her plan is approved; recorded by hand for the demonstration.";

/** The Today card on Home, which lists what is waiting on the signed-in person. */
const todayCard = (page: Page) => page.locator("article.card").filter({ has: page.getByRole("heading", { name: "Today", exact: true }) });
/** The one task on /programmes/assignments with this title. */
const task = (page: Page, title: string) => page.locator("li[data-assignment-id]").filter({ hasText: title });
/** One pending entry of the approvals queue. */
const queueEntry = (page: Page, title: string) => page.getByTestId("approval-entry").filter({ hasText: title });
/** One person's row on the attendance sheet. */
const sheetRow = (page: Page, name: string) => page.locator("li[data-enrolment-id]").filter({ hasText: name });

async function cohortId(page: Page): Promise<string> {
  await page.goto("/admin/programmes");
  const href = await page.getByRole("link", { name: "ASCEND 0.1", exact: true }).getAttribute("href");
  return href!.split("/").pop()!;
}

/** A trainer's or an assistant's view of the Webinar 1 sheet: the marks the admin saved, and nothing to change them with. */
async function readOnlySheet(page: Page): Promise<void> {
  await expect(page).toHaveURL(/\/attendance\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(WEBINAR_1);
  await expect(page.getByRole("note").filter({ hasText: "Attendance is recorded and corrected by GML administrators. This is a read-only view." })).toBeVisible();
  await expect(page.getByRole("radio")).toHaveCount(0);
  await expect(page.locator("main").first().locator("form")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Save attendance|Mark all present/ })).toHaveCount(0);
  await expect(page.locator("li[data-enrolment-id]")).toHaveCount(3);
  await expect(page.getByTestId("attendance-tally")).toHaveText("1 present · 1 late · 1 absent · 0 excused · 0 not marked");
  await expect(sheetRow(page, "Tashi Palmo")).toContainText("Present");
  await expect(sheetRow(page, "Tashi Palmo")).toContainText("55 min");
  await expect(sheetRow(page, "Tashi Palmo")).toContainText("Marked by Demo Programme Admin");
  await expect(sheetRow(page, "Padma Lhamo")).toContainText("Late");
  await expect(sheetRow(page, "Padma Lhamo")).toContainText("40 min");
  await expect(sheetRow(page, "Phuntsog Wangyal")).toContainText("Absent");
}

test.describe.serial("ASCEND journey", () => {
  test("tashi: Home lists her consent form and the School improvement plan; My programmes shows ASCEND 0.1", async ({ page }) => {
    await signIn(page, "tashi");
    await page.goto("/dashboard");
    const today = todayCard(page);
    await expect(today.getByRole("link", { name: "Send your consent form" })).toBeVisible();
    await expect(today.getByRole("link", { name: `Start your task: ${PLAN}` })).toBeVisible();
    await expect(today.getByRole("link", { name: "Start your task: Reflection on Webinar 1" })).toBeVisible();

    // The consent row opens the page that settles it.
    await today.getByRole("link", { name: "Send your consent form" }).click();
    await expect(page).toHaveURL(/\/programmes$/);
    const enrolment = page.locator("section[data-enrolment-id]");
    await expect(enrolment.getByRole("heading", { name: /ASCEND\s*·\s*ASCEND 0\.1/ })).toBeVisible();
    await expect(enrolment.locator(".chip[data-status=active]")).toHaveText("Active");
    await expect(enrolment).toContainText(/Sessions held\s*1/i);
    await expect(enrolment).toContainText(/Sessions to come\s*2/i);
    await expect(enrolment.getByText("ASCEND Phase 1")).toBeVisible();

    const upcoming = page.locator("section", { has: page.getByRole("heading", { name: "Upcoming sessions" }) });
    await expect(upcoming.locator("li[data-session-id]")).toHaveCount(2);
    await expect(upcoming).toContainText("Webinar 2: Using data for school improvement");
    await expect(upcoming).toContainText("In-person day: school visits in Leh");
    await expect(upcoming.getByRole("link", { name: "Open the link" })).toHaveAttribute("href", "https://meet.google.com/demo-ascend-2");
    await expect(upcoming).toContainText("Venue: DIET Leh");
    const earlier = page.locator("li[data-session-id]").filter({ hasText: WEBINAR_1 });
    await expect(earlier).toContainText("Your attendance: Not marked");
  });

  test("tashi: sends her consent form (a PDF) and it shows Received, and she can open what she sent", async ({ page }) => {
    await signIn(page, "tashi");
    await page.goto("/programmes");
    const consent = page.locator("section[data-consent]");
    await expect(consent).toHaveAttribute("data-consent", "none");
    await expect(consent).toContainText("No consent form has been received from you yet.");

    // Nothing chosen: the form says so and sends nothing.
    await consent.getByRole("button", { name: "Send", exact: true }).click();
    await expect(consent.getByRole("alert")).toHaveText("Choose a file or take a photo first.");

    // A page renamed .pdf is refused by what is in the file, not by its name.
    await consent.getByLabel("Choose a file").setInputFiles({ name: "fake.pdf", mimeType: "application/pdf", buffer: Buffer.from("<html>not a pdf</html>") });
    await pressAndConfirm(consent.getByRole("button", { name: "Send", exact: true }));
    await expect(consent.getByRole("alert")).toHaveText("That file type is not accepted. Send a PDF, JPEG or PNG.");
    await expect(consent).toHaveAttribute("data-consent", "none");

    await consent.getByLabel("Choose a file").setInputFiles(pdfFile("tashi-consent.pdf", "Tashi Palmo consent"));
    await expect(consent).toContainText("Selected: tashi-consent.pdf");
    await pressAndConfirm(consent.getByRole("button", { name: "Send", exact: true }));
    await expect(consent).toHaveAttribute("data-consent", "received");
    await expect(consent).toContainText("Received. An administrator will check it.");
    // She cannot replace a form that has been received.
    await expect(consent.locator("[data-consent-upload]")).toHaveCount(0);

    const file = await fetchHref(page, consent.getByRole("link", { name: "Open the form you sent" }));
    expect(file.status).toBe(200);
    expect(file.type).toContain("application/pdf");
    expect(file.body.subarray(0, 5).toString("latin1")).toBe("%PDF-");

    // Saved, not just shown: Home no longer asks for it.
    await page.reload();
    await expect(page.locator("section[data-consent]")).toHaveAttribute("data-consent", "received");
    await page.goto("/dashboard");
    await expect(todayCard(page).getByRole("link", { name: "Send your consent form" })).toHaveCount(0);
    await expect(todayCard(page).getByRole("link", { name: `Start your task: ${PLAN}` })).toBeVisible();
  });

  test("progadmin: opens and verifies Tashi's consent form in Consent forms", async ({ page }) => {
    await signIn(page, "progadmin");
    await page.goto("/admin/programmes/consent");
    await expect(page.getByRole("heading", { name: /1 waiting for review/ })).toBeVisible();
    const row = page.locator("li[data-consent-id]").filter({ hasText: "Tashi Palmo" });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("Received");
    await expect(row).toContainText("ASCEND");
    await expect(row).toContainText("by Tashi Palmo");

    const file = await fetchHref(page, row.getByRole("link", { name: "Open the form" }));
    expect(file.status).toBe(200);
    expect(file.body.toString("latin1")).toContain("Tashi Palmo consent");

    // Rejecting needs a reason; verifying does not.
    await pressAndConfirm(row.getByRole("button", { name: "Verify" }));
    await expect(page.getByRole("status").filter({ hasText: "Verified." })).toBeVisible();
    await expect(page.getByText("Nothing is waiting.")).toBeVisible();
    const reviewed = page.locator("section", { has: page.getByRole("heading", { name: "Reviewed" }) });
    await expect(reviewed.locator("li[data-consent-id]").filter({ hasText: "Tashi Palmo" })).toContainText("Verified");
  });

  test("tashi: starts the School improvement plan, saves a draft, adds an image, an answer and a link, and sends it", async ({ page }) => {
    await signIn(page, "tashi");
    await page.goto("/programmes/assignments");
    await expect(task(page, PLAN)).toContainText("An administrator or your cohort's trainer reviews it");
    await expect(task(page, PLAN)).toContainText("Not started");
    await expect(task(page, "Reflection on Webinar 1")).toContainText("Not reviewed");
    await task(page, PLAN).getByRole("button", { name: "Start", exact: true }).click();

    await expect(page).toHaveURL(/\/programmes\/assignments\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(PLAN);
    await expect(page.locator(".chip[data-status=draft]")).toHaveText("Draft");
    await expect(page.getByText("Attempt 1", { exact: true })).toBeVisible();
    await expect(page.getByText(/Share your school or zone improvement plan for this term/)).toBeVisible();

    // Sending an empty draft is refused in words.
    await pressAndConfirm(page.getByRole("button", { name: "Send", exact: true }));
    await expect(page.getByRole("alert").filter({ hasText: "This attempt cannot be sent right now. Add an answer, a link or a file and try again." })).toBeVisible();

    // Evidence: an image, stored and listed.
    const evidence = page.locator("[data-evidence-upload]");
    await evidence.getByLabel("Choose a file").setInputFiles(pngFile("school-plan-photo.png"));
    await expect(evidence).toContainText("Selected: school-plan-photo.png");
    await evidence.getByRole("button", { name: "Add file" }).click();
    await expect(evidence.getByRole("status")).toHaveText("Your file was added.");
    const photo = page.getByRole("link", { name: "school-plan-photo.png" });
    await expect(photo).toBeVisible();
    const stored = await fetchHref(page, photo);
    expect(stored.status).toBe(200);
    expect(stored.type).toContain("image/png");
    expect(stored.body.subarray(1, 4).toString("latin1")).toBe("PNG");

    // A draft that is saved comes back after a reload.
    const answer = "Goal: every school in Nyoma zone reads aloud daily; we measure fluency in a monthly 10-minute check.";
    await page.getByLabel("Your answer").fill(answer);
    await page.getByLabel(/A link \(optional\)/).fill("https://example.org/nyoma-plan");
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Your draft was saved." })).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("Your answer")).toHaveValue(answer);
    await expect(page.getByLabel(/A link \(optional\)/)).toHaveValue("https://example.org/nyoma-plan");
    await expect(page.getByRole("link", { name: "school-plan-photo.png" })).toBeVisible();

    // Home now asks her to finish it.
    await page.goto("/dashboard");
    await expect(todayCard(page).getByRole("link", { name: `Finish and send your task: ${PLAN}` })).toBeVisible();
    await todayCard(page).getByRole("link", { name: `Finish and send your task: ${PLAN}` }).click();

    await pressAndConfirm(page.getByRole("button", { name: "Send", exact: true }));
    await expect(page.getByRole("status").filter({ hasText: "Your attempt was sent." })).toBeVisible();
    // The attempt is read-only now: the words, the link and the file, no form.
    await expect(page.locator(".chip[data-status=submitted]")).toHaveText("Submitted");
    await expect(page.getByLabel("Your answer")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Send", exact: true })).toHaveCount(0);
    await expect(page.getByText(answer)).toBeVisible();
    await expect(page.getByRole("link", { name: "https://example.org/nyoma-plan" })).toBeVisible();
    await expect(page.getByRole("link", { name: "school-plan-photo.png" })).toBeVisible();

    await page.goto("/programmes/assignments");
    await expect(task(page, PLAN).locator(".chip[data-status=submitted]")).toHaveText("Submitted");
    await expect(task(page, PLAN)).toContainText("Attempt 1");
    await expect(task(page, PLAN).getByRole("button", { name: /Start/ })).toHaveCount(0);
  });

  test("progadmin: Home counts the attempt waiting, and Approvals opens its record with her answer, link and file", async ({ page }) => {
    await signIn(page, "progadmin");
    await page.goto("/dashboard");
    expect(await figure(page, "attemptsWaiting")).toBe(1);

    await page.goto("/approvals?type=assignment_submission");
    await expect(page.getByTestId("approval-count")).toHaveText("1 request");
    const entry = queueEntry(page, `${PLAN} · #1`);
    await expect(entry).toContainText("Tashi Palmo");
    await expect(entry).toContainText("Sent by Tashi Palmo");

    // The record behind the request, on the administrator's own page.
    await entry.getByRole("link", { name: "Open the record" }).click();
    await expect(page).toHaveURL(/\/admin\/programmes\/submissions\/[0-9a-f-]{36}$/);
    await expect(page.getByText(/every school in Nyoma zone reads aloud daily/)).toBeVisible();
    await expect(page.getByRole("link", { name: "https://example.org/nyoma-plan" })).toBeVisible();
    await expect(page.getByRole("link", { name: "school-plan-photo.png" })).toBeVisible();
  });

  test("stanzin (reviewing trainer): Training counts the attempt for him; its request shows it inline, with the image, no admin link and no Reject; he requests changes with a comment", async ({ page }) => {
    await signIn(page, "stanzin");
    await page.goto("/training");
    await page.getByRole("link", { name: "1 submission waits for your review" }).click();
    await expect(page).toHaveURL(/\/approvals\?type=assignment_submission$/);
    await expect(page.getByTestId("approval-count")).toHaveText("1 request");
    const entry = queueEntry(page, `${PLAN} · #1`);
    await expect(entry).toContainText("Sent by Tashi Palmo");
    // The record's page is an administrator's: not offered to him.
    await expect(entry.getByRole("link", { name: "Open the record" })).toHaveCount(0);
    await entry.getByRole("link", { name: "Open request" }).click();

    await expect(page).toHaveURL(/\/approvals\/[0-9a-f-]{36}$/);
    await expect(page.getByTestId("approval-status")).toHaveText("Pending");
    const attempt = page.getByTestId("approval-attempt");
    await expect(attempt).toContainText("every school in Nyoma zone reads aloud daily");
    await expect(attempt.getByRole("link", { name: "https://example.org/nyoma-plan" })).toBeVisible();
    // The evidence opens for him, as the participant stored it.
    const image = await fetchHref(page, attempt.getByRole("link", { name: "school-plan-photo.png" }));
    expect(image.status).toBe(200);
    expect(image.type).toContain("image/png");
    expect(image.body.subarray(1, 4).toString("latin1")).toBe("PNG");
    // Names only, and nothing that leads into /admin; rejecting stays an administrator's decision.
    await expect(page.locator('a[href^="/admin"]')).toHaveCount(0);
    await expect(page.locator("body")).not.toContainText("tashi@demo.gml.test");
    await expect(page.getByRole("button", { name: "Reject" })).toHaveCount(0);

    // Requesting changes without saying what to change is refused, and nothing moves.
    await page.getByRole("button", { name: "Request changes" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Write a comment" })).toBeVisible();
    await page.reload();
    await expect(page.getByTestId("approval-status")).toHaveText("Pending");

    await page.getByLabel("Comment").fill(FEEDBACK);
    await page.getByRole("button", { name: "Request changes" }).click();
    // The page comes back decided: his name and his words under Decision, and no form.
    await expect(page.getByTestId("approval-status")).toHaveText("Changes requested");
    await page.reload();
    const decision = page.getByRole("region", { name: "Decision" });
    await expect(decision).toContainText("Stanzin Dorjey");
    await expect(decision).toContainText(FEEDBACK);
    await expect(page.getByRole("button", { name: "Request changes" })).toHaveCount(0);

    await page.goto("/approvals?status=changes_requested&type=assignment_submission");
    const decided = queueEntry(page, `${PLAN} · #1`);
    await expect(decided).toContainText("Changes requested");
    await expect(decided).toContainText("Decided by Stanzin Dorjey");
    await expect(decided).toContainText(FEEDBACK);
    // Nothing waits for him now.
    await page.goto("/training");
    await expect(page.getByRole("link", { name: "No submissions wait for your review" })).toBeVisible();
  });

  test("tashi: sees Changes requested and the comment, starts attempt 2, revises and sends it", async ({ page }) => {
    await signIn(page, "tashi");
    await page.goto("/dashboard");
    const row = todayCard(page).getByRole("link", { name: `Changes were requested on your task: ${PLAN}` });
    await expect(row).toBeVisible();

    await page.goto("/programmes/assignments");
    await expect(task(page, PLAN).locator(".chip[data-status=changes_requested]")).toHaveText("Changes requested");
    await expect(task(page, PLAN)).toContainText(`Feedback: ${FEEDBACK}`);

    // The notification in her inbox says so too, and opens the attempt.
    await page.goto("/inbox");
    await page.getByRole("link", { name: new RegExp(`Assignment needs changes: ${PLAN} · #1`) }).click();
    await expect(page).toHaveURL(/\/programmes\/assignments\/[0-9a-f-]{36}$/);
    await expect(page.getByText("Attempt 1", { exact: true })).toBeVisible();
    await expect(page.locator(".chip[data-status=changes_requested]")).toHaveText("Changes requested");

    // Attempt 1: read-only, with the reviewer's words, and the way on.
    await expect(page.getByRole("heading", { name: "Feedback" })).toBeVisible();
    await expect(page.getByText(FEEDBACK, { exact: true })).toBeVisible();
    await expect(page.getByLabel("Your answer")).toHaveCount(0);
    await page.getByRole("button", { name: "Start attempt 2" }).click();

    await expect(page).toHaveURL(/\/programmes\/assignments\/[0-9a-f-]{36}$/);
    await expect(page.getByText("Attempt 2", { exact: true })).toBeVisible();
    await expect(page.locator(".chip[data-status=draft]")).toHaveText("Draft");
    // Attempt 1 stays in view, with its feedback.
    const before = page.locator("li[data-submission-id]");
    await expect(before).toHaveCount(1);
    await expect(before).toContainText("Changes requested");
    await expect(before).toContainText(FEEDBACK);

    const revised = "Goal: daily read-aloud in every Nyoma school. Each month the zone resource person runs a 10-minute fluency check and I record the average in a shared sheet.";
    await page.getByLabel("Your answer").fill(revised);
    await pressAndConfirm(page.getByRole("button", { name: "Send", exact: true }));
    await expect(page.getByRole("status").filter({ hasText: "Your attempt was sent." })).toBeVisible();
    await expect(page.locator(".chip[data-status=submitted]")).toHaveText("Submitted");
    await expect(page.getByText(revised)).toBeVisible();
  });

  test("superadmin: approves attempt 2 (and attempt 1 is not waiting any more)", async ({ page }) => {
    await signIn(page, "superadmin");
    await page.goto("/approvals?type=assignment_submission");
    await expect(page.getByTestId("approval-count")).toHaveText("1 request");
    await expect(queueEntry(page, `${PLAN} · #1`)).toHaveCount(0);
    const entry = queueEntry(page, `${PLAN} · #2`);
    await expect(entry).toContainText("Tashi Palmo");
    await pressAndConfirm(entry.getByRole("button", { name: "Approve" }));
    await expect(page.getByTestId("approval-count")).toHaveText("0 requests");

    await page.goto("/approvals?status=approved&type=assignment_submission");
    await expect(queueEntry(page, `${PLAN} · #2`)).toContainText("Decided by Demo Super Admin");
    await expect(queueEntry(page, `${PLAN} · #2`)).toContainText("Approved");
  });

  test("progadmin: takes Webinar 1 attendance from the sessions table, with minutes; an absent row with minutes is refused and nothing is saved", async ({ page }) => {
    await signIn(page, "progadmin");
    await openSheet(page, WEBINAR_1);
    // The roster is the cohort's participants.
    await expect(page.locator("li[data-enrolment-id]")).toHaveCount(3);
    for (const who of ["Tashi Palmo", "Padma Lhamo", "Phuntsog Wangyal"]) await expect(sheetRow(page, who)).toHaveCount(1);
    await expect(page.getByTestId("attendance-tally")).toHaveText("0 present · 0 late · 0 absent · 0 excused · 3 not marked");

    const mark = async (who: string, status: "Present" | "Late" | "Absent", minutes: string | null) => {
      await sheetRow(page, who).getByRole("radio", { name: status, exact: true }).check();
      if (minutes !== null) await sheetRow(page, who).getByLabel(/Minutes attended/).fill(minutes);
    };
    await mark("Tashi Palmo", "Present", "55");
    await mark("Padma Lhamo", "Late", "40");
    await mark("Phuntsog Wangyal", "Absent", "30");
    await page.getByRole("button", { name: "Save attendance" }).click();
    // Its own sentence (ce7163f), not the generic "could not be read", naming the row at fault; the sheet keeps what was typed (UAT TR-D3).
    await expect(page.getByRole("alert").filter({ hasText: "Minutes count only for someone marked Present or Late. Clear the minutes of Phuntsog Wangyal, or change their mark. Nothing was saved." })).toBeVisible();
    await expect(sheetRow(page, "Phuntsog Wangyal").getByRole("radio", { name: "Absent", exact: true })).toBeChecked();
    await expect(sheetRow(page, "Phuntsog Wangyal").getByLabel(/Minutes attended/)).toHaveValue("30");
    await page.goto(page.url().split("?")[0]!);
    await expect(page.getByTestId("attendance-tally")).toHaveText("0 present · 0 late · 0 absent · 0 excused · 3 not marked");

    await mark("Tashi Palmo", "Present", "55");
    await mark("Padma Lhamo", "Late", "40");
    await mark("Phuntsog Wangyal", "Absent", null);
    await page.getByRole("button", { name: "Save attendance" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Saved: 3 marks changed." })).toBeVisible();
    await expect(page.getByTestId("attendance-tally")).toHaveText("1 present · 1 late · 1 absent · 0 excused · 0 not marked");

    // What was saved: after a reload each mark names the admin and the time, and the minutes are as entered.
    await page.goto(page.url().split("?")[0]!);
    await expect(sheetRow(page, "Tashi Palmo").getByRole("radio", { name: "Present", exact: true })).toBeChecked();
    await expect(sheetRow(page, "Tashi Palmo").getByLabel(/Minutes attended/)).toHaveValue("55");
    await expect(sheetRow(page, "Tashi Palmo")).toContainText("Marked by Demo Programme Admin");
    await expect(sheetRow(page, "Padma Lhamo").getByRole("radio", { name: "Late", exact: true })).toBeChecked();
    await expect(sheetRow(page, "Padma Lhamo").getByLabel(/Minutes attended/)).toHaveValue("40");
    await expect(sheetRow(page, "Phuntsog Wangyal").getByRole("radio", { name: "Absent", exact: true })).toBeChecked();
    await expect(sheetRow(page, "Phuntsog Wangyal").getByLabel(/Minutes attended/)).toHaveValue("");
    await expect(sheetRow(page, "Phuntsog Wangyal")).toContainText("Marked by Demo Programme Admin");
  });

  test("stanzin (trainer): Training lists his three sessions; View attendance shows the admin's marks read only, with consent status, never himself", async ({ page }) => {
    await signIn(page, "stanzin");
    await page.goto("/training");
    // Only his own three ASCEND sessions.
    await expect(page.locator("li[data-session-id]")).toHaveCount(3);
    const webinar = page.locator("li[data-session-id]").filter({ hasText: WEBINAR_1 });
    await expect(webinar).toContainText("Trainer");
    // Trainers no longer take attendance (AP-D).
    await expect(page.getByRole("link", { name: "Take attendance" })).toHaveCount(0);
    await webinar.getByRole("link", { name: "View attendance" }).click();

    await readOnlySheet(page);
    // A trainer reads the consent status, never the form.
    await expect(sheetRow(page, "Tashi Palmo")).toContainText("Consent verified");
    await expect(page.locator("main")).not.toContainText("Stanzin Dorjey");
  });

  test("deachen (assistant trainer): his two sessions, a read-only sheet without consent status, and /attendance stays forbidden", async ({ page }) => {
    await signIn(page, "deachen");
    await page.goto("/training");
    // The two sessions he assists, not Webinar 2.
    await expect(page.locator("li[data-session-id]")).toHaveCount(2);
    const webinar = page.locator("li[data-session-id]").filter({ hasText: WEBINAR_1 });
    await expect(webinar).toContainText("Assistant trainer");
    await expect(page.getByRole("link", { name: "Take attendance" })).toHaveCount(0);
    await webinar.getByRole("link", { name: "View attendance" }).click();

    await readOnlySheet(page);
    // The assistant's projection has no consent status at all.
    await expect(page.locator("main")).not.toContainText(/Consent (received|verified|rejected)|No consent form/);
    expect(["forbidden", "not_found"]).toContain(await outcomeOf(page, "/attendance"));
  });

  test("progadmin: uploads Phuntsog's paper consent on his participant page and verifies it", async ({ page }) => {
    await signIn(page, "progadmin");
    await page.goto(`/admin/programmes/cohorts/${await cohortId(page)}`);
    await page.getByRole("link", { name: "Phuntsog Wangyal" }).click();
    await expect(page).toHaveURL(/\/admin\/programmes\/participants\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Phuntsog Wangyal");
    await expect(page.locator('[data-section="login"]')).toContainText("No login is linked to this participant.");
    await expect(page.locator('li[data-programme-id]')).toHaveAttribute("data-consent", "none");

    const upload = page.locator('[data-section="consent-upload"]');
    await upload.getByLabel("Programme").selectOption({ label: "ASCEND" });
    await upload.getByLabel("Choose a file").setInputFiles(pdfFile("phuntsog-paper-consent.pdf", "Phuntsog Wangyal paper consent"));
    await upload.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.locator("li[data-programme-id]")).toHaveAttribute("data-consent", "received");
    await expect(page.locator('[data-section="consent"]')).toContainText("Received");
    // A form is on file: the upload is not offered again.
    await expect(page.locator('[data-section="consent-upload"]')).toHaveCount(0);

    await page.getByRole("link", { name: "Open the consent forms" }).click();
    await expect(page).toHaveURL(/\/admin\/programmes\/consent$/);
    const row = page.locator("li[data-consent-id]").filter({ hasText: "Phuntsog Wangyal" });
    await expect(row).toContainText("Received");
    await expect(row).toContainText("by Demo Programme Admin");
    const file = await fetchHref(page, row.getByRole("link", { name: "Open the form" }));
    expect(file.status).toBe(200);
    expect(file.body.toString("latin1")).toContain("Phuntsog Wangyal paper consent");
    await pressAndConfirm(row.getByRole("button", { name: "Verify" }));
    await expect(page.getByRole("status").filter({ hasText: "Verified." })).toBeVisible();

    await page.goto(`/admin/programmes/cohorts/${await cohortId(page)}`);
    await expect(page.locator("li[data-enrolment-id]").filter({ hasText: "Phuntsog Wangyal" })).toContainText("Consent verified");
  });

  test("tashi: writes her own designation on My profile, and it is still there after a reload", async ({ page }) => {
    await signIn(page, "tashi");
    await page.goto("/programmes/profile");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("My profile");
    const form = page.locator("form[data-designation-form]");
    const field = form.getByLabel("Your designation");
    // The seed's text, as written (AP-H: free text, no list).
    await expect(field).toHaveValue("ZEO");
    await field.fill(DESIGNATION);
    await form.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "Your designation is saved." })).toBeVisible();

    await page.goto("/programmes/profile");
    await expect(page.locator("form[data-designation-form]").getByLabel("Your designation")).toHaveValue(DESIGNATION);
    await expect(page.locator('[data-field="designation"]')).toContainText(DESIGNATION);
  });

  test("superadmin: Tashi's rule block says what is still needed; completion needs a reason, then is recorded; the cohort CSV, the reports and Home give the same figures", async ({ page }) => {
    await signIn(page, "superadmin");
    const id = await cohortId(page);
    await page.goto(`/admin/programmes/cohorts/${id}`);
    const row = page.locator("li[data-enrolment-id]").filter({ hasText: "Tashi Palmo" });
    // The indicators beside her figures: all of Webinar 1 attended, her required task done, consent verified.
    await expect(row).toContainText("1 of 1 session");
    await expect(row).toContainText("1 of 1 required tasks");
    await expect(row).toContainText("Consent verified");
    // Her own designation, after her name.
    await expect(row.getByTestId("designation")).toHaveText(DESIGNATION);
    await expect(page.getByTestId("cohort-totals")).toContainText("1 session held");
    await expect(page.getByTestId("cohort-totals")).toContainText("2 of 3 possible attendances");

    // The closing rule is off and not met: it says so, and what is missing.
    const rule = row.locator("[data-rule-id]").filter({ hasText: "Completion requirements: ASCEND 0.1 completion" });
    await expect(rule).toHaveAttribute("data-active", "false");
    await expect(rule).toHaveAttribute("data-met", "false");
    await expect(rule).toContainText("Automatic completion is off for this rule; this shows what it would decide.");
    await expect(rule).toContainText("2 required sessions are still to be held");
    await expect(rule).toContainText("Still needed: ASCEND Phase 1");

    // No reason: the browser does not send the form. Spaces alone reach the server, which refuses them in words.
    const reason = row.getByLabel("Reason (required for either outcome)");
    await row.getByRole("button", { name: "Record as completed" }).click();
    expect(await reason.evaluate((el) => (el as HTMLInputElement).validity.valueMissing)).toBe(true);
    await reason.fill("   ");
    await pressAndConfirm(row.getByRole("button", { name: "Record as completed" }));
    await expect(page.getByRole("alert").filter({ hasText: "Write the reason for this outcome." })).toBeVisible();
    await expect(page.locator("li[data-enrolment-id]").filter({ hasText: "Tashi Palmo" }).locator(".chip").first()).toHaveText("Active");

    await page.locator("li[data-enrolment-id]").filter({ hasText: "Tashi Palmo" }).getByLabel("Reason (required for either outcome)").fill(REASON);
    await pressAndConfirm(page.locator("li[data-enrolment-id]").filter({ hasText: "Tashi Palmo" }).getByRole("button", { name: "Record as completed" }));
    await expect(page.getByRole("status").filter({ hasText: "Recorded as completed." })).toBeVisible();
    const done = page.locator("li[data-enrolment-id]").filter({ hasText: "Tashi Palmo" });
    await expect(done.locator(".chip").first()).toHaveText("Completed");
    await expect(done).toContainText(`Recorded as completed on ${istToday()}: ${REASON}`);
    // Closed: no form to record it again; the completion can only be revoked.
    await expect(done.getByRole("button", { name: /^Record as/ })).toHaveCount(0);
    await expect(done.getByRole("button", { name: "Revoke completion" })).toHaveCount(1);

    // The cohort CSV: a byte order mark, one row each, and the figures the page showed.
    const csvLink = page.getByRole("link", { name: "Download as CSV" });
    const download = await fetchHref(page, csvLink);
    expect(download.status).toBe(200);
    expect(download.type).toContain("text/csv");
    expect([...download.body.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const rows = parseCsv(download.body.toString("utf8"));
    const by = Object.fromEntries(rows.map((r) => [r.name, r]));
    expect(Object.keys(by).sort()).toEqual(["Padma Lhamo", "Phuntsog Wangyal", "Tashi Palmo"]);
    expect(by["Tashi Palmo"]).toMatchObject({ status: "completed", sessions_held: "1", attended: "1", absent: "0", minutes_attended: "55", consent: "verified", required_tasks_done: "1", required_tasks: "1" });
    // The trailing columns (AP-H, AP-J): her designation, and how she was completed.
    expect(by["Tashi Palmo"]).toMatchObject({ designation: DESIGNATION, completion_method: "admin", completion_rule: "ASCEND 0.1 completion" });
    expect(by["Padma Lhamo"]).toMatchObject({ status: "active", attended: "1", minutes_attended: "40", consent: "none", required_tasks_done: "0", required_tasks: "1", completion_method: "" });
    expect(by["Phuntsog Wangyal"]).toMatchObject({ status: "active", attended: "0", absent: "1", minutes_attended: "0", consent: "verified", required_tasks_done: "0", required_tasks: "1", designation: "Principal" });

    const allocation = await fetchHref(page, page.getByRole("link", { name: "Download allocation as CSV" }));
    expect(allocation.status).toBe(200);
    const allocated = allocation.body.toString("utf8");
    expect(allocated).toContain("Stanzin Dorjey");
    expect(allocated).toContain("Deachen Angmo");
    expect(allocated).toContain(WEBINAR_1);

    // Programme reports: the ASCEND 0.1 row says what the CSV says.
    const sum = (pick: (r: Record<string, string>) => number) => rows.reduce((n, r) => n + pick(r), 0);
    const held = Number(rows[0]!.sessions_held);
    await page.goto("/admin/programmes/reports");
    const cells = await page.locator(`tr[data-cohort-id="${id}"]`).first().locator("td").allInnerTexts();
    const [, , phase, active, paused, withdrawn, completed, notCompleted, sessionsHeld, attended, tasks] = cells.map((c) => c.trim());
    expect(phase).toBe("ASCEND Phase 1");
    expect({ active, paused, withdrawn, completed, notCompleted }).toEqual({
      active: String(rows.filter((r) => r.status === "active").length),
      paused: "0",
      withdrawn: "0",
      completed: String(rows.filter((r) => r.status === "completed").length),
      notCompleted: "0",
    });
    expect(sessionsHeld).toBe(String(held));
    expect(attended).toBe(`${sum((r) => Number(r.attended))} of ${held * rows.length}`);
    expect(tasks).toBe(`${sum((r) => Number(r.required_tasks_done))} of ${sum((r) => Number(r.required_tasks))}`);

    // Home's Programmes panel (ASCEND by default) reads the same, over both ASCEND cohorts: ASCEND 0.1,
    // and demo B (Sonam Dolkar, active, present at one of its two held sessions).
    await page.goto("/dashboard");
    const panel = page.getByTestId("programmes-panel");
    expect(await figure(page, "activeEnrolments")).toBe(2 + 1);
    expect(await figure(page, "completions")).toBe(1);
    expect(await figure(page, "sessionsHeld")).toBe(1 + 2);
    await expect(panel.locator('[data-figure="attendance"]')).toContainText(/(^|\D)3 of 5(\D|$)/);
    expect(await figure(page, "consentWaiting")).toBe(0);
    expect(await figure(page, "attemptsWaiting")).toBe(0);
  });

  test("persistence: a reload and a fresh sign-in show Tashi's saved state", async ({ page, browser }) => {
    const check = async (p: Page) => {
      await p.goto("/programmes");
      const enrolment = p.locator("section[data-enrolment-id]");
      await expect(enrolment.locator(".chip[data-status=completed]").first()).toHaveText("Completed");
      await expect(enrolment).toContainText(`Completed on ${istToday()}`);
      await expect(enrolment).toContainText(/Attended\s*1/i);
      await expect(enrolment).toContainText(/Minutes attended\s*55/i);
      await expect(p.locator("section[data-consent]")).toHaveAttribute("data-consent", "verified");
      await expect(p.locator("section[data-consent]")).toContainText("Received and verified.");
      await expect(p.locator("li[data-session-id]").filter({ hasText: WEBINAR_1 })).toContainText("Your attendance: Present");

      await p.goto("/programmes/assignments");
      await expect(task(p, PLAN).locator(".chip[data-status=approved]")).toHaveText("Approved");
      await expect(task(p, PLAN)).toContainText("Attempt 2");
      await task(p, PLAN).getByRole("link", { name: "Open" }).click();
      await expect(p.getByText(/shared sheet/)).toBeVisible();
      await expect(p.locator("li[data-submission-id]")).toContainText(FEEDBACK);

      // Home asks for neither the consent form nor the plan any more.
      await p.goto("/dashboard");
      await expect(todayCard(p)).toBeVisible();
      await expect(todayCard(p).getByRole("link", { name: "Send your consent form" })).toHaveCount(0);
      await expect(todayCard(p).getByRole("link", { name: new RegExp(PLAN) })).toHaveCount(0);
    };

    await signIn(page, "tashi");
    await check(page);
    // check() ends on Home: a reload shows the same.
    await page.reload();
    await expect(page).toHaveURL(/\/dashboard/);
    await expect(todayCard(page)).toBeVisible();
    await expect(todayCard(page).getByRole("link", { name: "Send your consent form" })).toHaveCount(0);
    await expect(todayCard(page).getByRole("link", { name: new RegExp(PLAN) })).toHaveCount(0);
    await check(page);
    await signOut(page);

    // A different browser, signing in from scratch.
    const fresh = await browser.newContext({ baseURL: test.info().project.use.baseURL });
    const other = await fresh.newPage();
    try {
      await signIn(other, "tashi");
      await check(other);
    } finally {
      await fresh.close();
    }
  });
});
