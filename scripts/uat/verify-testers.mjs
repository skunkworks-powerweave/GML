// LOCAL ONLY. For each tester account: sign in, follow every link the role is shown (two clicks deep),
// report any link that answers "403" or "not found", check that the things their tests need are there
// (read only, nothing is submitted), and send one piece of feedback.
//   node scripts/uat/verify-testers.mjs <tester-accounts.json> <feedback-dir> [only]   (env: the stack's .env)
// [only] is a pattern of account names; CRAWL_MAX raises the number of addresses followed (default 90).
// Prints no password. Writes only sign-ins and feedback; reset the copy afterwards.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const { chromium } = createRequire(join(process.cwd(), "tests/e2e/package.json"))("@playwright/test");
const BASE = process.env.UAT_VERIFY_URL ?? "http://localhost:3212";
if (!["localhost", "127.0.0.1"].includes(new URL(BASE).hostname)) throw new Error("local only");
const [accountsFile, feedbackDir, only] = process.argv.slice(2);
const MAX = Number(process.env.CRAWL_MAX ?? 90);
const read = JSON.parse(readFileSync(accountsFile, "utf8"));
const accounts = (Array.isArray(read) ? read : read.accounts).filter((a) => !only || new RegExp(only).test(a.slot ?? a.email));
const GATES = { observation: process.env.GATE_PASSWORD_OBSERVATION, mentorship: process.env.GATE_PASSWORD_MENTORSHIP, admin: process.env.GATE_PASSWORD_ADMIN };
const shape = (p) => p.replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/g, "[id]");
const SKIP = /^\/(api|login|auth|gate|_next)(\/|$)|\.(pdf|csv|png|jpg|mp4)$/;

// What a tester of each kind needs for their own tests: [page or link to follow, words that must be on it].
const subject = ["/rtt", "Effective Classroom Management"];
const teacher = [
  [["/rtt"], "Effective Classroom Management"],
  [[...subject], "Mark done"],
  [[...subject], "Sample: classroom management check"],
  [[...subject], "Sample: what would you do?"],
  [[...subject, "Upload a teach-back video"], "This video is for"],
  [["/programmes/assignments"], "Plan one why-question lesson"],
];
const ascend = [
  [["/programmes"], "Consent form"],
  [["/programmes/consent"], "consent"],
  [["/programmes/assignments"], "School improvement plan"],
];
const NEEDS = {
  teacher: () => teacher,
  ascend: () => ascend,
  dual: () => [...teacher, ...ascend],
  mentor: (n) => [[["/mentorship"], `Tester Teacher ${2 * n - 1}`], [["/mentorship"], `Tester Teacher ${2 * n}`]],
  observer: (n) => [[["/observation"], `OBS-TEST-00${n}`]],
  admin: () => [[["/admin", "Curriculum"], "Effective Classroom Management"], [["/admin/quizzes"], "classroom management"], [["/admin/programmes"], "ASCEND 0.1"]],
};

async function unlock(page) {
  const gate = /^\/gate\/([a-z]+)/.exec(new URL(page.url()).pathname)?.[1];
  if (!gate || !GATES[gate]) return;
  await page.locator('input[type="password"]').fill(GATES[gate]);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((u) => !u.pathname.startsWith("/gate/"), { timeout: 20000 });
  await page.waitForLoadState("networkidle", { timeout: 6000 }).catch(() => undefined);
}

/** Opens `start`, follows the named links from there, and looks for `words`. */
async function has(page, [start, ...links], words) {
  await page.goto(start, { waitUntil: "networkidle", timeout: 45000 });
  await unlock(page);
  for (const name of links) {
    const href = await page.locator("#main-content a").filter({ hasText: name }).first().getAttribute("href", { timeout: 10000 });
    await page.goto(href, { waitUntil: "networkidle", timeout: 45000 });
    await unlock(page);
  }
  if ((await page.locator('[data-testid="forbidden-page"], [data-testid="not-found-page"]').count()) > 0) return false;
  return ((await page.locator("#main-content").textContent()) ?? "").toLowerCase().includes(words.toLowerCase());
}

let failures = 0;
const browser = await chromium.launch();
for (const account of accounts) {
  const name = account.slot ?? account.email.split("@")[0];
  const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: 1366, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(`${new URL(page.url()).pathname}: ${e.message.split("\n")[0]}`));
  try {
    await page.goto("/login");
    await page.locator('input[type="email"]').fill(account.email);
    await page.locator('input[type="password"]').fill(account.password);
    await page.locator('button[type="submit"]').click();
    await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 45000 });
    const later = page.getByRole("button", { name: "Maybe later" });
    if (await later.waitFor({ timeout: 4000 }).then(() => true, () => false)) await later.click();

    const queue = [["/dashboard", "sign-in", 0], ["/menu", "sign-in", 0]];
    const done = new Set();
    const perShape = new Map();
    const dead = [];
    while (queue.length && done.size < MAX) {
      const [path, from, depth] = queue.shift();
      if (done.has(path) || (perShape.get(shape(path)) ?? 0) >= 2) continue;
      done.add(path);
      perShape.set(shape(path), (perShape.get(shape(path)) ?? 0) + 1);
      let res;
      try {
        res = await page.goto(path, { waitUntil: "domcontentloaded", timeout: 45000 });
        await page.waitForLoadState("networkidle", { timeout: 6000 }).catch(() => undefined);
        await unlock(page);
      } catch (e) {
        dead.push(`${from} -> ${path}: ${e.message.split("\n")[0]}`);
        continue;
      }
      const refused = (await page.locator('[data-testid="forbidden-page"]').count()) > 0;
      const missing = (await page.locator('[data-testid="not-found-page"]').count()) > 0;
      if (refused || missing || (res?.status() ?? 200) >= 400) {
        dead.push(`${from} -> ${path}: ${refused ? "403" : missing ? "not found" : res.status()}`);
        continue;
      }
      if (depth >= 2) continue;
      const hrefs = await page.$$eval("a[href^='/']", (as) => as.filter((a) => !a.hasAttribute("download")).map((a) => a.getAttribute("href")));
      for (const h of hrefs) {
        const p = h.split(/[?#]/)[0];
        if (!SKIP.test(p) && !done.has(p)) queue.push([p, path, depth + 1]);
      }
    }

    const [, kind, n] = /^([a-z]+)(\d+)$/.exec(name) ?? [];
    const needs = NEEDS[kind]?.(Number(n)) ?? [];
    let able = 0;
    for (const [route, words] of needs) {
      if (await has(page, route, words).catch(() => false)) able += 1;
      else dead.push(`activity: "${words}" missing via ${route.join(" > ")}`);
    }

    await page.goto("/dashboard");
    await page.locator('[data-help-anchor="topbar-help"]:visible').first().click();
    await page.getByRole("button", { name: "Report a problem or give feedback" }).click();
    await page.getByLabel("Tell us more (optional)").fill(`automated check for ${name}`);
    await page.getByRole("button", { name: "Send feedback" }).click();
    await page.getByText("Thank you. Your feedback was saved.").waitFor({ timeout: 20000 });
    const saved = readFileSync(join(feedbackDir, "feedback.jsonl"), "utf8").includes(`automated check for ${name}`);

    const ok = !dead.length && saved && !errors.length;
    if (!ok) failures += 1;
    console.log(`${ok ? "PASS" : "FAIL"}  ${name} (${account.role ?? "?"}): ${done.size} addresses, ${able}/${needs.length} activities, ${dead.length} problems, feedback ${saved ? "saved" : "NOT saved"}, ${errors.length} page errors`);
    for (const d of [...new Set(dead)]) console.log(`      dead: ${d}`);
    for (const e of errors.slice(0, 5)) console.log(`      error: ${e}`);
  } catch (e) {
    failures += 1;
    console.log(`FAIL  ${name}: ${e.message.split("\n")[0]}`);
  }
  await ctx.close();
}
await browser.close();
console.log(`${accounts.length} accounts, ${failures} with problems`);
process.exit(failures ? 1 : 0);
