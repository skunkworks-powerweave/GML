// Browser end-to-end tests against the LOCAL demo (docs/demo/RUNBOOK.md):
// real Chromium, the real web app, real Supabase Auth and Storage in the
// local gml-demo stack, and the demo cast in workspace/demo/accounts.json.
//
//   bash scripts/demo/up.sh --reset          # fresh data, app on :3000
//   cd tests/e2e && pnpm install --ignore-workspace && pnpm test
//
// 01 and 02 only read (roles and permissions, on a phone too); 03 to 05 are the
// journeys of docs/demo/DEMO-SCRIPT.md (ASCEND, RTT, administration) and write
// to the demo data (attendance, consent, submissions, a new login); 06 then reads
// their screens on a phone. Run the suite on a fresh `--reset` and reset again
// before presenting the demo.
// One worker: the journeys share that one database and run in order.
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: /0[1-8]-.*\.spec\.ts$/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [["list"], ["html", { open: "never", outputFolder: "../../workspace/e2e-report" }]],
  outputDir: "../../workspace/e2e-results",
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    actionTimeout: 20_000,
    navigationTimeout: 60_000,
  },
  projects: [
    // The phone runs first and only the read-only specs: the journeys (03 to 05) change data, and 04 opens
    // the password-gated sections for good (a grant lasts hours), which 02 expects to find locked.
    { name: "phone", use: { ...devices["Pixel 7"], browserName: "chromium" }, testMatch: /0[12]-.*\.spec\.ts$/ },
    // Made explicit, not left to project order: desktop runs after phone, also when run alone.
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1366, height: 900 } }, dependencies: ["phone"], testIgnore: /06-.*\.spec\.ts$/ },
    // Then the journeys' screens on a phone, reading what desktop's journeys saved.
    { name: "phone-pages", use: { ...devices["Pixel 7"], browserName: "chromium" }, testMatch: /06-.*\.spec\.ts$/, dependencies: ["desktop"] },
  ],
});
