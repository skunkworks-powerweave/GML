// LOCAL ONLY. What one ordinary tester visit costs, and how pages feel when several testers arrive at once.
//   node scripts/uat/measure-load.mjs <tester-accounts.json> [at-once]
// Each visit: sign in, then five pages (no video). Prints requests, kilobytes and page times. No secrets.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const { chromium } = createRequire(join(process.cwd(), "tests/e2e/package.json"))("@playwright/test");
const BASE = process.env.UAT_VERIFY_URL ?? "http://localhost:3212";
if (!["localhost", "127.0.0.1"].includes(new URL(BASE).hostname)) throw new Error("local only");
const read = JSON.parse(readFileSync(process.argv[2], "utf8"));
const teachers = (Array.isArray(read) ? read : read.accounts).filter((a) => a.email.startsWith("teacher") || a.email.startsWith("dual"));
const atOnce = Math.min(Number(process.argv[3] ?? 8), teachers.length);

const browser = await chromium.launch();
async function visit(account) {
  const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  let requests = 0;
  let bytes = 0;
  const sizes = [];
  page.on("requestfinished", (r) => {
    requests += 1;
    sizes.push(r.sizes().then((s) => void (bytes += s.responseBodySize + s.responseHeadersSize)).catch(() => undefined));
  });
  const times = [];
  const timed = async (fn) => {
    const t = Date.now();
    await fn();
    await page.waitForLoadState("networkidle").catch(() => undefined);
    times.push(Date.now() - t);
  };
  await page.goto("/login");
  await page.locator('input[type="email"]').fill(account.email);
  await page.locator('input[type="password"]').fill(account.password);
  await timed(async () => {
    await page.locator('button[type="submit"]').click();
    await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 90000 });
  });
  for (const path of ["/menu", "/rtt", "/record", "/quizzes", "/dashboard"]) await timed(() => page.goto(path, { timeout: 90000 }));
  await Promise.all(sizes);
  await ctx.close();
  return { requests, kb: Math.round(bytes / 1024), times };
}

const at = (list, q) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(q * list.length))];
for (const n of [1, atOnce]) {
  const results = await Promise.all(teachers.slice(0, n).map(visit));
  const times = results.flatMap((r) => r.times);
  console.log(
    `${n} at once: ${at(results.map((r) => r.requests), 0.5)} requests and ${at(results.map((r) => r.kb), 0.5)} KB per visit; ` +
      `page time typical ${at(times, 0.5)} ms, slowest in twenty ${at(times, 0.95)} ms`,
  );
}
await browser.close();
