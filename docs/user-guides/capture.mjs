// Takes the guides' screenshots from a running UAT app. READ ONLY: it opens pages and draws
// numbered marks on them; it never presses a button that saves, sends, marks or dismisses.
// Run: node docs/user-guides/capture.mjs [name-prefix ...]   (see README.md)
import { createRequire } from "node:module";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { roleShots } from "./content/role-shots.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(resolve(here, "../.."), "tests/e2e/package.json"));
const { chromium, devices } = require("@playwright/test");

const BASE = process.env.GUIDES_BASE_URL ?? "http://localhost:3202";
const OUT = join(process.env.GUIDES_OUT ?? "D:/GML/lx/ws/user-guides", "screens");
const STATE = process.env.GUIDES_STATE ?? "D:/GML/lx/uat/state";
mkdirSync(OUT, { recursive: true });

// Logins and section passwords: from the local env files, never printed.
const env = Object.fromEntries(
  [...readFileSync(join(STATE, ".env"), "utf8").matchAll(/^([A-Z0-9_]+)=['"]?(.*?)['"]?\s*$/gm)].map((m) => [m[1], m[2]]),
);
const json = (p) => JSON.parse(readFileSync(p.replace(/^\/([a-z])\//i, "$1:/"), "utf8"));
const demo = json(env.DEMO_ACCOUNTS_FILE);
// The LX cast, or on the ASCEND stack its extra people: each file is there only on its own stack.
const lx = env.LX_ACCOUNTS_FILE ? json(env.LX_ACCOUNTS_FILE) : { accounts: [] };
if (env.ASCEND_ACCOUNTS_FILE) lx.accounts.push(...json(env.ASCEND_ACCOUNTS_FILE));
// Opening a quiz or an activity writes a "started" record: only this throw-away account may do that.
const PROBE = process.env.GUIDES_PROBE ?? "D:/GML/lx/uat/remote/probe-account.json";
const account = (k) =>
  k === "probe" ? json(PROBE).accounts[0] : (demo.accounts.find((a) => a.key === k) ?? lx.accounts.find((a) => a.email.startsWith(`${k}@`)));

// The first-visit welcome card is hidden, never pressed (pressing anything on it saves a setting).
// A page tour has progress dots, so it still shows.
const HIDE_WELCOME = ".ftux-root:not(:has(.ftux-dots)){display:none!important}";

const PHONE = { ...devices["Pixel 7"], deviceScaleFactor: 2 };
const DESKTOP = { viewport: { width: 1100, height: 850 }, deviceScaleFactor: 1.25 };

const main = "#main-content";
const tour = (n) => `[data-tour='${n}']`;
const text = (t, sel = main) => (p) => p.locator(sel).getByText(t, { exact: false }).first();
const role = (r, name) => (p) => p.getByRole(r, { name }).first();
// The same, but inside the page itself (the sidebar repeats many names) or matching a whole word.
const last = (t) => (p) => p.locator(main).getByText(t, { exact: false }).last();
const inMain = (r, name) => (p) => p.locator(main).getByRole(r, { name }).first();
const exact = (t) => (p) => p.locator(main).getByText(t, { exact: true }).first();

/**
 * name, who, path or go(page), marks, crop (locators to frame), maxH (css px), phone, overlay (keep viewport), at (scroll
 * this near the top of the screen; lift: how many px below it), open (folded parts to open), after(page).
 */
// GUIDES_LEARNER: who shows "My learning" on another stack. On the stack of cycle 1: asha.
const learner = process.env.GUIDES_LEARNER ?? "stanzin2";

export const SHOTS = [
  // ── Getting in ──
  { name: "q-login", path: "/login", crop: ["form"], pad: 40, marks: ["input[name=email]", "input[type=password]", "button[type=submit]"] },
  { name: "q-welcome", who: "tashi", path: "/dashboard", welcome: true, overlay: true, crop: [".ftux-caption"], pad: 90, marks: [role("button", "Start my tour"), role("button", "Maybe later")] },
  { name: "q-help", who: "tsering", path: "/dashboard", act: openHelp, overlay: true, crop: ["[data-help-panel]"], maxH: 520, pad: 0, marks: [role("button", "Take a tour of this page"), role("button", "Restart my introduction"), role("button", "Report a problem or give feedback"), "[data-help-panel] summary"] },
  { name: "q-tour", who: "tsering", path: "/dashboard", act: startPageTour, overlay: true, crop: [".ftux-caption:has(.ftux-dots)", ".ftux-ring"], pad: 30, marks: [".ftux-caption button:has-text('Next')", ".ftux-caption button:has-text('Skip tour')"] },
  { name: "q-feedback", who: "tsering", path: "/dashboard", act: openFeedback, overlay: true, crop: ["[data-help-actions]"], pad: 0, maxH: 640, tall: true, marks: ["[data-help-actions] fieldset", "[data-help-actions] input.text", "[data-help-actions] textarea", "[data-help-actions] button[type=submit]"] },
  { name: "q-help-guides", who: "tsering", path: "/dashboard", act: openGuides, overlay: true, crop: ["[data-help-actions]"], pad: 0, maxH: 420, marks: ["[data-help-actions] summary", "[data-help-actions] details ul"] },
  { name: "q-home-phone", who: "tsering", phone: true, path: "/dashboard", overlay: true, marks: ["[data-help-anchor='topbar-help'] >> visible=true", "[data-help-anchor='nav-more'] >> visible=true"] },
  { name: "q-tour-phone", who: "tsering", phone: true, path: "/dashboard", act: startPageTourPhone, overlay: true, marks: [".ftux-caption button:has-text('Next')", ".ftux-caption button:has-text('Skip tour')"] },

  // The same views without numbered markers, for the enhancement summary.
  { name: "x-home", who: "tsering", path: "/dashboard", crop: [text("Open quizzes"), role("link", /^Continue/)], pad: 30, maxH: 520 },
  { name: "x-subject", who: "tsering", go: subject("Effective Classroom Management"), crop: [text("Modules (3)"), text("Your progress"), text("Including every child")], maxH: 560 },
  { name: "x-journey", who: "tashi", path: "/programmes", crop: [text("My programmes"), (p) => p.locator(main).getByText("Open", { exact: true }).nth(2)], pad: 30, maxH: 660 },

  // ── The ASCEND workbook (Quick Start and the three workbook guides). Invented demo content only; opening an activity writes nothing. ──
  { name: "w-learning", who: learner, path: "/programmes/learn", crop: [main], maxH: 620, marks: ["[data-module] h2 a", "[data-tour='learn-notes']"] },
  { name: "w-activity", who: learner, go: firstActivity, crop: [main], maxH: 620, marks: ["h1", "[data-part], [data-tour='learn-start']"] },
  { name: "w-notes", who: learner, path: "/programmes/notes", crop: [main], maxH: 520 },
  { name: "w-assessments", who: "stanzin2", path: "/programmes/assessments", crop: [main], maxH: 400, marks: ["[data-assessment] h2", "[data-assessment] a.btn"] },
  { name: "w-a-quiz", who: "progadmin", go: programmeQuiz, crop: [main], maxH: 620, marks: ["fieldset[data-q] textarea", "fieldset[data-q] input[type='checkbox']"] },
  { name: "w-a-release", who: "progadmin", go: workbookActivity, crop: ["#releases select[name='cohortId']", (p) => p.locator("#releases button[type='submit']").last()], pad: 60, maxH: 620, marks: ["#releases select[name='cohortId']", (p) => p.locator("#releases button[type='submit']").last()] },
  { name: "w-a-progress", who: "progadmin", go: workbookProgress, crop: [main], maxH: 1000, marks: ["select[name='cohort']", `${main} table th`] },
  { name: "w-e-editor", who: "progadmin", go: workbookActivity, crop: [tour("workbook-editor")], maxH: 900, marks: [`${tour("workbook-editor")} input[type="checkbox"]`, `${tour("workbook-editor")} select`] },
  { name: "w-e-publish", who: "progadmin", go: workbookActivity, crop: [tour("workbook-publish")], maxH: 620, marks: [`${tour("workbook-publish")} h2`] },

  // ── ASCEND Cycle 1 (spec 175): the stack of cycle 1 has these people ──
  { name: "c-p-start", path: "/login/start", crop: ["form"], pad: 40, marks: ["input[name=username]", "input[name=code]", "button[type=submit]"] },
  { name: "c-p-photo", who: "asha", phone: true, go: chosenPhoto, crop: ["section[data-photo]"], maxH: 760, marks: ["section[data-photo] canvas", "section[data-photo] .btn-primary"] },
  { name: "c-a-paper", who: "progadmin", go: paperOf, crop: ["#paper"], maxH: 1000, marks: ["#paper fieldset", "#paper input[name=seen]", "#paper button[type=submit]"] },
  { name: "c-a-quiz", who: "progadmin", go: quizSample, crop: [main], maxH: 1150, marks: ["input[name=file]", "[data-file-result] [data-line] td:last-child"] },
  { name: "c-a-check", who: "superadmin", go: checkedList, crop: ["[data-testid=onboarding-check]"], maxH: 620, marks: ["[data-testid=onboarding-check] tbody td:nth-child(4)", "[data-testid=onboarding-fingerprint]"] },
  { name: "c-a-code", who: "progadmin", go: cohortPerson("Cycle 1, Leh", "Invented First Day"), crop: ["[data-section=sign-in-code]"], pad: 20, maxH: 420, marks: ["[data-section=sign-in-code] button"] },
  { name: "c-t-list", who: "trainerkargil", path: "/programmes/review", crop: [main], maxH: 620, marks: ["select[name='task']", `${tour("review-person")} a[href^='/programmes/review/']`] },
  { name: "c-t-review", who: "trainerkargil", go: reviewed("Submitted"), crop: [main], maxH: 1000, marks: [`${main} h2`, `${tour("review-action")} summary`] },

  // ── Teacher ──
  { name: "t-home", who: "tsering", path: "/dashboard", crop: [text("Open quizzes"), role("link", /^Continue/)], pad: 30, maxH: 520, marks: [role("link", /^Continue/), text("What's next")] },
  { name: "t-home-more", who: "tsering", path: "/dashboard", crop: [text("Coming up in the next 14 days"), text("Recent feedback"), text("My record")], pad: 30, maxH: 330, marks: [text("Coming up in the next 14 days"), text("Recent feedback"), role("link", /^My record/)] },
  { name: "t-nav", who: "tsering", path: "/dashboard", overlay: true, crop: ["aside >> visible=true", "[data-help-open]"], maxH: 420, pad: 0, clipW: 260, marks: ["[data-help-anchor='nav-rtt'] >> visible=true", "[data-help-anchor='nav-more'] >> visible=true"] },
  { name: "t-rtt", who: "tsering", path: "/rtt", crop: [text("RTT phases & subjects"), text("no subjects yet")], pad: 24, maxH: 520, marks: [exact("Your phase")] },
  { name: "t-rtt-cards", who: "tsering", path: "/rtt", crop: [last("Effective Classroom Management (Sample content)"), last("Reading comprehension")], pad: 80, maxH: 520, marks: [last("Reading comprehension")] },
  { name: "t-subject", who: "tsering", go: subject("Effective Classroom Management"), crop: [text("Modules (3)"), text("Your progress"), text("Including every child")], maxH: 560, marks: [text("2 of 2 lessons marked done by you"), text("Mark done"), text("Your progress")] },
  { name: "t-lesson", who: "tsering", go: lesson("Effective Classroom Management", "Rules children help to make"), crop: ["h1", text("Children keep rules")], pad: 30, maxH: 420, marks: [text("Lesson 1 of")] },
  { name: "t-lesson-foot", who: "tsering", go: lesson("Effective Classroom Management", "Rules children help to make"), crop: [inMain("button", "Undo"), inMain("link", /^Next/), text("Course outline")], pad: 50, maxH: 300, marks: [inMain("button", "Undo"), text("Course outline"), inMain("link", /^Next/)] },
  { name: "t-video", who: "tsering", go: lesson("Reading comprehension", "Giving children time to answer"), chrome: true, crop: ["h1", "video >> visible=true"], pad: 24, maxH: 640, marks: ["video >> visible=true"] },
  { name: "t-reading", who: "tsering", go: reading("Reading comprehension", "A short guide to reading aloud (PDF)"), chrome: true, wait: 3000, crop: [`${main}`], maxH: 560, marks: [text("A short guide to reading aloud (PDF)"), "iframe"] },
  { name: "t-subject-side", who: "tsering", go: subject("Effective Classroom Management"), crop: [text("Required readings"), text("Upload a teach-back video")], pad: 40, maxH: 680, tight: true, marks: [text("Required readings"), (p) => p.locator(main).locator("a[href^='/quizzes/']").first(), role("link", /Upload a teach-back video/)] },
  { name: "t-sessions", who: "tsering", width: 1400, go: subject("Effective Classroom Management"), crop: [text("Cohort sessions"), (p) => p.locator(main).locator("table").last()], pad: 30, maxH: 420, tight: true, marks: [text("Cohort sessions")] },
  { name: "t-quiz", who: "probe", path: "/quizzes/reading-comprehension-check", crop: [text("Reading comprehension: check your understanding"), role("button", /Next/)], maxH: 620, marks: [text("Question 1"), role("button", /Next/)] },
  { name: "t-quiz-history", who: "tsering", path: "/quizzes/reading-comprehension-check/history", crop: [`${main}`], maxH: 420 },
  { name: "t-scorm", who: "probe", go: scorm, crop: [`${main}`], wait: 4000, maxH: 560, marks: ["iframe"] },
  { name: "t-assign", who: "tsering", path: "/programmes/assignments", crop: [`${main}`], maxH: 460, marks: [text("Plan one why-question lesson"), exact("Start")] },
  { name: "t-teachback", who: "tsering", go: teachBack("Effective Classroom Management"), crop: [`${main}`], maxH: 620, marks: [text("Teach-back video for"), text("Upload video")] },
  { name: "t-record", who: "tsering", path: "/record", crop: [`${main}`], maxH: 520, marks: [text("Only you see this page"), text("lessons marked done by you, across")] },
  { name: "t-record-obs", who: "tsering", go: recordWithObservation, crop: [text("OBS-LX-002"), text("Sign-off")], pad: 30, maxH: 430, marks: [text("Expand all"), text("Observation and rubric")] },
  { name: "t-settings", who: "tsering", path: "/settings", crop: [text("Used for UI labels"), text("Replay tour")], pad: 44, maxH: 560, marks: [exact("English"), text("Change password"), text("Replay tour")] },
  { name: "t-teaching", who: "tsering", path: "/teaching", crop: [`${main}`], maxH: 430 },
  { name: "t-inbox", who: "tsering", path: "/inbox", crop: [`${main}`], maxH: 380 },
  { name: "t-lang", who: "tsering", path: "/dashboard", act: openLanguage, overlay: true, crop: ["header >> visible=true", (p) => p.getByText("བོད་ཡིག").first()], maxH: 300, pad: 0 },
  { name: "t-home-phone", who: "tsering", phone: true, path: "/dashboard" },
  { name: "t-lesson-phone", who: "tsering", phone: true, go: lesson("Effective Classroom Management", "Rules children help to make") },
  { name: "t-menu-phone", who: "tsering", phone: true, path: "/menu" },

  // ── ASCEND participant ──
  { name: "a-home", who: "tashi", path: "/dashboard", crop: [text(/Good |Late night/), text("Coming up in the next 14 days")], maxH: 420, marks: [text("Send your consent form")] },
  { name: "a-journey", who: "tashi", path: "/programmes", crop: [text("My programmes"), (p) => p.locator(main).getByText("Open", { exact: true }).nth(2)], pad: 30, maxH: 660, marks: [text("Your ASCEND journey"), text("My profile"), text("My tasks"), text("My ASCEND tasks")] },
  { name: "a-attendance", who: "tashi", path: "/programmes", crop: [text("Sessions held"), text("ASCEND Phase 3")], pad: 40, maxH: 420, marks: [text("Sessions held"), exact("Phases")] },
  { name: "a-sessions", who: "tashi", path: "/programmes", crop: [text("Fill in the consent form online"), text("Upcoming sessions")], pad: 60, maxH: 600, marks: [text("Fill in the consent form online"), text("Choose a file"), text("Upcoming sessions")] },
  { name: "a-consent", who: "tashi", path: "/programmes/consent", crop: [`${main}`], maxH: 620, marks: [text("This is a typed acknowledgement"), text("Part A. Participant details")] },
  { name: "a-consent-end", who: "tashi", path: "/programmes/consent", crop: [text("Part D. Declaration"), role("button", /Submit consent/)], pad: 20, maxH: 560, marks: [text("I agree and give my consent."), text("Your full name (typed)"), role("button", /Submit consent/)] },
  { name: "a-blocked", who: "tashi", path: "/programmes/survey/baseline", crop: [`${main}`], maxH: 300, marks: [role("link", /Go to the consent form/)] },
  { name: "a-survey", who: "uat2", path: "/programmes/survey/endline", crop: [`${main}`], maxH: 640, marks: [text("Section 1 of 6"), text("Not at all confident")] },
  { name: "a-survey-end", who: "uat2", path: "/programmes/survey/endline", crop: [text("5. Conducting effective meetings"), role("button", /Save draft/), role("button", /^Next/)], pad: 20, maxH: 560, marks: [role("button", /Save draft/), role("button", /^Next/)] },
  { name: "a-submitted", who: "uat1", path: "/programmes/survey/baseline", crop: [`${main}`], maxH: 360, marks: [text("Submitted")] },
  { name: "a-journey-done", who: "uat1", path: "/programmes", crop: [text("Your ASCEND journey"), text("My ASCEND tasks"), text("Sessions held")], maxH: 640, marks: [text("Your ASCEND journey")] },
  { name: "a-tasks", who: "tashi", path: "/programmes/assignments", crop: [`${main}`], maxH: 420, marks: [text("School improvement plan"), exact("Start")] },
  { name: "a-record", who: "tashi", path: "/record", crop: [`${main}`], maxH: 440 },
  { name: "a-403", who: "tashi", path: "/rtt", overlay: true, crop: [(p) => p.getByText("403").first(), (p) => p.getByText("Go home").first()], pad: 110, maxH: 420 },
  { name: "a-journey-phone", who: "tashi", phone: true, path: "/programmes" },
  { name: "a-home-phone", who: "tashi", phone: true, path: "/dashboard" },

  // ── Both programmes ──
  { name: "d-home", who: "padma", path: "/dashboard", crop: [text("What's next"), text("Start your task: Plan one why-question lesson")], pad: 30, maxH: 640, tight: true, marks: [text("Send your consent form"), text("Start your task: Plan one why-question lesson")] },
  { name: "d-menu", who: "padma", path: "/menu", crop: [`${main}`], maxH: 520, marks: [inMain("link", "My programmes"), inMain("link", "My phase")] },
  { name: "d-record", who: "padma", path: "/record", crop: [text("Learning"), text("Open My programmes")], maxH: 640, marks: [text("lessons marked done by you, across"), text("Programmes")] },
  { name: "d-403", who: "padma", path: "/admin", overlay: true, crop: [(p) => p.getByText("403").first(), (p) => p.getByText("Go home").first()], pad: 110, maxH: 420 },

  // ── Mentor ──
  { name: "m-home", who: "anjali", path: "/dashboard", crop: [text(/Good |Late night/), text("need a word")], pad: 30, maxH: 560, marks: [text("Active mentees"), text("Things waiting on you")] },
  { name: "m-list", who: "anjali", path: "/mentorship", crop: [`${main}`], maxH: 520, marks: [role("link", /Mentees needing attention/), tour("pairings-filter")] },
  { name: "m-attention", who: "anjali", path: "/mentorship/attention", crop: [`${main}`], maxH: 560 },
  { name: "m-pairing", who: "anjali", go: pairing("Tsering Dolma"), crop: [`${main}`], maxH: 680, marks: [role("link", /Fill .*form/), text("Meetings")] },
  { name: "m-pairing-more", who: "anjali", go: pairing("Tsering Dolma"), crop: [text("progress feedback"), tour("pairing-commitments")], tight: true, pad: 30, maxH: 560, marks: [text("progress feedback"), tour("pairing-commitments")] },
  { name: "m-teachback", who: "anjali", path: "/rtt/teach-back?status=review_pending", crop: [`${main}`], maxH: 240 },

  // ── Observer ──
  { name: "o-home", who: "observer", path: "/dashboard", crop: [text(/Good |Late night/), text("Fill observer form")], pad: 30, maxH: 520, marks: [text("Things waiting on you")] },
  { name: "o-list", who: "observer", path: "/observation", width: 1300, crop: [`${main}`], maxH: 560, marks: [tour("observation-filters"), text("OBS-LX-003")] },
  { name: "o-cycle", who: "observer", go: cycle("OBS-LX-003"), crop: [`${main}`], maxH: 700, marks: [tour("cycle-steps"), text("Expand all"), text("Pre-observation form")] },
  { name: "o-rubric", who: "observer", go: cycle("OBS-2026-004"), crop: [text("Rubric scores"), text("Classroom climate")], maxH: 460, marks: [text("Score the rubric")] },
  { name: "o-gate", who: "observer", path: "/gate/observation", overlay: true, crop: ["input[type=password]", role("button", /Unlock/)], pad: 90, marks: ["input[type=password]", role("button", /Unlock/)] },

  // ── Programme administrator ──
  { name: "p-home", who: "progadmin", path: "/dashboard", crop: [text(/Good |Late night/), text("Student progress")], pad: 30, maxH: 640, marks: [text("Quick actions")] },
  { name: "p-admin", who: "progadmin", path: "/admin", crop: [`${main}`], maxH: 480, marks: [tour("admin-curriculum")] },
  { name: "p-curriculum", who: "progadmin", go: curriculum, crop: [(p) => ecm(p).locator("summary"), (p) => ecm(p).locator("li[data-lesson]").nth(2)], pad: 20, maxH: 560, marks: [(p) => ecm(p).getByRole("link", { name: "Preview" }).first(), (p) => ecm(p).getByRole("link", { name: "Add or edit lessons" })] },
  { name: "p-preview", who: "progadmin", go: preview, crop: ["[data-preview]"], pad: 150, maxH: 380, marks: ["[data-preview]"] },
  { name: "p-add-lesson", who: "progadmin", path: "/admin/data/rtt-lessons", crop: [tour("data-add")], maxH: 620, marks: [tour("data-add")] },
  { name: "p-add-reading", who: "progadmin", path: "/admin/data/rtt-readings", crop: [tour("data-add")], maxH: 520, marks: ["input[type=file] >> visible=true", text("Add row")] },
  { name: "p-upload", who: "progadmin", path: "/uploads?context=generic", crop: ["h1", inMain("button", "Upload video")], pad: 40, maxH: 640, marks: [inMain("button", "Upload video")] },
  { name: "p-quizzes", who: "progadmin", path: "/admin/quizzes", crop: [`${main}`], maxH: 360, marks: [text("+ New quiz"), inMain("link", /^Edit/)] },
  { name: "p-quiz-edit", who: "progadmin", go: quizEditor, crop: [`${main}`], maxH: 620, marks: [tour("quiz-editor")] },
  { name: "p-completion", who: "progadmin", path: "/admin/curriculum/completion", crop: [`${main}`], maxH: 480, marks: [tour("completion-download")] },
  { name: "p-programmes", who: "progadmin", path: "/admin/programmes", crop: [`${main}`], maxH: 460, marks: [tour("programmes-links"), tour("programmes-list")] },
  { name: "p-cohort", who: "progadmin", go: cohort, crop: [`${main}`], maxH: 640, marks: [tour("cohort-download"), tour("cohort-decide")] },
  { name: "p-approvals", who: "progadmin", path: "/approvals", crop: [`${main}`], maxH: 360, marks: [tour("approvals-status"), tour("approvals-types")] },
  { name: "p-consent", who: "progadmin", path: "/admin/programmes/consent", crop: [`${main}`], maxH: 420, marks: [tour("consent-actions")] },
  { name: "p-mel", who: "progadmin", path: "/admin/programmes/mel", crop: ["h1", tour("mel-counts")], pad: 30, maxH: 620, marks: [tour("mel-filters"), tour("mel-counts")] },
  { name: "p-mel-export", who: "progadmin", path: "/admin/programmes/mel", crop: [tour("mel-export")], maxH: 420, marks: [text("Submitted answers (CSV)"), text("Participant progress (CSV)")] },

  // ── Super administrator ──
  { name: "s-users", who: "superadmin", path: "/admin/users", crop: [`${main}`], maxH: 620, marks: [tour("users-create")] },
  { name: "s-member", who: "superadmin", path: "/admin/users", go: userRow("Padma Lhamo"), crop: [(p) => userBlock(p, "Padma Lhamo")], maxH: 640, marks: [(p) => userBlock(p, "Padma Lhamo").locator("[data-testid='membership-panel']")] },
  { name: "s-delete", who: "superadmin", path: "/admin/data/rtt-lessons", crop: [tour("data-rows")], maxH: 420, marks: [tour("data-delete")] },
  { name: "s-audit", who: "superadmin", path: "/admin/audit", hideColumns: ["IP", "METADATA", "ENTITY"], crop: [`${main}`], maxH: 600, marks: [tour("audit-filters"), text("Export CSV")] },
];

SHOTS.push(...roleShots({ main, tour, text, inMain, helpers: { hrefOf, subject, lesson, teachBack, cycle, unlock } }));

async function openHelp(page) {
  await page.locator("[data-help-open]").first().click();
  await page.locator("[data-help-actions]").getByRole("button", { name: "Report a problem or give feedback" }).waitFor();
}
async function startPageTour(page) {
  await openHelp(page);
  await page.getByRole("button", { name: "Take a tour of this page" }).click();
  await page.locator(".ftux-caption:has(.ftux-dots)").waitFor();
  await page.waitForTimeout(800);
}
async function startPageTourPhone(page) {
  await page.locator("[data-help-anchor='topbar-help']").filter({ visible: true }).first().click();
  await page.getByRole("button", { name: "Take a tour of this page" }).click();
  await page.locator(".ftux-caption:has(.ftux-dots)").waitFor();
  await page.waitForTimeout(800);
}
async function openFeedback(page) {
  await openHelp(page);
  await page.getByRole("button", { name: "Report a problem or give feedback" }).click();
  await page.locator("[data-help-actions] textarea").waitFor();
}
async function openGuides(page) {
  await openHelp(page);
  await page.locator("[data-help-actions] summary").click();
  await page.locator("[data-help-actions] details ul a").first().waitFor();
}
async function openLanguage(page) {
  await page.locator("header >> visible=true").getByText("EN", { exact: true }).first().click();
  await page.waitForTimeout(400);
}

async function hrefOf(page, from, name) {
  await page.goto(from, { waitUntil: "networkidle" });
  const link = page.locator(`${main} a`).filter({ hasText: name }).filter({ visible: true }).first();
  const href = await link.getAttribute("href", { timeout: 10_000 });
  if (!href) throw new Error(`no link '${name}' on ${from}`);
  return href;
}
async function firstActivity(page) {
  await page.goto("/programmes/learn", { waitUntil: "networkidle" });
  await page.goto(await page.locator("[data-module] li a").first().getAttribute("href"), { waitUntil: "networkidle" });
}
/** The first activity a cohort already has: its page shows the editor, the versions and the releases. */
async function workbookActivity(page) {
  await page.goto("/admin/programmes/workbook", { waitUntil: "networkidle" });
  const row = page.locator("[data-tour='workbook-module'] li").filter({ hasText: /: version \d/ }).first();
  await page.goto(await row.locator("a").first().getAttribute("href"), { waitUntil: "networkidle" });
}
/** The last invented quiz of the browser journey: the form with its questions. */
async function programmeQuiz(page) {
  await page.goto("/admin/quizzes", { waitUntil: "networkidle" });
  const row = page.locator("tbody tr").filter({ hasText: /invented check/i }).last();
  await page.goto(await row.locator("a").first().getAttribute("href"), { waitUntil: "networkidle" });
}
/** The figures of the first cohort that has somebody in it: the filter only reads. */
async function workbookProgress(page) {
  await page.goto("/admin/programmes/workbook/progress", { waitUntil: "networkidle" });
  // The cohorts of cycle 1 first: the older demo cohorts have no task released.
  const cycle1 = (all) => all.sort((a, b) => b.text.startsWith("Cycle 1") - a.text.startsWith("Cycle 1")).map((o) => o.value).filter(Boolean);
  for (const id of cycle1(await page.locator("select[name='cohort'] option").evaluateAll((all) => all.map((o) => ({ value: o.value, text: o.text }))))) {
    await page.goto(`/admin/programmes/workbook/progress?cohort=${id}`, { waitUntil: "networkidle" });
    if (await page.locator("a[href*='#paper']").count()) return;
  }
}
function subject(name) {
  return async (page) => page.goto(await hrefOf(page, "/rtt", name), { waitUntil: "networkidle" });
}
function lesson(subjectName, title) {
  return async (page) => {
    const s = await hrefOf(page, "/rtt", subjectName);
    await page.goto(s, { waitUntil: "networkidle" });
    // A lesson's title opens its own page; its module may be folded away.
    const hrefs = await page.$$eval(`a[href^="${s}/lesson/"]`, (a) => a.map((x) => x.getAttribute("href")));
    for (const h of hrefs) {
      await page.goto(h, { waitUntil: "networkidle" });
      if ((await page.locator("h1").first().innerText()).includes(title)) return;
    }
    // Not linked from the subject page: walk forward with Next.
    for (let i = 0; i < 12; i++) {
      const next = page.locator(`${main} a`).filter({ hasText: /^Next/ }).first();
      if (!(await next.count())) break;
      await page.goto(await next.getAttribute("href"), { waitUntil: "networkidle" });
      if ((await page.locator("h1").first().innerText()).includes(title)) return;
    }
    throw new Error(`lesson '${title}' not found`);
  };
}
function reading(subjectName, title) {
  return async (page) => {
    const s = await hrefOf(page, "/rtt", subjectName);
    await page.goto(s, { waitUntil: "networkidle" });
    const hrefs = await page.$$eval(`a[href^="${s}/reading/"]`, (a) => a.map((x) => x.getAttribute("href")));
    for (const h of hrefs) {
      await page.goto(h, { waitUntil: "networkidle" });
      if ((await page.locator("h1").first().innerText()).includes(title)) return;
    }
    throw new Error(`reading '${title}' not found`);
  };
}
function teachBack(name) {
  return async (page) => {
    const s = await hrefOf(page, "/rtt", name);
    await page.goto(s, { waitUntil: "networkidle" });
    await page.goto(await page.locator('a[href*="teach_back"]').first().getAttribute("href"), { waitUntil: "networkidle" });
  };
}
async function scorm(page) {
  const s = await hrefOf(page, "/rtt", "Effective Classroom Management");
  await page.goto(s, { waitUntil: "networkidle" });
  await page.goto(await page.locator('a[href^="/scorm/"]').first().getAttribute("href"), { waitUntil: "networkidle" });
}
function pairing(name) {
  return async (page) => page.goto(await hrefOf(page, "/mentorship", name), { waitUntil: "networkidle" });
}
function cycle(code) {
  return async (page) => {
    await page.goto("/observation", { waitUntil: "networkidle" });
    const row = page.locator("tr").filter({ hasText: code }).first();
    await page.goto(await row.locator("a[href^='/observation/']").first().getAttribute("href"), { waitUntil: "networkidle" });
  };
}
const ecm = (p) => p.locator("details[data-subject]").filter({ hasText: "Effective Classroom Management" }).first();
/** The curriculum page with one subject folded open (a display change only). */
async function curriculum(page) {
  await page.goto("/admin/curriculum", { waitUntil: "networkidle" });
  await ecm(page).evaluate((d) => (d.open = true));
}
async function preview(page) {
  await curriculum(page);
  await page.goto(await ecm(page).getByRole("link", { name: "Preview" }).first().getAttribute("href"), { waitUntil: "networkidle" });
}
async function recordWithObservation(page) {
  await page.goto("/observation", { waitUntil: "networkidle" });
  await unlock(page);
  await page.goto("/record", { waitUntil: "networkidle" });
}
async function quizEditor(page) {
  await page.goto("/admin/quizzes", { waitUntil: "networkidle" });
  await page.goto(await page.locator("a[href^='/admin/quizzes/']").first().getAttribute("href"), { waitUntil: "networkidle" });
}
async function cohort(page) {
  await page.goto(await hrefOf(page, "/admin/programmes", "ASCEND 0.1"), { waitUntil: "networkidle" });
}
/** A drawing in the frame. Nothing is saved. */
async function chosenPhoto(page) {
  await page.goto("/programmes/profile", { waitUntil: "networkidle" });
  const drawing = await page.evaluate(() => {
    const c = Object.assign(document.createElement("canvas"), { width: 900, height: 900 });
    const g = c.getContext("2d");
    const disc = (colour, x, y, r) => { g.fillStyle = colour; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); };
    g.fillStyle = "#cfe3ea"; g.fillRect(0, 0, 900, 900);
    disc("#8a5a3c", 450, 900, 300); disc("#d9a679", 450, 400, 170); disc("#3b2a22", 450, 290, 150); disc("#d9a679", 450, 430, 140);
    return c.toDataURL("image/png").split(",")[1];
  });
  await page.locator("[data-photo-input=choose]").setInputFiles({ name: "drawing.png", mimeType: "image/png", buffer: Buffer.from(drawing, "base64") });
  await page.locator("section[data-photo] canvas").waitFor();
  await page.setViewportSize({ width: 412, height: 1180 }); // the frame and the button in one picture
}
/** The paper work of the first person in Leh who still has something open. */
async function paperOf(page) {
  await workbookProgress(page);
  await page.goto(`/admin/programmes/workbook/progress?cohort=${await page.locator("select[name='cohort'] option", { hasText: "Cycle 1, Leh" }).first().getAttribute("value")}`, { waitUntil: "networkidle" });
  const people = await page.locator("a[href*='#paper']").evaluateAll((links) => links.map((a) => a.getAttribute("href")));
  for (const href of people) {
    await page.goto(href, { waitUntil: "networkidle" });
    if (await page.locator("#paper input[name=seen]").count()) return;
  }
}
/** The check of the invented sample. The LMS stores only that a file was checked. */
async function quizSample(page) {
  await page.goto("/admin/programmes/mel/quizzes", { waitUntil: "networkidle" });
  if (!(await page.locator("button[value=sample]").count())) await page.locator("form[method=get] button[type=submit]").first().click();
  await page.locator("button[value=sample]").click();
  await page.locator("[data-file-result]").waitFor();
}
/** A list of invented people, checked and not applied (GUIDES_LIST: the file). */
async function checkedList(page) {
  await page.goto("/admin/programmes/onboarding", { waitUntil: "networkidle" });
  await page.locator("select[name=cohortId]").selectOption({ index: 1 });
  await page.locator("input[name=file]").setInputFiles(process.env.GUIDES_LIST);
  await page.locator("[data-tour=onboarding-upload] button[type=submit]").click();
  await page.locator("[data-testid=onboarding-check]").waitFor();
}
function cohortPerson(cohortName, name) {
  return async (page) => {
    await page.goto(await hrefOf(page, "/admin/programmes", cohortName), { waitUntil: "networkidle" });
    await page.goto(await page.locator("a[href^='/admin/programmes/participants/']").filter({ hasText: name }).first().getAttribute("href"), { waitUntil: "networkidle" });
  };
}
/** The first task of the review list with one of these words. */
function reviewed(...words) {
  return async (page) => {
    await page.goto("/programmes/review", { waitUntil: "networkidle" });
    const links = page.locator("[data-tour='review-person'] li, [data-tour='review-person'] tr").filter({ hasText: new RegExp(words.join("|")) }).locator("a[href^='/programmes/review/']");
    await page.goto(await links.first().getAttribute("href"), { waitUntil: "networkidle" });
  };
}
const userBlock = (page, name) => page.locator("[data-testid='admin-user-row']").filter({ hasText: name }).first();
function userRow(name) {
  return async (page) => {
    await page.goto("/admin/users", { waitUntil: "networkidle" });
    // Open the folded membership panel only; nothing is saved.
    await userBlock(page, name).evaluate((el) => el.querySelectorAll("details").forEach((d) => (d.open = true)));
  };
}

/** Left and right edge of the words and controls inside an element (not of its empty boxes). */
function inkBounds(root) {
  let left = Infinity;
  let right = -Infinity;
  for (const el of root.querySelectorAll("*")) {
    const solid = /^(IMG|VIDEO|IFRAME|INPUT|SELECT|TEXTAREA|BUTTON|TABLE)$/.test(el.tagName);
    if (!solid && ![...el.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim())) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) continue;
    left = Math.min(left, r.left + window.scrollX);
    right = Math.max(right, r.right + window.scrollX);
  }
  return right > left ? { left, right } : null;
}

/** Hides e-mail addresses and phone numbers wherever a page prints them. */
function scrub() {
  const clean = (s) => s.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "name@example.org").replace(/\+91\d{10}/g, "+91 00000 00000").replace(/127\.0\.0\.[\dx]+/g, "");
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) if (clean(n.nodeValue) !== n.nodeValue) n.nodeValue = clean(n.nodeValue);
  document.querySelectorAll("input, textarea").forEach((i) => {
    if (i.type !== "file" && clean(i.value) !== i.value) i.value = clean(i.value);
  });
}

/** On a throwaway copy somebody may have no known password there: GUIDES_PASSWORD_AS names whose password was given to them. */
const passwordOf = (a) => (typeof a.password === "string" ? a.password : account(process.env.GUIDES_PASSWORD_AS).password);

const sessions = new Map();
const browsers = new Map();
async function browserFor(chrome) {
  const key = chrome ? "chrome" : "chromium";
  if (!browsers.has(key)) {
    // Installed Chrome can show a PDF and an H.264 video; the bundled Chromium cannot.
    browsers.set(key, chrome ? await chromium.launch({ channel: "chrome" }).catch(() => chromium.launch({ channel: "msedge" })) : await chromium.launch({ channel: process.env.GUIDES_CHANNEL }));
  }
  return browsers.get(key);
}

async function pageFor({ who, phone, chrome }) {
  const key = `${who ?? "public"}|${Boolean(phone)}|${Boolean(chrome)}`;
  if (sessions.has(key)) return sessions.get(key);
  const ctx = await (await browserFor(chrome)).newContext({ baseURL: BASE, locale: "en-IN", reducedMotion: "reduce", ...(phone ? PHONE : DESKTOP) });
  const page = await ctx.newPage();
  if (who) {
    const a = account(who);
    await page.goto("/login");
    await page.locator('input[name="email"]').fill(a.email);
    await page.locator('input[type="password"]').fill(passwordOf(a));
    await page.locator('button[type="submit"]').click();
    await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 60_000 });
  }
  sessions.set(key, page);
  return page;
}

async function unlock(page, path) {
  const url = new URL(page.url());
  if (!url.pathname.startsWith("/gate/") || path?.startsWith("/gate/")) return;
  const pw = env[`GATE_PASSWORD_${url.pathname.split("/")[2].toUpperCase()}`];
  await page.locator('input[type="password"]').fill(pw);
  await page.getByRole("button", { name: /unlock/i }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/gate/"));
  await page.waitForLoadState("networkidle");
}

const locate = (page, m) => (typeof m === "string" ? page.locator(m).first() : m(page));

async function box(page, m) {
  const loc = locate(page, m);
  try {
    await loc.waitFor({ state: "visible", timeout: 4000 });
  } catch {
    return null;
  }
  // The nearest card around a heading reads better than the words alone.
  return loc.boundingBox();
}

async function shoot(shot) {
  const page = await pageFor(shot);
  if (shot.go) await shot.go(page);
  else await page.goto(shot.path, { waitUntil: "networkidle" });
  await unlock(page, shot.path);
  if (!shot.welcome) await page.addStyleTag({ content: HIDE_WELCOME });
  await page.addStyleTag({ content: "*{caret-color:transparent!important;scroll-behavior:auto!important}nextjs-portal{display:none!important}" });
  if (shot.tall || shot.width) await page.setViewportSize({ width: shot.width ?? 1100, height: shot.tall ? 1300 : 850 });
  if (shot.open) await page.locator(shot.open).evaluateAll((all) => all.forEach((d) => (d.open = true)));
  if (shot.act) await shot.act(page);
  if (shot.at) {
    const top = (await locate(page, shot.at).boundingBox()).y;
    await page.evaluate((y) => window.scrollBy(0, y), top - (shot.lift ?? 80));
    await page.evaluate(scrub);
  }
  await page.waitForTimeout(shot.wait ?? 500);
  if (shot.hideColumns) {
    await page.evaluate((names) => {
      document.querySelectorAll("table").forEach((t) => {
        const heads = [...t.querySelectorAll("th")].map((h) => h.textContent.trim().toUpperCase());
        for (const n of names) {
          const i = heads.indexOf(n);
          if (i >= 0) t.querySelectorAll("tr").forEach((r) => r.children[i] && (r.children[i].style.display = "none"));
        }
      });
    }, shot.hideColumns);
  }
  await page.evaluate(scrub);
  // A page tour has scrolled to what it points at: it stays there.
  if (!shot.overlay) await page.evaluate(() => window.scrollTo(0, 0));

  const view = page.viewportSize();
  const sx = shot.overlay ? 0 : await page.evaluate(() => window.scrollX);
  const sy = shot.overlay ? 0 : await page.evaluate(() => window.scrollY);
  const missing = [];
  const marks = [];
  for (const [i, m] of (shot.marks ?? []).entries()) {
    const b = await box(page, m);
    if (b) marks.push({ n: i + (shot.from ?? 1), x: b.x + sx, y: b.y + sy, w: b.width, h: b.height });
    else missing.push(i + 1);
  }
  const frames = [];
  for (const c of shot.crop ?? []) {
    const b = await box(page, c);
    if (b) frames.push({ x: b.x + sx, y: b.y + sy, w: b.width, h: b.height });
    else missing.push(`crop ${String(c)}`);
  }
  const doc = await page.evaluate(() => ({ w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight }));
  const limit = shot.overlay ? { w: view.width, h: view.height } : { w: view.width, h: Math.max(doc.h, view.height) };
  const pad = shot.pad ?? 12;
  let clip = { x: 0, y: 0, width: view.width, height: shot.maxH ?? view.height };
  if (frames.length) {
    const x = Math.max(0, Math.min(...frames.map((f) => f.x)) - pad);
    const y = Math.max(0, Math.min(...frames.map((f) => f.y)) - pad);
    const r = Math.min(limit.w, Math.max(...frames.map((f) => f.x + f.w)) + pad);
    const b = Math.min(limit.h, Math.max(...frames.map((f) => f.y + f.h)) + pad);
    clip = { x, y, width: shot.clipW ?? r - x, height: Math.min(b - y, shot.maxH ?? b - y) };
  }
  // A heading's card is wider than its words: a crop built from words keeps the content column.
  if (!shot.overlay && !shot.phone && !shot.tight && frames.length && (await page.locator(main).count())) {
    const ink = await page.locator(main).first().evaluate(inkBounds);
    // Never wider than the page column: tiled watermarks reach under the sidebar.
    const col = await page.locator(main).first().boundingBox();
    if (ink && col) {
      const left = Math.max(col.x, ink.left - 16);
      clip = { ...clip, x: left, width: Math.min(limit.w, col.x + col.width, ink.right + 16) - left };
    }
  }
  clip.height = Math.min(clip.height, limit.h - clip.y);
  if (!shot.phone) {
    for (const m of marks) {
      if (m.x + m.w / 2 < clip.x || m.x + m.w / 2 > clip.x + clip.width || m.y + m.h / 2 < clip.y || m.y + m.h / 2 > clip.y + clip.height) missing.push(`outside ${m.n}`);
    }
  } else {
    for (const m of marks) if (m.y + m.h / 2 > view.height) missing.push(`outside ${m.n}`);
  }

  await page.evaluate(
    ({ marks, fixed, clip }) => {
      const layer = document.createElement("div");
      layer.id = "guide-marks";
      for (const m of marks) {
        const o = document.createElement("div");
        o.style.cssText = `position:${fixed ? "fixed" : "absolute"};left:${m.x - 4}px;top:${m.y - 4}px;width:${m.w + 8}px;height:${m.h + 8}px;border:3px solid #c2410c;border-radius:8px;z-index:2147483646;pointer-events:none;box-sizing:border-box`;
        const c = document.createElement("div");
        c.textContent = String(m.n);
        const cx = Math.max(clip.x + 2, Math.min(m.x - 17, clip.x + clip.width - 28));
        const cy = Math.max(clip.y + 2, m.y - 17);
        c.style.cssText = `position:${fixed ? "fixed" : "absolute"};left:${cx}px;top:${cy}px;width:26px;height:26px;border-radius:50%;background:#c2410c;color:#fff;font:700 15px/26px Arial,sans-serif;text-align:center;z-index:2147483647;pointer-events:none;box-shadow:0 0 0 2px #fff`;
        layer.append(o, c);
      }
      document.documentElement.append(layer);
    },
    { marks, fixed: Boolean(shot.overlay), clip },
  );

  const file = join(OUT, `${shot.name}.png`);
  if (shot.phone && !shot.crop) await page.screenshot({ path: file });
  else await page.screenshot({ path: file, clip, fullPage: !shot.overlay });
  await page.evaluate(() => document.getElementById("guide-marks")?.remove());
  // A page tour left open would follow into the next shot.
  if (shot.act === startPageTour || shot.act === startPageTourPhone) await page.locator(".ftux-caption:has(.ftux-dots) button", { hasText: "Skip tour" }).click();
  if (shot.tall || shot.width) await page.setViewportSize(DESKTOP.viewport);
  if (shot.after) await shot.after(page);
  const size = shot.phone && !shot.crop ? page.viewportSize() : { width: clip.width, height: clip.height };
  return { w: Math.round(size.width), h: Math.round(size.height), phone: Boolean(shot.phone), missing };
}

const manifestFile = join(OUT, "manifest.json");
const only = process.argv.slice(2);
let failed = 0;
for (const shot of SHOTS) {
  if (only.length && !only.some((p) => shot.name.startsWith(p))) continue;
  try {
    const { missing, ...entry } = await shoot(shot);
    // Read again each time: two runs may take different pictures at the same time.
    const manifest = existsSync(manifestFile) ? JSON.parse(readFileSync(manifestFile, "utf8")) : {};
    writeFileSync(manifestFile, JSON.stringify({ ...manifest, [shot.name]: entry }, null, 1));
    console.log(`${shot.name}  ${entry.w}x${entry.h}${missing.length ? `  MISSING ${missing.join(", ")}` : ""}`);
  } catch (e) {
    failed += 1;
    console.log(`${shot.name}  FAILED ${e.message.split("\n")[0]}`);
  }
}
for (const b of browsers.values()) await b.close();
if (failed) process.exitCode = 1;
