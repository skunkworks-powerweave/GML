// LOCAL UAT ONLY. Signs in as each role, crawls the pages that role can reach by its own links, and
// checks on every page that each tour step's target is there and on screen. Each screen's tour is also
// run once: Next to the end, Back, Got it, replay, Skip, Escape, with no write but the tour preference.
//   node --import tsx scripts/uat/verify-tours.ts <out-dir>        (env: the UAT .env)
// UAT_APP_BUILD: the .next folder of the app being checked (default apps/web/.next).
// TOUR_ONLY: a JSON file {account: [addresses]} to re-check just those screens, following no links.
// TOUR_NO_CONTROLS: only look for targets and, with --phone, screens wider than the phone.
import { createRequire } from "node:module";
import { readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { TOURS, tourForPath } from "../../apps/web/src/lib/tour/registry";

const { chromium, devices } = createRequire(join(process.cwd(), "tests/e2e/package.json"))("@playwright/test");
const BASE = process.env.UAT_VERIFY_URL ?? "http://localhost:3202";
const out = process.argv[2] ?? "workspace/uat/tour-check";
if (!["localhost", "127.0.0.1"].includes(new URL(BASE).hostname)) throw new Error("local only");
mkdirSync(out, { recursive: true });

const read = (f: string) => JSON.parse(readFileSync(f, "utf8"));
const accounts = [
  ...read(process.env.DEMO_ACCOUNTS_FILE!).accounts,
  ...read(process.env.LX_ACCOUNTS_FILE!).accounts,
  ...(process.env.PROBE_ACCOUNTS_FILE ? read(process.env.PROBE_ACCOUNTS_FILE).accounts : []),
] as Array<{ email: string; password: string }>;
const WHO = ["superadmin@demo.gml.test", "progadmin@demo.gml.test", "tsering@demo.gml.test", "padma@demo.gml.test", "anjali@demo.gml.test", "observer@demo.gml.test", "tashi@demo.gml.test", "uat1@lx.uat.test", "uat2@lx.uat.test", "stanzin@demo.gml.test", "karma@demo.gml.test", "rinchen@demo.gml.test", ...(process.env.PROBE_ACCOUNTS_FILE ? ["probe@testers.uat.test"] : [])];
const ROLE: Record<string, string> = { superadmin: "super_admin", progadmin: "programme_admin", tsering: "teacher", padma: "teacher", anjali: "mentor", observer: "observer", probe: "teacher", rinchen: "teacher" };
const GATES: Record<string, string | undefined> = { observation: process.env.GATE_PASSWORD_OBSERVATION, mentorship: process.env.GATE_PASSWORD_MENTORSHIP, admin: process.env.GATE_PASSWORD_ADMIN };
const PHONE = process.argv.includes("--phone");

type Seen = { who: string; url: string; steps: number; missing: string[] };
const results = new Map<string, Seen[]>();
const controlled = new Map<string, string[]>();

// Opening Help and a tour calls three server actions that only read. Any other POST counts as a write.
const ACTIONS = JSON.parse(readFileSync(join(process.env.UAT_APP_BUILD ?? "apps/web/.next", "server/server-reference-manifest.json"), "utf8"));
const READS = new Set(
  Object.entries<{ exportedName: string }>({ ...ACTIONS.node, ...ACTIONS.edge })
    .filter(([, v]) => ["helpEntries", "helpConfig", "pageTour"].includes(v.exportedName))
    .map(([id]) => id),
);
if (READS.size !== 3) throw new Error(`expected the three Help lookups in the build, found ${READS.size}`);

/** Run the page's tour through every control. Returns what went wrong, and any write the tour caused. */
async function controls(page: any): Promise<string[]> {
  const bad: string[] = [];
  const onRequest = (r: any) => {
    if (["GET", "HEAD", "OPTIONS"].includes(r.method()) || r.url().endsWith("/api/user-prefs") || READS.has(r.headers()["next-action"])) return;
    bad.push(`wrote ${r.method()} ${new URL(r.url()).pathname}`);
  };
  const address = page.url();
  const card = page.locator(".ftux-root .ftux-caption");
  const step = async () => (await card.innerText()).match(/(\d+) of (\d+)/i) ?? ["", "0", "0"];
  const open = async () => {
    await page.locator('[data-help-anchor="topbar-help"]:visible').first().click({ timeout: 10000 });
    await page.locator("[data-help-actions] button.btn-primary").click({ timeout: 10000 });
    await card.waitFor({ timeout: 10000 });
  };
  const at = async (n: number, what: string) => {
    await page.waitForTimeout(350);
    if (Number((await step())[1]) !== n) bad.push(`${what} did not reach step ${n}`);
    const box = await card.boundingBox();
    const size = page.viewportSize();
    if (!box || box.x < -1 || box.y < -1 || box.x + box.width > size.width + 1 || box.y + box.height > size.height + 1) bad.push(`step ${n} card off screen`);
  };
  const closed = async (how: string) => {
    await page.waitForTimeout(200);
    if (await card.count()) bad.push(`${how} did not close the tour`);
  };
  page.on("request", onRequest);
  try {
    await open();
    const total = Number((await step())[2]);
    await at(1, "Opening");
    for (let n = 2; n <= total; n += 1) {
      await card.getByRole("button", { name: /Next/ }).click({ timeout: 10000 });
      await at(n, "Next");
    }
    if (total > 1) {
      await card.getByRole("button", { name: /Back/ }).click({ timeout: 10000 });
      await at(total - 1, "Back");
      await card.getByRole("button", { name: /Next/ }).click({ timeout: 10000 });
    }
    await card.locator("button.btn-primary").click({ timeout: 10000 });
    await closed("Got it");
    await open();
    await at(1, "Replay");
    await card.getByRole("button", { name: /Skip tour/ }).click({ timeout: 10000 });
    await closed("Skip");
    await open();
    await page.keyboard.press("Escape");
    await closed("Escape");
    if (page.url() !== address) bad.push("the tour changed the address");
  } catch (e) {
    if (ONLY) console.log((e as Error).message.split("\n").slice(0, 14).join("\n"));
    bad.push((e as Error).message.split("\n")[0]!);
    await page.keyboard.press("Escape").catch(() => undefined);
  }
  page.off("request", onRequest);
  return bad;
}
const problems: string[] = [];
const wide = new Map<string, string>();
const ONLY: Record<string, string[]> | null = process.env.TOUR_ONLY ? read(process.env.TOUR_ONLY) : null;

(async () => {
  const browser = await chromium.launch();
  for (const email of WHO) {
    const a = accounts.find((x) => x.email === email)!;
    const who = email.split("@")[0]!;
    if (ONLY && !ONLY[who]) continue;
    const role = ROLE[who] ?? "member";
    const ctx = await browser.newContext({ baseURL: BASE, ...(PHONE ? devices["Pixel 7"] : { viewport: { width: 1366, height: 900 } }) });
    const page = await ctx.newPage();
    page.on("pageerror", (e: Error) => problems.push(`${who} ${new URL(page.url()).pathname}: ${e.message.split("\n")[0]}`));
    await page.goto("/login");
    await page.locator('input[type="email"]').fill(a.email);
    await page.locator('input[type="password"]').fill(a.password);
    await page.locator('button[type="submit"]').click();
    await page.waitForURL((u: URL) => !u.pathname.startsWith("/login"), { timeout: 30000 });
    // The first-visit welcome, if it shows, is put away as a person would.
    const later = page.getByRole("button", { name: "Maybe later" });
    if (await later.waitFor({ timeout: 5000 }).then(() => true, () => false)) await later.click();

    const queue = ["/dashboard", "/menu", "/inbox", "/settings", "/record", "/programmes", "/rtt", "/teaching", "/repo", "/observation", "/mentorship", "/admin", "/approvals", "/training", "/videos", "/uploads", "/forms", "/attendance", "/progress/students", "/rtt/progress", "/programmes/consent", "/programmes/profile", "/programmes/assignments", "/programmes/survey/baseline", "/programmes/survey/endline", "/observation/new", "/mentorship/attention"];
    // Detail screens nothing links to: direct addresses, per account, from EXTRA_PATHS_FILE.
    if (process.env.EXTRA_PATHS_FILE) queue.unshift(...(read(process.env.EXTRA_PATHS_FILE)[who] ?? []));
    if (ONLY) queue.splice(0, queue.length, ...ONLY[who]!);
    const done = new Set<string>();
    const perPattern = new Map<string, number>();
    while (queue.length && done.size < 2500) {
      const path = queue.shift()!;
      if (done.has(path)) continue;
      // Opening a quiz or an activity writes a "started" record: only the throwaway account does that.
      if (who !== "probe" && /^\/(quizzes|scorm)\/[^/]+$/.test(path)) continue;
      done.add(path);
      const tour = tourForPath(path);
      if (!tour) continue;
      if ((perPattern.get(tour.route) ?? 0) >= 2) continue;
      perPattern.set(tour.route, (perPattern.get(tour.route) ?? 0) + 1);
      let status = 0;
      try {
        const res = await page.goto(path, { waitUntil: "domcontentloaded", timeout: 30000 });
        status = res?.status() ?? 0;
        await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => undefined);
        const gate = /^\/gate\/([a-z]+)/.exec(new URL(page.url()).pathname)?.[1];
        if (gate && GATES[gate]) {
          await page.locator('input[type="password"]').fill(GATES[gate]!);
          await page.locator('button[type="submit"]').click();
          await page.waitForURL((u: URL) => !u.pathname.startsWith("/gate/"), { timeout: 15000 });
          await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => undefined);
        }
      } catch (e) {
        problems.push(`${who} ${path}: ${(e as Error).message.split("\n")[0]}`);
        continue;
      }
      if (status >= 400 || (await page.locator("[data-public-help]").count()) > 0) continue; // refused or not found
      const here = new URL(page.url()).pathname;
      if (tourForPath(here)?.route !== tour.route) continue; // redirected elsewhere
      const steps = tour.steps.filter((s) => !s.roles || (s.roles as readonly string[]).includes(role));
      if (tour.roles && !(tour.roles as readonly string[]).includes(role)) continue;
      const missing: string[] = [];
      for (const s of steps) {
        const ok = await page.evaluate((sel: string) => [...document.querySelectorAll(sel)].some((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }), s.target).catch(() => false);
        if (!ok) missing.push(s.target);
      }
      results.set(tour.route, [...(results.get(tour.route) ?? []), { who, url: here, steps: steps.length, missing }]);
      // A page wider than the phone makes the browser zoom out, which pushes the Help button about.
      const width: number = PHONE ? await page.evaluate(() => window.innerWidth) : 0;
      if (width > devices["Pixel 7"].viewport.width + 1) wide.set(tour.route, `${who} ${here} (${width}px)`);
      if (!process.env.TOUR_NO_CONTROLS && !controlled.has(tour.route)) controlled.set(tour.route, await controls(page));
      const hrefs: string[] = await page.$$eval("a[href^='/']", (as: Element[]) => as.map((x) => x.getAttribute("href")!));
      for (const h of ONLY ? [] : hrefs) {
        const p = h.split(/[?#]/)[0]!;
        if (!done.has(p) && !p.startsWith("/api") && !p.startsWith("/gate") && !p.startsWith("/login")) queue.push(p);
      }
    }
    console.log(`${who}: ${done.size} addresses`);
    await ctx.close();
  }
  await browser.close();

  const lines = [`# Tour coverage (${PHONE ? "phone, Pixel 7" : "desktop 1366x900"})`, "", "| Screen | Who can open | Steps | Checked as | Targets | Next, Back, replay, Skip, Escape |", "|---|---|---|---|---|---|"];
  let checked = 0;
  for (const t of [...TOURS].sort((a, b) => a.route.localeCompare(b.route))) {
    const seen = results.get(t.route) ?? [];
    if (seen.length) checked += 1;
    // A target counts as missing only if no account that opened the page found it.
    const never = t.steps.map((s) => s.target).filter((sel) => seen.length && seen.every((v) => v.missing.includes(sel)));
    lines.push(`| ${t.route} | ${t.roles?.join(", ") ?? "any signed-in"} | ${t.steps.length} | ${[...new Set(seen.map((v) => v.who))].join(", ") || "not reached"} | ${!seen.length ? "not verified in browser" : never.length ? `target not found: ${never.join(" ")}` : "all targets found"} | ${!seen.length ? "not verified" : controlled.get(t.route)?.length ? controlled.get(t.route)!.join("; ") : "all work, nothing written"} |`);
  }
  if (PHONE) lines.push("", "## Wider than the phone screen", ...(wide.size ? [...wide].map(([route, seen]) => `- ${route}: ${seen}`) : ["- none"]));
  lines.push("", `Screens with a tour: ${TOURS.length}. Opened in the browser: ${checked}.`, "", "## Page errors", ...(problems.length ? problems.map((p) => `- ${p}`) : ["- none"]));
  writeFileSync(join(out, `TOUR_COVERAGE${PHONE ? "_phone" : ""}.md`), lines.join("\n") + "\n");
  console.log(`opened ${checked} of ${TOURS.length}; control failures ${[...controlled.values()].filter((v) => v.length).length}; page errors ${problems.length}${PHONE ? `; wider than the phone ${wide.size}` : ""}`);
})();
