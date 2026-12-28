// RTT in the browser, on the same demo as 03: the teacher's pages and her
// unsent lesson plan (AP-M), the attendance a GML administrator takes and the
// indigenous trainer reads (AP-D), the trainer's session material (AP-F), the
// volunteer observer of a webinar, the mentor, the observer, a transfer that
// keeps history and the learning she started (AP-B), and the two people who
// hold two roles. Each step asserts what the page shows and what was saved (a
// reload, another person's page), not that a click happened.
//
// The steps run in order and share the demo data: run on a fresh
// `bash scripts/demo/up.sh --reset --no-app` (03 and 04 touch different rows).
import { expect, test, type Page } from "@playwright/test";
import { navHrefs, openSheet, openTable, SEEDED_ACTIVE_TEACHERS, signIn, unlockSection, pressAndConfirm } from "./support";


const READING = "Reading comprehension: live webinar";
const CPA = "CPA in mathematics: live webinar";
const DRAFT = "Fractions, Grade 4, Term 2";
/** The material progadmin adds to Reading comprehension, for its trainer to read (the base seed has none). */
const MODULE = { title: "Questioning before, during and after reading", description: "Three kinds of question a teacher asks around one passage." };
const LESSON = { title: "Asking a prediction question", body: "Show the title and the first picture; ask what the passage will be about, and write two answers on the board." };

/** The programme's date `days` from today, as the demo data sets it (IST). */
function istDay(days: number): { day: string; month: string; iso: string } {
  const d = new Date(Date.now() + 5.5 * 3_600_000 + days * 86_400_000);
  return { day: String(d.getUTCDate()).padStart(2, "0"), month: d.toLocaleString("en-US", { month: "short", timeZone: "UTC" }).toUpperCase(), iso: d.toISOString().slice(0, 16) };
}

/** One teacher's row on an RTT attendance sheet. */
const teacherRow = (page: Page, name: string) => page.locator("li[data-teacher-id]").filter({ hasText: name });

test.describe.serial("RTT journeys", () => {
  test("tsering: RTT shows her phase and subjects, and the CPA webinar has a Join link", async ({ page }) => {
    await signIn(page, "tsering");
    await page.goto("/rtt");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("RTT phases & subjects");
    await expect(page.getByText("3 phases · 5 terms · 3 subjects for Khaltsi, Leh.")).toBeVisible();
    // Phase 2 is hers; the others are not marked.
    const mine = page.locator("article.card").filter({ hasText: "Your phase" });
    await expect(mine).toHaveCount(1);
    await expect(mine).toContainText(/phase 2 \/ 3/i);
    await expect(mine).toContainText("3 subjects");
    // The subject cards: the open-assessments card links a quiz's subject by the same name.
    for (const subject of ["Reading comprehension", "CPA in mathematics", "Activity-based EVS"]) {
      await expect(page.locator('a.card[href^="/rtt/subject/"]').filter({ hasText: subject })).toBeVisible();
    }

    await page.getByRole("link", { name: /CPA in mathematics/ }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("CPA in mathematics");
    await expect(page.getByText("Cohort sessions (1)")).toBeVisible();
    const row = page.locator("tbody tr").filter({ hasText: CPA });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("webinar");
    await expect(row).toContainText("60 min");
    await expect(row).toContainText("3:00 pm");
    await expect(row.getByRole("link", { name: "Join" })).toHaveAttribute("href", "https://meet.google.com/demo-rtt-cpa");
    // Her attendance there is not taken yet.
    await expect(page.getByText("not taken yet")).toBeVisible();

    // The webinar calendar lists it with the same link.
    await page.goto("/rtt/online/synchronous");
    await expect(page.getByText(CPA).first()).toBeVisible();
    await expect(page.getByRole("link", { name: "Join link →" }).first()).toBeVisible();
  });

  test("tsering: My teaching, and the observation section opens with its password to show her cycle OBS-2026-001", async ({ page }) => {
    await signIn(page, "tsering");
    await page.goto("/teaching");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("My teaching");
    await expect(page.getByText(/Tsering Dolma: your classes, students, lesson plans and sessions/)).toBeVisible();
    await expect(page.getByRole("link", { name: /My classes →/ })).toBeVisible();
    await expect(page.getByText("Nothing of yours is waiting for approval.")).toBeVisible();

    // Behind its section password: Home says so until it is opened.
    await page.goto("/dashboard");
    await expect(page.getByRole("link", { name: "Unlock Observation to see what is waiting on you" })).toBeVisible();
    await unlockSection(page, "observation", "/observation");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Observation cycles");
    const cycles = page.locator("tbody tr");
    await expect(cycles).toHaveCount(1);
    await expect(cycles).toContainText("OBS-2026-001");
    await expect(cycles).toContainText("Tsering Dolma");
    await expect(cycles).toContainText("Reading comprehension — Grade 5");
    await expect(cycles).toContainText("baseline");
    await expect(cycles).toContainText("Nominated");

    await page.getByRole("link", { name: "OBS-2026-001" }).first().click();
    await expect(page).toHaveURL(/\/observation\/[0-9a-f-]{36}$/);
    await expect(page.locator("main")).toContainText("OBS-2026-001");
    // Opened: Home no longer asks her to unlock it.
    await page.goto("/dashboard");
    await expect(page.getByRole("link", { name: "Unlock Observation to see what is waiting on you" })).toHaveCount(0);
  });

  test("tsering: opens her unsent plan Fractions, Grade 4, Term 2 and sends it; My teaching then counts it as waiting", async ({ page }) => {
    await signIn(page, "tsering");
    await page.goto("/teaching/plans");
    await page.getByRole("link", { name: DRAFT, exact: true }).first().click();
    await expect(page).toHaveURL(/\/teaching\/plans\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(DRAFT);
    // Hers alone while it is a draft (02 checks the others cannot open it).
    await expect(page.getByText("A draft: only you can see and change it until you send it.")).toBeVisible();
    await expect(page.getByText("Halves and quarters with folded paper").first()).toBeVisible();

    await page.getByLabel(/Note for the approver/).fill("Ready for the Term 2 review.");
    await pressAndConfirm(page.getByRole("button", { name: "Send for approval" }));
    await expect(page.getByText("Sent for approval. It is locked until a programme administrator decides.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Send for approval" })).toHaveCount(0);

    // Saved, not just shown: the hub counts it as waiting, and still counts one plan.
    await page.goto("/teaching");
    await expect(page.getByText("1 of your records is waiting for a programme administrator.")).toBeVisible();
    await expect(page.locator("main").first().locator('a[href="/teaching/plans"]').filter({ hasText: "Lesson plans" })).toContainText(/Lesson plans\s*1\s*Lesson plans →/);
  });

  test("progadmin: the plan tsering sent is in Approvals, opens read only, and is listed under Course outlines", async ({ page }) => {
    await signIn(page, "progadmin");
    await page.goto("/approvals?type=lesson_plan");
    const entry = page.getByTestId("approval-entry").filter({ hasText: DRAFT });
    await expect(entry).toHaveCount(1);
    await expect(entry).toContainText("Sent by Tsering Dolma");
    await expect(entry).toContainText("Ready for the Term 2 review.");
    await entry.getByRole("link", { name: "Open the record" }).click();
    await expect(page).toHaveURL(/\/teaching\/plans\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(DRAFT);
    await expect(page.getByText("You are viewing Tsering Dolma's record as an approver.", { exact: false })).toBeVisible();

    await openTable(page, "Course outlines");
    await expect(page.locator("tbody tr").filter({ hasText: DRAFT })).toHaveCount(1);
  });

  test("progadmin: takes the Reading comprehension attendance from the sessions table; Tsering present, Fatima late", async ({ page }) => {
    await signIn(page, "progadmin");
    await openSheet(page, READING);
    // Taught across the whole programme: every active teacher is on the roster.
    await expect(page.locator("li[data-teacher-id]")).toHaveCount(SEEDED_ACTIVE_TEACHERS);
    await expect(page.getByTestId("attendance-tally")).toHaveText(`0 present · 0 late · 0 absent · 0 excused · ${SEEDED_ACTIVE_TEACHERS} not marked`);
    for (const who of ["Tsering Dolma", "Fatima Bano", "Rinchen Angmo"]) await expect(teacherRow(page, who)).toHaveCount(1);

    await teacherRow(page, "Tsering Dolma").getByRole("radio", { name: "Present", exact: true }).check();
    await teacherRow(page, "Fatima Bano").getByRole("radio", { name: "Late", exact: true }).check();
    await page.getByRole("button", { name: "Save attendance" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Saved: 2 marks changed." })).toBeVisible();
    await expect(page.getByTestId("attendance-tally")).toHaveText(`1 present · 1 late · 0 absent · 0 excused · ${SEEDED_ACTIVE_TEACHERS - 2} not marked`);

    await page.goto(page.url().split("?")[0]!);
    await expect(teacherRow(page, "Tsering Dolma").getByRole("radio", { name: "Present", exact: true })).toBeChecked();
    await expect(teacherRow(page, "Tsering Dolma")).toContainText("Marked by Demo Programme Admin");
    await expect(teacherRow(page, "Fatima Bano").getByRole("radio", { name: "Late", exact: true })).toBeChecked();
    await expect(teacherRow(page, "Padma Lhamo").getByRole("radio", { name: "Present", exact: true })).not.toBeChecked();
    await expect(teacherRow(page, "Padma Lhamo")).toContainText("Not marked yet");
  });

  test("progadmin: adds a module and its lesson to Reading comprehension in the RTT tables", async ({ page }) => {
    await signIn(page, "progadmin");
    /** The table's Add new form. */
    const add = page.locator('form[data-form-mode="create"]');
    await openTable(page, "RTT Modules");
    await add.locator('select[name="rttSubjectId"]').selectOption({ label: "Reading comprehension" });
    await add.locator('[name="sequence"]').fill("1");
    await add.locator('[name="title"]').fill(MODULE.title);
    await add.locator('[name="description"]').fill(MODULE.description);
    await add.getByRole("button", { name: "Add row" }).click();
    await expect(page.locator("tbody tr").filter({ hasText: MODULE.title })).toHaveCount(1);

    await openTable(page, "RTT Lessons");
    await add.locator('select[name="rttModuleId"]').selectOption({ label: MODULE.title });
    await add.locator('[name="sequence"]').fill("1");
    await add.locator('[name="title"]').fill(LESSON.title);
    await add.locator('[name="bodyMd"]').fill(LESSON.body);
    await add.getByRole("button", { name: "Add row" }).click();
    await expect(page.locator("tbody tr").filter({ hasText: LESSON.title })).toHaveCount(1);
  });

  test("rinchen (indigenous trainer): Training offers her webinar's attendance, read only and without her own row, and its session material", async ({ page }) => {
    await signIn(page, "rinchen");
    // A teacher's own menus and Training.
    expect(await navHrefs(page)).toEqual(expect.arrayContaining(["/teaching", "/rtt", "/training"]));
    await page.goto("/training");
    await expect(page.locator("li[data-session-id]")).toHaveCount(1);
    const webinar = page.locator("li[data-session-id]").filter({ hasText: READING });
    await expect(webinar).toContainText("Trainer");
    await expect(webinar).toContainText("Refresher Teacher Training");
    await expect(page.getByRole("link", { name: "Take attendance" })).toHaveCount(0);
    await webinar.getByRole("link", { name: "View attendance" }).click();

    await expect(page.getByRole("heading", { level: 1 })).toHaveText(READING);
    await expect(page.getByRole("note").filter({ hasText: "Attendance is recorded and corrected by GML administrators. This is a read-only view." })).toBeVisible();
    await expect(page.getByRole("radio")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Save attendance|Mark all present/ })).toHaveCount(0);
    // Everyone the admin sees, but her own row.
    await expect(page.locator("li[data-teacher-id]")).toHaveCount(SEEDED_ACTIVE_TEACHERS - 1);
    await expect(teacherRow(page, "Rinchen Angmo")).toHaveCount(0);
    await expect(page.getByTestId("attendance-tally")).toHaveText(`1 present · 1 late · 0 absent · 0 excused · ${SEEDED_ACTIVE_TEACHERS - 3} not marked`);
    await expect(teacherRow(page, "Tsering Dolma")).toContainText("Present");
    await expect(teacherRow(page, "Tsering Dolma")).toContainText("Marked by Demo Programme Admin");
    await expect(teacherRow(page, "Fatima Bano")).toContainText("Late");
    await expect(teacherRow(page, "Padma Lhamo")).toContainText("Not marked yet");

    // The material of the session she teaches: its subject's modules and lessons, read only.
    await page.goto("/training");
    await page.locator("li[data-session-id]").filter({ hasText: READING }).getByRole("link", { name: "Session material" }).click();
    await expect(page).toHaveURL(/\/training\/material\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(READING);
    const module = page.locator("li[data-module-id]").filter({ hasText: MODULE.title });
    await expect(module).toHaveCount(1);
    await expect(module).toContainText(MODULE.description);
    await expect(module.locator("li[data-lesson-id]")).toContainText(LESSON.title);
    await expect(module.locator("li[data-lesson-id]")).toContainText(LESSON.body);
    await expect(page.locator("main").first().locator("form")).toHaveCount(0);
  });

  test("tsering: the attendance the programme admin took shows on her subject page", async ({ page }) => {
    await signIn(page, "tsering");
    await page.goto("/rtt");
    await page.locator('a.card[href^="/rtt/subject/"]').filter({ hasText: "Reading comprehension" }).click();
    const row = page.locator("tbody tr").filter({ hasText: READING });
    await expect(row).toContainText("Present");
    await expect(page.getByText("not taken yet")).toHaveCount(0);
  });

  test("karma (volunteer observer): observes Rinchen's webinar, submits the five-part feedback, and cannot change it", async ({ page }) => {
    await signIn(page, "karma");
    await page.goto("/training");
    const webinar = page.locator("li[data-session-id]").filter({ hasText: READING });
    await expect(webinar).toContainText("Training observer");
    // An observer observes; she has no attendance and no material.
    await expect(webinar.getByRole("link", { name: /attendance/i })).toHaveCount(0);
    await expect(webinar.getByRole("link", { name: "Session material" })).toHaveCount(0);
    await webinar.getByRole("link", { name: "Observe the training" }).click();

    await expect(page).toHaveURL(/\/training\/observe\/[0-9a-f-]{36}$/);
    const section = page.locator("section[data-observed-id]").filter({ hasText: "Rinchen Angmo" });
    await expect(section).toHaveCount(1);
    await expect(section).toContainText("Trainer");

    // An empty form cannot be submitted.
    await pressAndConfirm(section.getByRole("button", { name: "Submit" }));
    await expect(page.getByRole("alert").filter({ hasText: "Write something in at least one field before submitting." })).toBeVisible();

    // The five parts and the overall comment, as the form names them.
    const feedback = {
      deliveryFeedback: "Clear pacing; the recap after each reading passage worked well.",
      pedagogyFeedback: "Modelled read-aloud before asking teachers to try it.",
      contentFeedback: "Matched the Phase 2 reading comprehension outline.",
      engagementFeedback: "Most teachers answered in chat; two stayed silent.",
      recommendations: "Add a five-minute break halfway through.",
      overallComment: "A strong session.",
    };
    for (const label of ["Delivery", "Pedagogy", "Content", "Participant engagement", "Recommendations", "Overall comment"]) await expect(section).toContainText(label);
    for (const [name, text] of Object.entries(feedback)) await section.locator(`textarea[name="${name}"]`).fill(text);
    await section.getByRole("button", { name: "Save draft" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Draft saved." })).toBeVisible();
    // The draft is kept.
    await page.reload();
    await expect(page.locator("section[data-observed-id] textarea[name=\"deliveryFeedback\"]")).toHaveValue(feedback.deliveryFeedback);

    await pressAndConfirm(page.locator("section[data-observed-id]").getByRole("button", { name: "Submit" }));
    await expect(page.getByRole("status").filter({ hasText: "Observation submitted." })).toBeVisible();

    // Final: the words are shown, and there is nothing left to edit or submit.
    const after = async () => {
      const done = page.locator("section[data-observed-id]").filter({ hasText: "Rinchen Angmo" });
      await expect(done).toContainText("Submitted");
      for (const text of Object.values(feedback)) await expect(done).toContainText(text);
      await expect(done.locator("textarea")).toHaveCount(0);
      await expect(done.getByRole("button")).toHaveCount(0);
    };
    await after();
    await page.reload();
    await after();
  });

  test("anjali (mentor): opens Mentorship, sees Tsering's pairing with next week's meeting, logs a past meeting and sets its outcome", async ({ page }) => {
    await signIn(page, "anjali");
    await unlockSection(page, "mentorship", "/mentorship");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Pairings");
    // A pairing row, not the list's own "Mentees needing attention" link (/mentorship/attention).
    const pairings = page.locator('a[href^="/mentorship/"]:not([href="/mentorship/attention"])');
    await expect(pairings).toHaveCount(5);
    await expect(pairings.filter({ hasText: "Tsering Dolma" })).toHaveCount(1);
    await expect(pairings.filter({ hasText: "Rinchen Angmo" })).toContainText("review");
    await pairings.filter({ hasText: "Tsering Dolma" }).click();

    // The meeting booked for next week.
    await expect(page).toHaveURL(/\/mentorship\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Tsering Dolma");
    await expect(page.getByText(/Q1 · Started .* · 1 meeting$/)).toBeVisible();
    const next = istDay(6);
    await expect(page.getByText(next.day, { exact: true }).first()).toBeVisible();
    await expect(page.getByText(next.month, { exact: true }).first()).toBeVisible();
    await expect(page.getByText("4:00 pm")).toBeVisible();
    await expect(page.getByText("By video call")).toBeVisible();
    await expect(page.getByText("45m")).toBeVisible();
    await expect(page.getByRole("link", { name: /^Cancel the meeting on/ })).toBeVisible();

    // A meeting three days ago, logged afterwards: held, and the count goes up.
    const past = istDay(-3);
    await page.getByRole("link", { name: "Log a new meeting" }).click();
    await page.getByLabel("When *").fill(`${past.iso.slice(0, 10)}T11:00`);
    await page.getByLabel("Duration (min)").fill("30");
    await page.getByLabel("How").selectOption({ label: "By phone" });
    await page.getByLabel("Notes").fill("Reviewed the phonics routine; Tsering will try a daily read-aloud.");
    await page.getByRole("button", { name: "Save meeting" }).click();
    await expect(page.getByText(/Q1 · Started .* · 2 meetings$/)).toBeVisible();
    await expect(page.getByText("Reviewed the phonics routine; Tsering will try a daily read-aloud.")).toBeVisible();
    await expect(page.locator('[data-meeting-status="held"]')).toHaveCount(1);
    await expect(page.getByText("By phone")).toBeVisible();
    await expect(page.getByText("30m")).toBeVisible();

    // Its outcome: missed. A missed meeting is not counted.
    await page.getByRole("button", { name: "Mark as missed" }).click();
    await expect(page.locator('[data-meeting-status="missed"]')).toHaveCount(1);
    await expect(page.locator('[data-meeting-status="held"]')).toHaveCount(0);
    await expect(page.getByText(/Q1 · Started .* · 1 meeting$/)).toBeVisible();

    // And back to held; the saved state survives a reload.
    await page.getByRole("button", { name: "Mark as held" }).click();
    await expect(page.locator('[data-meeting-status="held"]')).toHaveCount(1);
    await page.reload();
    await expect(page.locator('[data-meeting-status="held"]')).toHaveCount(1);
    await expect(page.getByText(/Q1 · Started .* · 2 meetings$/)).toBeVisible();

    // The pairings list counts it too.
    await page.getByRole("link", { name: "← All pairings" }).click();
    await expect(page.locator('a[href^="/mentorship/"]').filter({ hasText: "Tsering Dolma" })).toContainText("2 meetings");
  });

  test("observer (Lobzang Tundup): the observation section shows his four cycles", async ({ page }) => {
    await signIn(page, "observer");
    await unlockSection(page, "observation", "/observation");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Observation cycles");
    const rows = page.locator("tbody tr");
    await expect(rows).toHaveCount(4);
    for (const code of ["OBS-2026-001", "OBS-2026-002", "OBS-2026-003", "OBS-2026-004"]) await expect(rows.filter({ hasText: code })).toHaveCount(1);
    await expect(rows.filter({ hasText: "OBS-2026-004" })).toContainText("Post submitted");
    await expect(rows.filter({ hasText: "OBS-2026-003" })).toContainText("Observed");
    await expect(rows.filter({ hasText: "OBS-2026-002" })).toContainText("Pre submitted");
    await expect(rows.filter({ hasText: "OBS-2026-001" })).toContainText("Nominated");
    // Not the cycles of the other observers (005 to 008).
    await expect(page.getByText("OBS-2026-005")).toHaveCount(0);
  });

  test("progadmin: transfers Fatima Bano from GMS Drass to GHS Kargil this year; both postings are kept, and the Drass subject she started stays open to her", async ({ page }) => {
    await signIn(page, "progadmin");
    // Data > Teachers, from the menu; the Postings link is on her row.
    await page.locator('aside a[href="/admin/data/teachers"]').click();
    await expect(page).toHaveURL(/\/admin\/data\/teachers$/);
    const fatima = page.locator("tbody tr").filter({ hasText: "Fatima Bano" });
    await expect(fatima).toHaveCount(1);
    await expect(fatima).toContainText("GMS Drass");
    await fatima.getByRole("link", { name: "Postings" }).click();

    await expect(page).toHaveURL(/\/admin\/teachers\/[0-9a-f-]{36}\/postings$/);
    await expect(page.getByText("Current school: GMS Drass (GMS-DRS).")).toBeVisible();
    const history = page.locator("table").first();
    await expect(history.locator("tbody tr")).toHaveCount(1);
    await expect(history).toContainText("GMS Drass");
    // Nothing is kept yet: the Drass subject is where she works.
    await expect(page.getByTestId("kept-learning")).toHaveCount(0);

    const year = String(new Date(Date.now() + 5.5 * 3_600_000).getUTCFullYear());
    const transfer = page.locator("form").filter({ has: page.getByRole("button", { name: "Record transfer" }) });
    await transfer.locator('select[name="toSchoolId"]').selectOption({ label: "GHS Kargil (GHS-KGL) · Kargil · Kargil" });
    await transfer.locator('select[name="leftYear"]').selectOption(year);
    await transfer.locator('select[name="startYear"]').selectOption(year);
    await pressAndConfirm(page.getByRole("button", { name: "Record transfer" }));
    await expect(page.getByRole("status").filter({ hasText: "Transfer recorded." })).toBeVisible();
    await expect(page.getByText("Current school: GHS Kargil (GHS-KGL).")).toBeVisible();
    await expect(history.locator("tbody tr")).toHaveCount(2);
    // She was marked present at its webinar in Drass, so it stays open to her although Kargil does not teach it (AP-B).
    const kept = page.getByTestId("kept-learning");
    await expect(kept.getByRole("heading", { name: "Learning kept from earlier postings" })).toBeVisible();
    await expect(kept).toContainText("Multigrade teaching in Drass · started");

    // Her profile: both postings with years, the new school current, her RTT enrolment untouched.
    await page.getByRole("link", { name: "Open profile" }).click();
    await expect(page).toHaveURL(/\/repo\/teacher\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Fatima Bano");
    await expect(page.getByText(/Teaches English at GHS-KGL GHS Kargil/)).toBeVisible();
    await expect(page.getByText("Posting history", { exact: true })).toBeVisible();
    const postings = page.locator("li").filter({ hasText: /\d{4}–(present|\d{4})/ });
    await expect(postings).toHaveCount(2);
    await expect(postings.filter({ hasText: "GHS Kargil" })).toContainText(`${year}–present`);
    await expect(postings.filter({ hasText: "GMS Drass" })).toContainText(`${year}–${year}`);
    await expect(page.getByText("Refresher Teacher Training · All RTT participants")).toBeVisible();
    await expect(page.getByText("Phase 2").first()).toBeVisible();
  });

  test("padma (teacher and ASCEND participant): the teacher's pages plus My programmes", async ({ page }) => {
    await signIn(page, "padma");
    expect(await navHrefs(page)).toEqual(expect.arrayContaining(["/dashboard", "/teaching", "/rtt", "/programmes"]));
    await page.goto("/teaching");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("My teaching");
    await expect(page.getByText(/Padma Lhamo: your classes/)).toBeVisible();
    await page.goto("/rtt");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("RTT phases & subjects");
    await expect(page.getByRole("link", { name: /CPA in mathematics/ })).toBeVisible();

    await page.goto("/programmes");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("My programmes");
    await expect(page.locator("section[data-enrolment-id]").getByRole("heading", { name: /ASCEND\s*·\s*ASCEND 0\.1/ })).toBeVisible();
    await expect(page.locator("section[data-consent]")).toHaveAttribute("data-consent", "none");
    // Home carries both: the teacher's cards and the participant's rows.
    await page.goto("/dashboard");
    await expect(page.getByRole("link", { name: "Open My teaching" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Send your consent form" })).toBeVisible();
    // She is not staff: no Training, no admin.
    expect(await navHrefs(page)).not.toContain("/training");
  });

  test("iqbal (mentor and RTT trainer): Mentorship plus Training with the CPA webinar, whose attendance he views", async ({ page }) => {
    await signIn(page, "iqbal");
    expect(await navHrefs(page)).toEqual(expect.arrayContaining(["/mentorship", "/training"]));
    await unlockSection(page, "mentorship", "/mentorship");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Pairings");
    await expect(page.locator('a[href^="/mentorship/"]:not([href="/mentorship/attention"])')).toHaveCount(5);

    await page.goto("/training");
    await expect(page.locator("li[data-session-id]")).toHaveCount(1);
    const webinar = page.locator("li[data-session-id]").filter({ hasText: CPA });
    await expect(webinar).toContainText("Trainer");
    await expect(webinar).toContainText("3:00 pm");
    await expect(webinar.getByRole("link", { name: "Take attendance" })).toHaveCount(0);
    await webinar.getByRole("link", { name: "View attendance" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(CPA);
    // A webinar not yet held can still be opened, read only; nobody is marked.
    await expect(page.getByTestId("attendance-tally")).toContainText("not marked");
    await expect(page.getByRole("radio")).toHaveCount(0);
  });
});
