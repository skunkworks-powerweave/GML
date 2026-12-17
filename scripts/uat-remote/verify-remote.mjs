// Drives the public UAT address the way a tester would and prints pass/fail lines. No secrets printed.
// Uses the throwaway probe account and a temporary access code that is removed again.
//   node scripts/uat-remote/verify-remote.mjs <remote-dir> <video.mp4>
// UAT_LOCAL_TLS=3443 runs the same journey with the tunnel off, through local-tls.mjs on this computer.
import { createRequire } from "node:module";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";

const { chromium, devices, request } = createRequire(join(process.cwd(), "tests/e2e/package.json"))("@playwright/test");
const [dir, video] = process.argv.slice(2);
const BASE = readFileSync(join(dir, "public-url.txt"), "utf8").trim();
const probe = JSON.parse(readFileSync(join(dir, "probe-account.json"), "utf8")).accounts[0];
const codesFile = join(dir, "access-codes.json");
const code = randomBytes(15).toString("base64url");
const setCode = (value) => {
  const all = JSON.parse(readFileSync(codesFile, "utf8"));
  if (value) all.verify = value;
  else delete all.verify;
  writeFileSync(codesFile, JSON.stringify(all, null, 2));
};
const SKIP = { "ngrok-skip-browser-warning": "1" };
const LOCAL = process.env.UAT_LOCAL_TLS;
const HOST = new URL(BASE).host;
// Asked from inside the page, so it goes where the browser goes (the tunnel, or the local stand-in).
const get = (page, path) =>
  page.evaluate(async (p) => {
    const r = await fetch(p);
    return { status: r.status, type: r.headers.get("content-type") ?? "" };
  }, path);
// The seeded demonstration subject: it has the captioned video, the PDF reading and teach-back.
async function demoSubject(page) {
  await page.goto("/rtt");
  const href = await page.locator("#main-content a").filter({ hasText: "Reading comprehension" }).first().getAttribute("href");
  await page.goto(href);
  return href.split(/[?#]/)[0];
}
let failed = 0;
const check = (name, ok, extra = "") => {
  if (!ok) failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? `  (${extra})` : ""}`);
};

const leaks = new Set();
const statuses = [];
const errors = [];
const watch = (page) => {
  page.on("pageerror", (e) => errors.push(e.message.split("\n")[0]));
  page.on("response", async (r) => {
    const u = new URL(r.url());
    statuses.push({ method: r.request().method(), path: u.pathname, status: r.status() });
    if (u.origin !== new URL(BASE).origin) return void leaks.add(`request left the site: ${u.origin}`);
    if (/text|json|javascript|mpegurl/.test(r.headers()["content-type"] ?? "") && !u.pathname.startsWith("/_next/static")) {
      const body = await r.text().catch(() => "");
      if (/127\.0\.0\.1:(56|32)\d\d|localhost:(3202|3205|56)/.test(body)) leaks.add(`local address in ${u.pathname}`);
    }
  });
};

async function signedIn(browser, opts) {
  const ctx = await browser.newContext({ baseURL: BASE, extraHTTPHeaders: SKIP, ignoreHTTPSErrors: !!LOCAL, ...opts });
  const page = await ctx.newPage();
  watch(page);
  await page.goto("/");
  await page.fill("#code", code);
  await page.getByRole("button", { name: "Continue" }).click();
  // "/" is a landing page with a Sign in button.
  await page.getByRole("link", { name: /sign in/i }).or(page.getByRole("button", { name: /sign in/i })).first().click();
  await page.waitForURL(/\/login/);
  await page.locator('input[type="email"]').fill(probe.email);
  await page.locator('input[type="password"]').fill(probe.password);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 45000 });
  return { ctx, page };
}

const step = async (name, run) => {
  try {
    await run();
  } catch (e) {
    check(name, false, e.message.split("\n").filter((l) => l.trim()).slice(0, 2).join(" | ") + " | " + (e.message.match(/waiting for [^\n]+/)?.[0] ?? ""));
  }
};

setCode(code);
const browser = await chromium.launch(LOCAL ? { args: [`--host-resolver-rules=MAP ${HOST} 127.0.0.1:${LOCAL}`] } : {});
try {
  await step("visitors without a code", async () => {
    const anon = await request.newContext({ baseURL: LOCAL ? `https://127.0.0.1:${LOCAL}` : BASE, extraHTTPHeaders: SKIP, ignoreHTTPSErrors: !!LOCAL });
    for (const path of ["/", "/dashboard", "/login", "/api/health", "/api/guide?doc=quick", "/rest/v1/users", "/auth/v1/health", "/storage/v1/bucket", "/_next/static/chunks/x.js"]) {
      const r = await anon.get(path, { maxRedirects: 0 });
      const text = await r.text();
      check(`no code: ${path} is closed`, (/testing site/.test(text) && /Access code/.test(text)) || [401, 403, 404].includes(r.status()), String(r.status()));
    }
    const wrong = await anon.post("/__uat/login", { form: { code: "wrong-code-wrong-code" }, maxRedirects: 0 });
    check("a wrong code is refused", wrong.status() === 401, String(wrong.status()));
    await anon.dispose();
  });

  const { ctx, page } = await signedIn(browser, { viewport: { width: 1366, height: 900 } });
  check("access code, then sign-in", true, new URL(page.url()).pathname);
  const cookies = await ctx.cookies();
  check("session cookie is sent over HTTPS only and the site stays signed in after reload", cookies.some((c) => c.name === "gml_uat" && c.secure && c.httpOnly));
  await page.reload();
  check("still signed in after reload", !new URL(page.url()).pathname.startsWith("/login"));

  await step("welcome card", async () => {
    const later = page.getByRole("button", { name: "Maybe later" });
    if (await later.waitFor({ timeout: 10000 }).then(() => true, () => false)) {
      await later.click();
      check("welcome card shows at first sign-in and can be put off", true);
    } else check("welcome card (already seen by this account)", true);
  });

  await step("page tour", async () => {
    await page.goto("/dashboard");
    await page.locator("[data-help-open]").first().click();
    await page.getByRole("button", { name: /Take a tour of this page/i }).click();
    await page.getByRole("dialog").filter({ hasText: /Skip/i }).first().waitFor({ timeout: 20000 });
    check("Help starts a tour of the page (server action)", true);
    await page.keyboard.press("Escape");
  });

  await step("feedback", async () => {
    await page.locator("[data-help-open]").first().click();
    await page.getByRole("button", { name: /Report a problem/i }).click();
    await page.getByRole("radio").first().check();
    await page.locator("textarea").first().fill("Automated remote check, please ignore.");
    await page.getByRole("button", { name: /^Send/i }).click();
    await page.getByText(/Thank you|received|sent/i).first().waitFor({ timeout: 20000 });
    check("feedback can be sent", true);
  });

  await step("lesson video", async () => {
    // The seeded captioned video ("Instructions in three steps").
    await demoSubject(page);
    await page.goto(await page.locator("#main-content a").filter({ hasText: "Giving children time to answer" }).first().getAttribute("href"));
    await page.locator("video").waitFor({ timeout: 30000 });
    await page.locator("video").evaluate((v) => ((v.muted = true), v.play()));
    await page.waitForFunction(() => document.querySelector("video").currentTime > 1, null, { timeout: 60000 });
    const seg = statuses.filter((s) => s.path.includes("/object/sign/videos-hls/"));
    check("video plays through the tunnel", seg.length > 0 && seg.every((s) => s.status < 400), `${seg.length} video pieces`);
  });

  await step("PDF reading", async () => {
    await demoSubject(page);
    const href = await page.locator('a[href*="/reading/"]').first().getAttribute("href");
    await page.goto(href);
    const id = href.split("/reading/")[1].split(/[?#]/)[0];
    const r = await get(page, `/api/media/reading/${id}`);
    check("PDF opens", r.status === 200 && /pdf/.test(r.type), String(r.status));
  });

  await step("guide download", async () => {
    const r = await get(page, "/api/guide?doc=quick");
    check("Quick Start guide downloads", r.status === 200 && /pdf/.test(r.type), String(r.status));
    const other = await get(page, "/api/admin/uat-feedback");
    check("a tester cannot read the feedback list", other.status === 403, String(other.status));
  });

  await step("phone", async () => {
    const m = await signedIn(browser, devices["Pixel 7"]);
    const wide = await m.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check("phone: sign-in and Home fit the screen", wide <= 1, `${wide}px over`);
    // The phone upload screen (its file picker) is where teachers upload from.
    if (!video || !existsSync(video)) check("upload (no test video given)", false);
    else {
      const subject = (await demoSubject(m.page)).split("/").pop();
      await m.page.goto(`/uploads?context=teach_back&contextId=${subject}`);
      await m.page.getByTestId("gallery-input").setInputFiles(video);
      const sent = m.page.waitForResponse((r) => r.url().includes("/storage/v1/upload/resumable") && ((r.request().method() === "POST" && r.status() === 201) || r.status() === 204), { timeout: 90000 });
      const start = m.page.getByTestId("start-upload");
      if (await start.waitFor({ timeout: 8000 }).then(() => true, () => false)) await start.click();
      await sent;
      check("phone video upload reaches storage through the tunnel", true);
      await m.page.waitForTimeout(4000);
    }
    await m.ctx.close();
  });

  await step("sign out", async () => {
    await page.goto("/settings");
    await page.getByRole("button", { name: /sign out|log out/i }).first().click();
    await page.waitForURL(/\/login/, { timeout: 30000 });
    await page.goto("/dashboard");
    check("sign out works", new URL(page.url()).pathname.startsWith("/login"));
  });

  const bad = statuses.filter((s) => s.status >= 500);
  check("no server errors", bad.length === 0, bad.map((s) => `${s.status} ${s.path}`).slice(0, 4).join(", "));
  check("no local addresses or outside requests", leaks.size === 0, [...leaks].slice(0, 4).join("; "));
  check("no page errors", errors.length === 0, errors.slice(0, 3).join("; "));
} finally {
  setCode(null);
  await browser.close();
}
console.log(failed ? `${failed} check(s) failed` : "all checks passed");
process.exit(failed ? 1 : 0);
