// The pictures of the role guides (content/roles.mjs), on a THROWAWAY copy of the test site (README.md): the invented
// people there have begun and finished some work. Nothing here sends, releases or decides; two pictures type a word.
const L = "Cycle 1, Leh";

export function roleShots({ main, tour, text, inMain, helpers }) {
  const { hrefOf, subject, lesson, teachBack, cycle, unlock } = helpers;
  /** A phone picture: one screen, scrolled so that `at` stands near the top. */
  const phone = (name, who, path, marks, more = {}) => ({ name: `g-${name}`, who, phone: true, path, overlay: true, marks, ...more });
  /** A computer picture: the part of the page that matters, in a narrow window so that its letters stay large. */
  const wide = (name, who, path, crop, marks, more = {}) => ({ name: `g-${name}`, who, width: 1000, path: typeof path === "string" ? path : undefined, go: typeof path === "string" ? undefined : path, crop, marks, pad: 14, tight: true, ...more });
  const button = (n) => (p) => p.locator(main).getByRole("button", { name: n, exact: true }).first();
  const link = (n) => (p) => p.locator(main).getByRole("link", { name: n }).first();
  const tab = (n) => (p) => p.locator("nav >> visible=true").getByRole("link", { name: n }).first();
  const task = (code) => `/programmes/learn/${code.slice(0, 2)}/${code}`;
  /** A person's page, from the page of the cohort. */
  const person = (name) => async (page) => {
    await page.goto(await hrefOf(page, "/admin/programmes", L), { waitUntil: "networkidle" });
    await page.goto(await page.locator("a[href^='/admin/programmes/participants/']").filter({ hasText: name }).first().getAttribute("href"), { waitUntil: "networkidle" });
  };
  const cohort = async (page) => page.goto(await hrefOf(page, "/admin/programmes", L), { waitUntil: "networkidle" });
  const progress = async (page) => {
    await page.goto("/admin/programmes/workbook/progress", { waitUntil: "networkidle" });
    const id = await page.locator("select[name='cohort'] option", { hasText: L }).first().getAttribute("value");
    await page.goto(`/admin/programmes/workbook/progress?cohort=${id}`, { waitUntil: "networkidle" });
  };
  const paper = async (page) => {
    await progress(page);
    await page.goto(await page.locator("tr", { hasText: "Tsering Example" }).locator("a[href*='#paper']").first().getAttribute("href"), { waitUntil: "networkidle" });
  };
  const activity = (title) => async (page) => page.goto(await hrefOf(page, "/admin/programmes/workbook", title), { waitUntil: "networkidle" });
  const reviewOf = (title) => async (page) => {
    await page.goto("/programmes/review", { waitUntil: "networkidle" });
    await page.goto(await page.locator(tour("review-person")).filter({ hasText: "Asha Example" }).locator("a", { hasText: title }).first().getAttribute("href"), { waitUntil: "networkidle" });
  };
  const sheet = async (page) => {
    await page.goto("/admin/data/rtt-sessions", { waitUntil: "networkidle" });
    await page.goto(await page.locator("tr", { hasText: "Training day 1" }).locator("a[href^='/attendance/']").first().getAttribute("href"), { waitUntil: "networkidle" });
  };
  const user = (page, name) => page.locator("[data-testid='admin-user-row']").filter({ hasText: name }).first();
  /** One person's box on the Users page: the others are taken out of the picture. */
  const onlyUser = (name) => async (page) => {
    await page.goto("/admin/users", { waitUntil: "networkidle" });
    await user(page, name).evaluate((el) => {
      el.querySelectorAll("details").forEach((d) => (d.open = true));
      document.querySelectorAll("[data-testid='admin-user-row']").forEach((r) => r !== el && (r.style.display = "none"));
    });
  };
  const panel = "[data-testid='membership-panel']";
  const checked = async (page) => {
    await page.goto("/admin/programmes/onboarding", { waitUntil: "networkidle" });
    await page.locator("select[name=cohortId]").selectOption({ label: `ASCEND · ${L}` });
    await page.locator("input[name=file]").setInputFiles(process.env.GUIDES_LIST);
    await page.locator("[data-tour=onboarding-upload] button[type=submit]").first().click();
    await page.locator("[data-testid=onboarding-check]").waitFor();
  };
  /** Leh's two rows only: a person sees the table shorter than it is, never different words. */
  const windows = async (page) => {
    await page.goto("/admin/programmes/mel", { waitUntil: "networkidle" });
    await page.evaluate((label) => {
      for (const f of [...document.querySelectorAll("#main-content form")].filter((f) => f.querySelector("input[type=datetime-local]"))) {
        // The row: the largest box around the form that holds no other cohort's form.
        let row = f;
        while (row.parentElement.querySelectorAll("input[name=opensAt], input[type=datetime-local]").length <= 2) row = row.parentElement;
        if (row.textContent.includes(label)) row.dataset.leh = "1"; else row.style.display = "none";
      }
    }, L);
  };
  /** The last table moved to its right end, as a person moves it. */
  const toTheRight = (page) => page.locator(main).locator("table").last().evaluate((t) => { for (let e = t; e; e = e.parentElement) e.scrollLeft = 9999; });
  const forgot = async (page) => {
    await page.goto("/login", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /forgot/i }).or(page.getByRole("link", { name: /forgot/i })).first().click();
    await page.waitForTimeout(600);
  };
  const openPanel = async (page) => {
    await page.locator("[data-help-anchor='topbar-help']").filter({ visible: true }).first().click();
    await page.getByRole("button", { name: "Take a tour of this page" }).waitFor();
    await page.waitForTimeout(400);
  };
  /** To the last step of a task that is filled in. Next saves what is there, as for any participant. */
  const toCheck = async (page) => {
    for (let i = 0; i < 9 && !(await page.getByRole("heading", { name: "Check and submit" }).count()); i++) { await page.getByRole("button", { name: "Next", exact: true }).click(); await page.waitForTimeout(500); }
    await page.evaluate(() => window.scrollTo(0, 0));
  };
  const offline = async (page) => {
    const box = page.locator(`${main} textarea`).first();
    await page.context().setOffline(true);
    await box.pressSequentially(" ");
    await page.getByText("Not saved yet, we will try again").first().waitFor();
  };

  const RC = "Reading comprehension";
  const pairing = async (page) => page.goto(await hrefOf(page, "/mentorship", "Yangchen Example"), { waitUntil: "networkidle" });
  const rc = (p) => p.locator("details[data-subject]").filter({ hasText: RC }).first();
  const curriculum = async (page) => {
    await page.goto("/admin/curriculum", { waitUntil: "networkidle" });
    await rc(page).evaluate((d) => (d.open = true));
  };

  return [
    // ── Signing in, on a phone ──
    phone("start", undefined, "/login/start", ["input[name=username]", "input[name=code]", "input[type=password] >> nth=0", "button[type=submit]"], { from: 2, crop: [(p) => p.getByRole("heading", { name: "Use your code" }), "button[type=submit]"], pad: 22 }),
    phone("start-0", undefined, "/login", [(p) => p.getByText("First time here? Use your code").first()], { crop: ["input[name=email]", (p) => p.getByText("Request an account").first()], pad: 24 }),
    phone("login", undefined, "/login", ["input[name=email]", "input[type=password]", "button[type=submit]"], { crop: [(p) => p.getByText("Welcome back").first(), (p) => p.getByText("First time here? Use your code").first()], pad: 24 }),
    phone("forgot", undefined, undefined, [(p) => p.getByText("I have a code").first()], { go: forgot, crop: [(p) => p.getByRole("heading", { name: "Reset your password" }), (p) => p.getByText("Back to sign in").first(), (p) => p.getByText("Contact your programme").first()], pad: 24 }),
    // ── ASCEND participant ──
    phone("p-home", "asha", "/dashboard", [link("Continue"), "nav >> visible=true", "[data-help-anchor='topbar-help'] >> visible=true", (p) => p.getByRole("button", { name: /sign out/i }).filter({ visible: true }).first()]),
    phone("p-consent", "firstday", "/programmes/consent", [`${tour("consent-commitments")} input[type=checkbox]`], { at: tour("consent-commitments") }),
    phone("p-consent-end", "firstday", "/programmes/consent", [`${tour("consent-sign")} input[type=checkbox]`, `${tour("consent-sign")} input:not([type=checkbox], [type=hidden]) >> nth=0`, `${tour("consent-submit")} >> button, ${tour("consent-submit")}`], { at: tour("consent-sign"), from: 2 }),
    phone("p-survey", "asha", "/programmes/survey/baseline", ["fieldset >> nth=0"], { at: tour("survey-progress") }),
    phone("p-survey-end", "asha", "/programmes/survey/baseline", [button("Next"), button("Save draft")], { at: "fieldset >> nth=4", from: 2 }),
    phone("p-learn", "asha", "/programmes/learn", [link("Do this next")], { at: link("Do this next"), lift: 420 }),
    phone("p-write", "asha", task("M1-A09"), [`${main} textarea >> nth=0`, button("Save and leave")], { at: `${main} textarea >> nth=0`, lift: 130 }),
    phone("p-check", "asha", task("M1-A10"), [button("Submit")], { act: toCheck, at: (p) => p.getByRole("heading", { name: "Check and submit" }), crop: [(p) => p.getByRole("heading", { name: "Check and submit" }), button("Save and leave"), main], pad: 0 }),
    phone("p-table", "asha", task("M1-A10"), [`${main} table textarea >> nth=0`, `${main} table textarea >> nth=1`], { at: `${main} table tbody tr >> nth=0` }),
    phone("p-private", "asha", task("M1-A13R"), [(p) => p.getByText("Only you can see this.").first(), `${main} textarea >> nth=0`], { at: "h2 >> nth=0" }),
    phone("p-private-end", "asha", task("M1-A13R"), [button("Mark as done")], { at: button("Mark as done"), lift: 420, from: 3 }),
    phone("p-film", "asha", task("M1-A14F"), ["video >> nth=0"], { chrome: true, at: "h2 >> nth=0", wait: 2500 }),
    phone("p-notes", "asha", "/programmes/notes", [link("Open the activity")]),
    phone("p-reviewed", "asha", task("M1-A01"), [(p) => p.locator(main).getByText(/Reviewed on/).first()]),
    phone("p-days", "asha", "/programmes", [(p) => p.locator(main).getByText("Attended", { exact: true }).first(), (p) => p.locator(main).getByText(/Your attendance:/).first()], { at: (p) => p.getByRole("heading", { name: /Cycle 1, Leh/ }) }),
    phone("p-offline", "asha", task("M1-A09"), [(p) => p.locator("header >> visible=true").getByText(/Offline/).first(), (p) => p.locator(main).getByText(/not saved yet/i).first()], { act: offline, after: (page) => page.context().setOffline(false), at: (p) => p.locator(main).getByText(/Your text is not saved yet/).first(), lift: 520 }),
    phone("help", "asha", "/dashboard", [(p) => p.getByRole("button", { name: "Take a tour of this page" }), "[data-help-actions] summary", (p) => p.getByRole("tab", { name: "Helpdesk" })], { act: openPanel, crop: [(p) => p.getByText("LMS Guide").first(), (p) => p.getByText("Forgot your password or username?").first(), (p) => p.getByRole("button", { name: "Close" }).first()], pad: 26 }),
    phone("settings", "asha", "/settings", [(p) => p.locator(main).getByText("English", { exact: true }).first(), (p) => p.locator("header >> visible=true").getByRole("button", { name: /sign out/i }).first()], { at: (p) => p.getByRole("heading", { name: "Language" }) }),
    wide("language", "trainerleh", "/dashboard", ["[data-testid=topbar-language-picker]", (p) => p.locator("header >> visible=true").getByRole("button", { name: /sign out/i }).first(), "[data-testid=topbar-language-picker] ul"], ["[data-testid=topbar-language-picker] summary", "[data-testid=topbar-language-picker] ul li >> nth=1", (p) => p.locator("header >> visible=true").getByRole("button", { name: /sign out/i }).first()], { open: "[data-testid=topbar-language-picker]", overlay: true, pad: 22 }),
    // ── Trainer ──
    wide("t-list", "trainerleh", "/programmes/review", ["h1", (p) => p.locator(tour("review-person")).first()], [tour("review-filters"), `${tour("review-person")} a[href^='/programmes/review/']`], { maxH: 640 }),
    wide("t-answer", "trainerleh", reviewOf("Review of Listening"), ["h1", tour("review-action")], [`${main} h2`, `${tour("review-action")} summary`], { maxH: 820, open: `${tour("review-action")} details` }),
    wide("t-private", "trainerleh", reviewOf("A Case Study"), ["h1", tour("review-action")], [(p) => p.locator(main).getByText(/private/).first(), tour("review-action")], { maxH: 620 }),
    wide("t-tasks", "trainerleh", "/programmes/cohort-workbook", ["h1", `${tour("trainer-cohort")} li >> nth=6`], [`${tour("trainer-cohort")} a >> nth=0`], { maxH: 460 }),
    // ── Programme Admin, ASCEND ──
    wide("a-menu", "progadmin", "/admin/programmes", ["h1", tour("programmes-list")], [tour("programmes-links"), link(L)], { maxH: 420 }),
    wide("a-cohort", "progadmin", "/admin/data/cohorts", ["h1", tour("data-add")], [`${tour("data-add")} select >> nth=0`, `${tour("data-add")} input[name=label]`, (p) => p.locator(tour("data-add")).getByRole("button", { name: "Add row" })], { maxH: 620 }),
    wide("a-check", "progadmin", "/admin/programmes/onboarding", ["h1", tour("onboarding-upload")], ["select[name=cohortId]", "input[name=file]", button("Check only")], { maxH: 560 }),
    wide("a-checked", "progadmin", checked, ["[data-testid=onboarding-check]"], ["[data-testid=onboarding-fingerprint]", "[data-testid=onboarding-check] tbody td:nth-child(4)"], { maxH: 620 }),
    wide("a-person", "progadmin", cohort, ["h1", (p) => p.locator(tour("cohort-people")).locator("li").nth(2)], [`${tour("cohort-people")} a[href^='/admin/programmes/participants/'] >> nth=0`], { maxH: 460 }),
    wide("a-code", "progadmin", person("Diskit"), ["[data-section=sign-in-code]"], ["[data-section=sign-in-code] button"], { maxH: 420 }),
    wide("a-consent", "progadmin", "/admin/programmes/consent", ["h1", `${tour("consent-waiting")} li >> nth=0`], [link("Open the form"), button("Verify"), button("Reject")], { maxH: 420 }),
    wide("a-consent-paper", "progadmin", person("Diskit"), [tour("participant-consent")], [`${tour("participant-consent")} input[type=file]`], { maxH: 480 }),
    wide("a-create", "progadmin", "/admin/users", ["h1", tour("users-create")], [`${tour("users-create")} input[type=email]`, `${tour("users-create")} select >> nth=0`, (p) => p.getByRole("button", { name: "Generate" }), (p) => p.getByRole("button", { name: "Create account" })], { maxH: 620 }),
    wide("a-staff", "progadmin", "/admin/data/programme-staff", ["h1", tour("data-add")], [`${tour("data-add")} select >> nth=0`, `${tour("data-add")} select[name*=ohort]`, `${tour("data-add")} select[name*=eviews]`, (p) => p.locator(tour("data-add")).getByRole("button", { name: "Add row" })], { maxH: 760 }),
    wide("a-window", "progadmin", windows, ["[data-leh] >> nth=0", "[data-leh] >> nth=1"], [(p) => p.locator("[data-leh]").getByRole("button", { name: "Open or update" }).first(), (p) => p.locator("[data-leh]").getByRole("button", { name: "Close" }).first()], { maxH: 420 }),
    wide("a-task", "progadmin", activity("The Personal Side"), [tour("workbook-preview")], [], { maxH: 620 }),
    wide("a-release", "progadmin", activity("The Personal Side"), [tour("workbook-releases")], [(p) => p.locator(tour("workbook-releases")).getByText("Change this release").first(), (p) => p.locator(tour("workbook-releases")).getByRole("button", { name: "Stop" }).first()], { maxH: 760 }),
    wide("a-module", "progadmin", async (page) => page.goto(await hrefOf(page, "/admin/programmes/workbook", "Open module"), { waitUntil: "networkidle" }), [tour("workbook-release-module")], [`${tour("workbook-release-module")} select >> nth=0`, `${tour("workbook-release-module")} button >> nth=0`], { maxH: 620 }),
    wide("a-day", "progadmin", "/admin/data/rtt-sessions", ["h1", tour("data-add")], [`${tour("data-add")} select >> nth=0`, `${tour("data-add")} select[name*=ohort]`, `${tour("data-add")} input[name=title]`, `${tour("data-add")} input[type=datetime-local]`], { maxH: 820 }),
    wide("a-sheet", "progadmin", sheet, ["h1", (p) => p.locator(main).getByText("Tsering Example").first()], [(p) => p.locator(main).getByText("Present", { exact: true }).first(), (p) => p.locator(main).locator("textarea, input[type=text]").first()], { maxH: 620 }),
    wide("a-progress", "progadmin", progress, [tour("workbook-filters"), tour("workbook-figures")], [`${tour("workbook-filters")} select >> nth=0`, link("Download these numbers (CSV)"), link("Paper work")], { maxH: 1100 }),
    wide("a-paper", "progadmin", paper, ["#paper"], ["#paper fieldset", "#paper input[name=seen]", "#paper button[type=submit]"], { maxH: 900 }),
    wide("a-exempt", "progadmin", progress, [(p) => p.getByRole("heading", { name: "Each person" }), (p) => p.locator(main).locator("table").last().getByText("Exempt", { exact: true }).first()], [(p) => p.locator(main).locator("table").last().getByText("Exempt", { exact: true }).first()], { maxH: 640, act: toTheRight }),
    wide("a-mel", "progadmin", "/admin/programmes/mel", ["h1", tour("mel-counts")], [`${tour("mel-filters")} select >> nth=0`, tour("mel-counts")], { maxH: 760 }),
    wide("a-export", "progadmin", "/admin/programmes/mel", [tour("mel-export")], [text("Submitted answers (CSV)"), text("Participant progress (CSV)")], { maxH: 420 }),
    wide("a-reports", "progadmin", "/admin/programmes/reports", ["h1", (p) => p.locator(main).locator("table tbody tr").nth(3)], [tour("report-filters"), link("Download as CSV")], { maxH: 620 }),
    wide("a-tables", "progadmin", "/admin", ["h1", (p) => p.getByRole("link", { name: /^Subjects \(curriculum\)/ })], [], { maxH: 520 }),
    // ── Super Admin ──
    wide("s-apply", "superadmin", checked, ["[data-testid=onboarding-check]", (p) => p.locator(main).getByRole("button", { name: /^Apply/ }).first()], ["[data-testid=onboarding-fingerprint]", (p) => p.locator(main).getByRole("button", { name: /^Apply/ }).first()], { maxH: 760 }),
    wide("s-hold", "superadmin", checked, [(p) => p.locator(main).locator("details", { hasText: "How was the identity proved?" }).first()], [(p) => p.locator(main).getByLabel("How was the identity proved?").first(), (p) => p.locator(main).getByText("I have seen the proof for this person").first(), (p) => p.locator(main).getByRole("button", { name: "Release this row" }).first()], { maxH: 480, open: `${main} details` }),
    wide("s-renew", "superadmin", person("Asha"), ["[data-section=sign-in-code]"], ["[data-section=sign-in-code] button"], { maxH: 420 }),
    wide("s-member", "superadmin", onlyUser("Asha Example"), [(p) => user(p, "Asha Example").locator(panel)], [(p) => user(p, "Asha Example").locator(panel).locator("input[type=radio]").first(), (p) => user(p, "Asha Example").locator(panel).getByRole("button", { name: "Save membership" })], { maxH: 640 }),
    wide("s-create", "superadmin", "/admin/users", ["h1", tour("users-create")], [`${tour("users-create")} input[type=email]`, `${tour("users-create")} select >> nth=0`, (p) => p.getByRole("button", { name: "Generate" }), (p) => p.getByRole("button", { name: "Create account" })], { maxH: 620 }),
    wide("s-menu", "superadmin", "/dashboard", ["aside >> visible=true"], ["aside >> visible=true >> a[href='/admin/programmes']", "aside >> visible=true >> a[href='/admin/users']", "aside >> visible=true >> a[href='/admin']", "aside >> visible=true >> a[href='/menu']"], { width: 1100, overlay: true, pad: 0, maxH: 560 }),
    wide("s-role", "superadmin", onlyUser("Sonam Example"), [(p) => user(p, "Sonam Example")], [(p) => user(p, "Sonam Example").getByRole("button", { name: "Set role" }), (p) => user(p, "Sonam Example").getByRole("button", { name: "Deactivate" }), (p) => user(p, "Sonam Example").getByRole("button", { name: "Set password" })], { maxH: 420 }),
    wide("s-audit", "superadmin", "/admin/audit", ["h1", (p) => p.locator(main).locator("table tbody tr").nth(5)], [tour("audit-filters"), text("Export CSV")], { maxH: 620, hideColumns: ["IP", "METADATA", "ENTITY"] }),
    // ── RTT: teacher, mentor, observer, and the RTT pages of a Programme Admin ──
    wide("r-home", "rinchen", "/dashboard", [text("Your training queue"), text("Next lesson"), (p) => p.locator(main).getByRole("link", { name: /^Continue/ }).first()], [(p) => p.locator(main).getByRole("link", { name: /^Continue/ }).first(), text("1 open quiz")], { maxH: 620 }),
    wide("r-cards", "rinchen", "/rtt", [(p) => p.locator(main).getByText(/lessons marked done/).first(), (p) => p.locator(main).getByText(RC).last()], [(p) => p.locator(main).getByText(RC).last()], { pad: 60, maxH: 420 }),
    wide("r-lesson", "tsering", lesson(RC, "Talk before you read"), [(p) => p.locator(main).getByRole("button", { name: /^(Undo|Mark done)$/ }).first(), text("Course outline"), link(/^Next/)], [(p) => p.locator(main).getByRole("button", { name: /^(Undo|Mark done)$/ }).first(), text("Course outline"), link(/^Next/)], { pad: 30, maxH: 420 }),
    wide("r-side", "tsering", subject(RC), [text("Required readings"), text("Mark read")], [text("Required readings")], { pad: 30, maxH: 420 }),
    wide("r-sessions", "tsering", subject(RC), [text("Cohort sessions"), (p) => p.locator(main).locator("table").last()], [text("Cohort sessions")], { width: 1400, pad: 20, maxH: 420 }),
    wide("r-assign", "rinchen", "/programmes/assignments", ["h1", (p) => p.locator(main).getByRole("link", { name: /^Start/ }).or(p.locator(main).getByRole("button", { name: /^Start/ })).first()], [(p) => p.locator(main).getByRole("link", { name: /^Start/ }).or(p.locator(main).getByRole("button", { name: /^Start/ })).first()], { pad: 24, maxH: 460 }),
    wide("r-quiz", "rinchen", "/quizzes/reading-comprehension-check", ["h1", text("Question 1"), text("Talk for a few minutes"), (p) => p.locator(main).getByRole("button", { name: /Next/ }).first()], [text("Ask them to copy"), (p) => p.locator(main).getByRole("button", { name: /Next/ }).first()], { maxH: 640 }),
    wide("r-teachback", "tsering", teachBack(RC), ["h1", (p) => p.locator(main).getByRole("button", { name: "Upload video" }).first()], [text("Teach-back video for"), (p) => p.locator(main).getByRole("button", { name: "Upload video" }).first()], { maxH: 620 }),
    wide("r-record", "tsering", "/record", ["h1", (p) => p.locator(main).getByText(RC).first()], [text("Only you see this page")], { maxH: 520 }),
    wide("r-teaching", "tsering", "/teaching", ["h1", text("Student progress")], [], { maxH: 430 }),
    wide("r-observation", "tsering", cycle("OBS-2026-001"), ["h1", tour("cycle-steps"), text("Sign-off")], [text("Pre-observation form")], { maxH: 560 }),
    wide("r-both", "tsering", "/dashboard", ["aside >> visible=true"], ["aside >> visible=true >> a[href='/programmes/learn']", "aside >> visible=true >> a[href='/programmes']"], { width: 1100, overlay: true, pad: 0, maxH: 640 }),
    wide("r-mentees", "anjali", "/mentorship", ["h1", `${main} a[href^='/mentorship/'] >> nth=4`], [link(/Mentees needing attention/)], { maxH: 480 }),
    wide("r-meeting", "anjali", pairing, ["h1", text("Fill progress form"), (p) => p.locator(main).getByText(/\+ Log meeting/).first()], [(p) => p.locator(main).getByText(/\+ Log meeting/).first()], { maxH: 300 }),
    wide("r-form", "anjali", pairing, ["h1", text("Fill progress form")], [text("Fill progress form")], { maxH: 300 }),
    wide("r-agree", "anjali", pairing, [tour("pairing-commitments")], [tour("pairing-commitments")], { tight: true, pad: 24, maxH: 420 }),
    wide("r-videos", "anjali", "/rtt/teach-back?status=review_pending", ["h1", text("Reviewed")], [], { maxH: 260 }),
    wide("r-cycles", "observer", "/observation", ["h1", (p) => p.locator("tr", { hasText: "Norzin" })], [tour("observation-filters"), (p) => p.locator("tr", { hasText: "Norzin" })], { maxH: 760 }),
    wide("r-cycle", "observer", cycle("OBS-2026-007"), ["h1", tour("cycle-steps"), text("Sign-off")], [tour("cycle-steps"), text("Expand all")], { maxH: 700 }),
    wide("r-observer-form", "observer", cycle("OBS-2026-002"), [text("Observer rubric notes"), `${main} fieldset >> nth=0`], [`${main} textarea >> nth=0`, `${main} fieldset >> nth=0 >> label >> nth=0`], { maxH: 700 }),
    wide("r-rubric", "observer", cycle("OBS-2026-002"), [text("Rubric scores"), text("Revise the scores")], [text("Revise the scores")], { maxH: 460, pad: 26 }),
    wide("r-end", "observer", cycle("OBS-2026-002"), ["h1", tour("cycle-steps"), text("Sign-off")], [text("Sign-off")], { maxH: 700 }),
    wide("r-signoff", "anjali", async (page) => { await page.goto("/observation", { waitUntil: "networkidle" }); await unlock(page); await cycle("OBS-2026-004")(page); }, ["h1", (p) => p.locator(main).getByRole("button", { name: "Sign off cycle" }).first(), text("Lifecycle")], [(p) => p.locator(main).getByRole("button", { name: "Sign off cycle" }).first(), (p) => p.locator(main).getByRole("button", { name: "Send back" }).first()], { maxH: 460 }),
    wide("r-gate", "observer", "/gate/observation", ["input[type=password]", (p) => p.getByRole("button", { name: /Unlock/ })], ["input[type=password]", (p) => p.getByRole("button", { name: /Unlock/ })], { overlay: true, pad: 70 }),
    wide("r-curriculum", "progadmin", curriculum, [(p) => rc(p).locator("summary"), (p) => rc(p).locator("li[data-lesson]").last()], [], { pad: 20, maxH: 560 }),
    // ── Every role with a login by e-mail ──
    wide("top", "trainerleh", "/dashboard", ["header >> visible=true"], [(p) => p.locator("header >> visible=true").getByText("EN", { exact: true }).first(), "[data-help-open]", (p) => p.locator("header >> visible=true").getByText("Sign out").first()], { overlay: true, pad: 0, maxH: 70 }),
  ];
}
