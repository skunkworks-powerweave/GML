// The thirteen PDFs. Each is a title page, a contents list and sections built from tests.mjs.
import { SECTIONS, TESTS, WHO, EXTRAS } from "./tests.mjs";
import { WORKBOOK_GUIDES } from "./workbook.mjs";

const byId = Object.fromEntries(TESTS.map((t) => [t.id, t]));
const ids = (...list) => list.map((i) => byId[i]);
const inSection = (n) => TESTS.filter((t) => t.id.startsWith(`${n}.`));

const anchor = (t) => `t-${t.id.replace(".", "-")}`;

/** Shared building blocks: they take the build's helpers, so content stays plain data. */
function kit({ md, shots, esc }) {
  const p = (s) => `<p>${md(s)}</p>`;
  const ul = (list) => `<ul>${list.map((s) => `<li>${md(s)}</li>`).join("")}</ul>`;
  const ol = (list) => `<ol>${list.map((s) => `<li>${md(s)}</li>`).join("")}</ol>`;
  const note = (s) => `<div class="note">${md(s)}</div>`;
  const tip = (s) => `<div class="tip">${md(s)}</div>`;
  const table = (head, rows) =>
    `<table><thead><tr>${head.map((h) => `<th>${md(h)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${md(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  const h2 = (id, s) => `<h2 id="${id}">${md(s)}</h2>`;
  const title = (name, lead) => `<div class="brand">Golden Mile Learning</div><h1>${md(name)}</h1><p class="lead">${md(lead)}</p>`;
  /** entries: [anchor, label, isSection] */
  const toc = (entries, one) =>
    `<nav class="toc" aria-label="Contents"><ol${one ? ' class="one"' : ""}>${entries.map(([a, label, sec]) => `<li${sec ? ' class="sec"' : ""}><a href="#${a}">${md(label)}</a></li>`).join("")}</ol></nav>`;

  const kv = (rows) => `<table class="kv"><tbody>${rows.filter(([, v]) => v).map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join("")}</tbody></table>`;

  const feedback = (t) =>
    `<div class="result"><div><strong>Result:</strong> &#9744; Working &nbsp; &#9744; Needs improvement &nbsp; &#9744; Not working &nbsp; &#9744; Unable to test &nbsp;&nbsp; <strong>Notes:</strong> ______________________________</div><div>${md(`Send it: **?** > **Report a problem or give feedback**, type test number **${t.id}**, add your words, **Send feedback**.`)}</div></div>`;

  /** A test block: one page each, with the one picture it needs (the user guides show the rest). */
  const test = (t) =>
    `<section class="item test" id="${anchor(t)}"><h3><span class="num">${t.id}</span>${esc(t.title)}</h3>` +
    kv([
      ["Account", md(t.role)],
      ["Page", md(t.page)],
      ["How to get there", md(t.reach)],
      ["Where to click", md(t.click)],
      ["What to do", ol(t.do)],
      ["What you should see", ul(t.see)],
      ["What is tested", md(t.tests)],
      ["What has improved", md(t.improved)],
      ["Expected result", md(t.expected)],
    ]) +
    (t.warn ? note(t.warn) : "") +
    shots(t.print ? t.print.map((n) => t.shots.find(([name]) => name === n)) : t.shots.slice(0, 1), { maxH: t.print?.length > 1 ? 90 : 112 }) +
    feedback(t) +
    `</section>`;

  /** The same item as instructions, for the user guides. `seen` stops one picture repeating. */
  const howTo = (t, seen = new Set(), key = anchor(t)) => {
    const fresh = (t.shots ?? []).filter(([n]) => !seen.has(n));
    fresh.forEach(([n]) => seen.add(n));
    return (
      `<section class="item" id="${key}"><h3>${esc(t.title)}</h3>` +
      p(`**Where:** ${t.reach}`) +
      ol(t.do) +
      `<p><strong>You should see:</strong></p>` +
      ul(t.see) +
      (t.warn ? note(t.warn) : "") +
      shots(fresh) +
      `</section>`
    );
  };

  return { p, ul, ol, note, tip, table, h2, title, toc, test, howTo, shots, md };
}

// ── Text shared by several guides ──

const PRACTICE = "This is a practice site. All names, schools and numbers in it are made up. Do not type real personal details, and never film or upload pictures of children.";

function gettingIn(k, seen) {
  seen.add("q-login").add("q-welcome");
  return (
    k.ol([
      "Open the **address you were sent**. Use an up-to-date Chrome, Edge or Safari.",
      "The test site is reached through **ngrok**, a free connection service. On your first visit ngrok shows its own warning page: **You are about to visit**, then the address. This is expected for every free ngrok site. Check that the address is the one you were sent, then press **Visit Site**.",
      "A page titled **Golden Mile Learning: testing site** asks for your **Access code**. Type the code you were given and press **Continue**. Your browser remembers it for 7 days.",
      "The **Sign in** page opens. Type the **username or e-mail** and the **password** of your test account, then press **Sign in**.",
    ]) +
    k.tip("Keep your access code, account and section password to yourself. Do not forward them.") +
    k.shots([["q-login", "The sign-in page: 1 Username or e-mail, 2 Password, 3 Sign in."]]) +
    `<h3>Your first visit</h3>` +
    k.p("A card says **Welcome to Golden Mile Learning!** Press **Start my tour** for a short walk round your own screen, or **Maybe later**. In a tour, **Next** and **Back** move, **Skip tour** closes it, and so does the Escape key.") +
    k.shots([["q-welcome", "The welcome card: 1 Start my tour, 2 Maybe later."]])
  );
}

function helpAndTours(k, seen) {
  seen.add("q-help").add("q-tour").add("q-feedback").add("q-help-guides");
  return (
    k.p("The **?** button opens Help on every page. It is at the top right on a computer and at the bottom right on a phone.") +
    k.table(
      ["In Help, press", "What happens"],
      [
        ["**Take a tour of this page**", "Numbered cards explain the page you are on."],
        ["**Restart my introduction**", "The welcome card comes back."],
        ["**Continue my previous tour**", "Carries on a tour you closed (shown only when there is one)."],
        ["**Report a problem or give feedback**", "Sends your comment to the project team."],
        ["**Download my user guide**", "PDF guides for you."],
      ],
    ) +
    k.shots([["q-help", "Help: 1 tour of this page, 2 restart the introduction, 3 feedback, 4 guides."]]) +
    k.shots([["q-tour", "A page tour: 1 Next, 2 Skip tour."]])
  );
}

function giveFeedback(k) {
  return (
    k.ol([
      "Stay on the page you want to talk about.",
      "Press **?**, then **Report a problem or give feedback**.",
      "Choose **Everything works**, **Something is confusing**, **Something is not working** or **I have a suggestion**.",
      "If you are doing a test, type its number (for example 1.09). Add a few words.",
      "Press **Send feedback**. You will see **Thank you. Your feedback was saved.**",
    ]) +
    k.p("The page name, your account, your role, the time and the kind of device are recorded with it. Do not type passwords or personal details.") +
    k.shots([["q-feedback", "1 how did this page go, 2 test number, 3 your words, 4 Send feedback."]])
  );
}

function trouble(k) {
  return k.table(
    ["If this happens", "What to do"],
    [
      ["**That code was not accepted**", "Check the access code and type it again. Ten wrong tries from one connection pause it for 15 minutes."],
      ["**Incorrect username or password**, or **Incorrect email or password**", "Check both. Your test account may differ from a colleague's."],
      ["**Too many sign-in attempts**", "Ten tries for one account in 15 minutes. Wait 15 minutes."],
      ["A section password is refused", "**5 wrong passwords in 15 minutes lock that section for your account.** Wait 15 minutes. Once it opens, it stays open for 8 hours."],
      ["The site does not open at all", "The site is only up while the computer that hosts it is switched on and connected. Try again later, then tell the person who invited you."],
      ["A page looks wrong or stops working", "Reload the page once. If it happens again, send feedback from that page."],
      ["**403 Forbidden**", "That page is not for your role. Press **Go home**."],
      ["You signed out by mistake", "Sign in again. What you saved is still there."],
    ],
  );
}

function limits(k) {
  return k.ul([
    "These buttons ask you to confirm first, and **Cancel** changes nothing: consent **Verify** and **Record withdrawal**, **Complete pairing**, **Delete lesson** in a teaching plan, **Sign off cycle**, and the cohort **completion** buttons.",
    "ASCEND **consent** and **questionnaire** submissions are final.",
    "Times of day are shown in Indian time and marked **IST**.",
    "Some phones cannot show a PDF reading inside the page.",
    "Hindi and Bhoti wording is a draft. Lesson text is in English only.",
  ]);
}

const PASSWORDS = "Some areas ask for a **section password** as well. You were given only the one(s) your role needs.";

// ── Quick Start ──

function quick(h) {
  const k = kit(h);
  const seen = new Set();
  const toc = [["in", "1. Get in"], ["tour", "2. The introduction and page tours"], ["find", "3. Find your activities"], ["feedback", "4. Give feedback"], ["wrong", "5. When something goes wrong"], ["workbook", "6. The ASCEND workbook"]];
  return (
    k.title("Quick Start Guide", "Ten minutes to get in, look around and tell us what you think.") +
    k.note(PRACTICE) +
    k.toc(toc, true) +
    k.h2("in", "1. Get in") +
    gettingIn(k, seen) +
    k.h2("tour", "2. The introduction and page tours") +
    k.p("Press the **?** button on any page (top right on a computer, bottom right on a phone).") +
    k.ul(["**Take a tour of this page** explains the page you are on.", "**Restart my introduction** brings the welcome card back."]) +
    k.shots([["q-help", "Help: 1 tour of this page, 2 restart the introduction, 3 feedback, 4 guides."]], { maxH: 84 }) +
    k.h2("find", "3. Find your activities") +
    k.p("Your first page (**Home** or **Dashboard**) shows what is waiting for you. The menu is on the left on a computer and along the bottom on a phone (**More** or **Menu** lists the rest).") +
    k.table(
      ["You are", "Start here"],
      [
        ["Teacher", "**RTT Training** for lessons; **My teaching** for your classes; **My record** from Home."],
        ["ASCEND participant", "**My programmes**: your journey, consent form, questionnaires and tasks. **My learning**: your workbook (see 6)."],
        ["Teacher also in ASCEND", "Home lists both. **More** > **My programmes** opens ASCEND."],
        ["Mentor", "**My mentees** and **Observation cycles**."],
        ["Observer", "**Observation cycles**."],
        ["Programme administrator", "**Programmes**, **All tables** (includes Curriculum), **Approvals**."],
      ],
    ) +
    k.p(PASSWORDS) +
    k.h2("feedback", "4. Give feedback") +
    k.p("Press **?** > **Report a problem or give feedback**, choose what happened, add the test number if you have one, and press **Send feedback**. It takes a minute and it is how the platform gets better.") +
    k.h2("wrong", "5. When something goes wrong") +
    trouble(k) +
    workbookPage(k)
  );
}

/** One page: a participant's way through a workbook activity (spec 174). */
function workbookPage(k) {
  return (
    `<div class="page">` +
    k.h2("workbook", "6. The ASCEND workbook") +
    k.p("For ASCEND participants. Your activities are under **My learning**, module by module.") +
    k.ol([
      "Press **Do this next**, or choose an activity's name.",
      "Press **Start**. Move with **Next** and **Back**.",
      "Your text is saved as you write. To stop, press **Save and leave**. You can come back later.",
      "At the end, read your answers and who can read them, then press **Submit**. After that you can change them only if a reviewer asks for changes. Some activities end with **Mark as done** instead.",
    ]) +
    k.tip("Boxes marked **Only you can see this**, and **My notes**, are yours alone. GML staff have no screen, report or download that shows them.") +
    k.note("If it says **Not saved yet, we will try again**, keep the page open until it says **Saved**. Videos may have captions, a transcript and **Read instead**.") +
    k.shots([["w-learning", "My learning: 1 a module, 2 your notes."]], { maxH: 62 }) +
    k.shots([["w-activity", "An activity: 1 its name, 2 Start, or the part you are on."]], { maxH: 62 }) +
    `</div>`
  );
}

// ── Testing guide ──

function testing(h) {
  const k = kit(h);
  const toc = [["start", "Before you start", true], ["which", "Which tests do I do?", true]];
  for (const [n, name] of SECTIONS) {
    toc.push([`s${n}`, `${n}. ${name}`, true]);
    for (const t of inSection(n)) toc.push([anchor(t), `${t.id} ${t.title}`]);
  }
  return (
    k.title("Testing Guide", "Try the platform step by step and record what you find. No technical knowledge needed.") +
    k.note(PRACTICE) +
    k.h2("start", "Before you start") +
    k.ul([
      "Get in as described in the Quick Start Guide: address, access code, then your test account.",
      "Do the tests for your kind of account only. Each test says what to do and what you should see.",
      "Pictures were taken with demonstration accounts and show **example data**. A new test account has less in it: zeros, dashes and empty lists are often correct. Names and counts will differ.",
      "Mark the result, then send it from inside the platform: **?** > **Report a problem or give feedback**, with the test number.",
      "If you cannot do a test, say why. That is useful too.",
    ]) +
    k.note("ASCEND **consent** (2.03) and **questionnaire** submissions (2.05, 2.07) are **final**. Some other buttons also act on one press. Read the warning box before you press.") +
    k.p(PASSWORDS) +
    k.h2("which", "Which tests do I do?") +
    k.table(["You are", "Your tests"], WHO) +
    `<div class="page"></div>` +
    k.toc(toc) +
    SECTIONS.map(([n, name]) => `<div class="page"></div>${k.h2(`s${n}`, `${n}. ${name}`)}${inSection(n).map(k.test).join("")}`).join("") +
    `<div class="page"></div>` +
    `<h2>Known limitations</h2>` +
    limits(k)
  );
}

// ── User guides ──

/** parts: [heading, items]; items are tests (from tests.mjs) or extra topics. */
function userGuide(name, lead, parts, testsLine) {
  return (h) => {
    const k = kit(h);
    const seen = new Set();
    const used = new Set();
    const keyed = parts.map(([heading, items], i) => [
      `p${i + 1}`,
      heading,
      items.map((t, j) => {
        let key = t.id ? anchor(t) : `p${i + 1}-${j + 1}`;
        if (used.has(key)) key = `${key}-b`;
        used.add(key);
        return [key, t];
      }),
    ]);
    const toc = [["start", "Getting in", true], ["help", "Help, tours and feedback", true]];
    for (const [a, heading, items] of keyed) {
      toc.push([a, heading, true]);
      for (const [key, t] of items) toc.push([key, t.title]);
    }
    toc.push(["trouble", "When something goes wrong", true], ["limits", "Known limitations", true]);
    const start = gettingIn(k, seen);
    const help = helpAndTours(k, seen) + `<h3>Give feedback</h3>` + giveFeedback(k);
    return (
      k.title(name, lead) +
      k.note(PRACTICE) +
      k.toc(toc) +
      `<div class="page"></div>` +
      k.h2("start", "Getting in") +
      start +
      k.h2("help", "Help, tours and feedback") +
      help +
      keyed.map(([a, heading, items]) => k.h2(a, heading) + items.map(([key, t]) => k.howTo(t, seen, key)).join("")).join("") +
      k.h2("trouble", "When something goes wrong") +
      trouble(k) +
      k.p(PASSWORDS) +
      k.h2("limits", "Known limitations") +
      limits(k) +
      (testsLine ? k.tip(testsLine) : "")
    );
  };
}

const X = EXTRAS;
const TEACHER_LEARNING = ids("1.01", "1.02", "1.04", "1.05", "1.06", "1.07", "1.08", "1.09", "1.10", "1.11", "1.12", "1.13", "1.14", "1.15", "1.16", "1.17");
const ASCEND = ids("2.01", "2.02", "2.03", "2.04", "2.05", "2.07", "2.06", "2.08");
const EVERYDAY = ids("7.01", "7.02", "7.03", "7.04");
const tests = (s) => `Your test numbers in the Testing Guide: ${s}.`;

const teacher = userGuide(
  "Guide for Teachers",
  "Learn with RTT, keep your teaching records and follow your own progress.",
  [
    ["Your Home and your learning", TEACHER_LEARNING],
    ["Your teaching, mentoring and observation", [X.teaching, X.myMentor, X.myObservation, byId["6.03"]]],
    ["If you are also in ASCEND", ids("3.01", "3.02")],
    ["Everyday use", EVERYDAY],
  ],
  tests("1.01 to 1.17, 7.01 to 7.04, 8.01 to 8.08 (also in ASCEND: 3.01 to 3.03)"),
);

const participant = userGuide(
  "Guide for ASCEND Participants",
  "Your journey: consent, baseline, sessions and tasks, endline.",
  [
    ["Your programme", ASCEND],
    ["What you cannot open", ids("3.03")],
    ["Everyday use", EVERYDAY],
  ],
  tests("2.01 to 2.08, 3.03, 7.01 to 7.04, 8.01 to 8.08"),
);

const mentor = userGuide(
  "Guide for Mentors",
  "Follow your mentees, record your meetings and give feedback.",
  [
    ["Mentoring", ids("6.01", "6.02")],
    ["Observation and review", [X.review, byId["6.03"], { ...X.score, shots: X.score.shots.filter(([n]) => n !== "o-home") }]],
    ["Everyday use", EVERYDAY],
  ],
  tests("6.01, 6.02, 7.01 to 7.04, 8.01 to 8.05"),
);

const observer = userGuide(
  "Guide for Observers",
  "Lead classroom observation cycles from nomination to sign-off.",
  [
    ["Observation", [byId["6.03"], X.score, X.review]],
    ["Everyday use", EVERYDAY],
  ],
  tests("6.03, 7.01 to 7.04, 8.01 to 8.05"),
);

const admin = userGuide(
  "Guide for Programme Administrators",
  "Manage content, programmes, accounts and reports.",
  [
    ["Curriculum and content", ids("4.01", "4.02", "4.03", "4.04", "4.05")],
    ["Programmes and people", [byId["4.06"], byId["4.07"], X.people]],
    ["Everyday use", EVERYDAY],
  ],
  tests("4.01 to 4.07, 7.01 to 7.04, 8.01 to 8.05"),
);

const superAdmin = userGuide(
  "Guide for the Super Administrator",
  "For the project owner: accounts, programme membership, protection of records and the audit log.",
  [
    ["Accounts and protection", ids("5.01", "5.02", "5.03", "5.04")],
    ["Content and programmes", [...ids("4.01", "4.02", "4.03", "4.04", "4.05", "4.06", "4.07"), X.people]],
    ["Everyday use", EVERYDAY],
  ],
  tests("5.01 to 5.04, and any of 4, 7 and 8"),
);

// The complete guide: every activity once, by section, as instructions.
const complete = userGuide(
  "Complete User Guide",
  "Everything the platform does, by the kind of person who does it.",
  [
    ["RTT teacher: learning", TEACHER_LEARNING.concat(byId["1.03"])],
    ["RTT teacher: teaching, mentoring, observation", [X.teaching, X.myMentor, X.myObservation]],
    ["ASCEND participant", ASCEND],
    ["Both programmes, and access limits", ids("3.01", "3.02", "3.03")],
    ["Mentor and observer", [byId["6.01"], byId["6.02"], byId["6.03"], X.review, X.score]],
    ["Programme administrator", [...ids("4.01", "4.02", "4.03", "4.04", "4.05", "4.06", "4.07"), X.people]],
    ["Super administrator (project owner)", ids("5.01", "5.02", "5.03", "5.04")],
    ["Phone, language and everyday use", EVERYDAY],
  ],
  "To test the platform, use the Testing Guide: the same activities with numbers, expected results and feedback lines.",
);

// ── Enhancement summary (for stakeholders; not offered inside the app) ──

function summary(h) {
  const k = kit(h);
  return (
    k.title("Platform Enhancement Summary", "What has changed in this version, and what we would like you to try. December 2026.") +
    k.note(PRACTICE) +
    k.h2("why", "Why these changes") +
    k.p("The platform already holds lessons, quizzes, attendance, programme and observation records, but people had to hunt for them: lessons were folded rows on a subject page, progress was a table of numbers, and there was no obvious next step. This version keeps the same records and roles and makes them easier to use.") +
    k.h2("new", "What is new") +
    k.table(
      ["For", "What you can now do"],
      [
        ["Teachers", "**Continue** from Home to your next lesson or activity. Open each lesson on its own page with **Previous**, **Next** and a course outline. See progress for each module and subject, read PDF readings, watch lesson videos and open your own **My record** page."],
        ["ASCEND participants", "Follow your journey on **My programmes**: consent, questionnaires, tasks and sessions. Fill in the consent form online in English and Hindi, or upload a signed paper form."],
        ["Mentors", "See which of your own mentees need attention, and follow an observation from nomination to sign-off."],
        ["Observers", "Follow each observation cycle on a timeline."],
        ["Programme administrators", "Browse the curriculum as a tree, preview it as a learner, see module completion with a download, and view ASCEND monitoring figures."],
        ["Everyone", "A short introduction at first sign-in, a tour of the page you are on from the **?** button, guides to download and a feedback form."],
      ],
    ) +
    k.shots([["x-home", "Home: the next thing to do, one press away."]], { maxH: 62 }) +
    k.shots([["x-subject", "A subject: modules, lessons and your progress."]], { maxH: 66 }) +
    k.h2("care", "How people and records are protected") +
    k.ul([
      "Progress is shown as separate facts: lessons you marked done, quizzes passed, activities completed and sessions attended. They are never combined into one score, and there is no ranking.",
      "An administrator can no longer delete a lesson or reading that a teacher has marked as done.",
      "Actions that are hard to undo, such as withdrawing consent, deleting files or changing someone's role, ask for confirmation and say what will happen. **Cancel** changes nothing.",
      "No new role or password was added. One addition to note: a mentor can see how many lessons their own mentees have marked done and when they were last active.",
      "Once consent is withdrawn, a person's ASCEND answers are left out of results and downloads. Questionnaire downloads carry the participant's reference number and name, are for administrators only and are recorded.",
      "Times of day are shown in Indian Standard Time.",
    ]) +
    k.shots([["x-journey", "My programmes: an ASCEND participant's journey."]], { maxH: 70 }) +
    k.h2("join", "How to take part") +
    k.ol([
      "You receive the address, a personal access code and a test account by private message.",
      "A warning page from ngrok, our free connection service, may appear first. Check the address and press **Visit Site**.",
      "Read the Quick Start Guide, then do the numbered activities in the Testing Guide for your role.",
      "Press **?** > **Report a problem or give feedback**, and quote the test number.",
    ]) +
    k.h2("mind", "What to keep in mind") +
    k.ul([
      "This is a testing version. It is not live, and nothing in it affects real records.",
      "The site is available only while the computer that hosts it is switched on and the connection is started.",
      "The free connection service has a monthly allowance. Please do not replay videos more than you need to.",
      "Hindi and Bhoti wording is a draft awaiting review by native speakers. Lesson text is in English.",
      "Certificates, offline use and saving your place in a video are not part of this version.",
    ])
  );
}

export const GUIDES = [
  { file: "GML_Platform_Enhancement_Summary.pdf", title: "GML Platform Enhancement Summary", render: summary },
  { file: "GML_Quick_Start_Guide.pdf", title: "GML Quick Start Guide", render: quick },
  { file: "GML_Complete_User_Guide.pdf", title: "GML Complete User Guide", render: complete },
  { file: "GML_UAT_Testing_Guide.pdf", title: "GML Testing Guide", render: testing },
  { file: "GML_Guide_Teacher.pdf", title: "GML Guide for Teachers", render: teacher },
  { file: "GML_Guide_ASCEND_Participant.pdf", title: "GML Guide for ASCEND Participants", render: participant },
  { file: "GML_Guide_Mentor.pdf", title: "GML Guide for Mentors", render: mentor },
  { file: "GML_Guide_Observer.pdf", title: "GML Guide for Observers", render: observer },
  { file: "GML_Guide_Programme_Admin.pdf", title: "GML Guide for Programme Administrators", render: admin },
  { file: "GML_Guide_Super_Admin.pdf", title: "GML Guide for the Super Administrator", render: superAdmin },
  ...WORKBOOK_GUIDES.map((g) => ({ ...g, render: (h) => g.render(kit(h)) })),
];
