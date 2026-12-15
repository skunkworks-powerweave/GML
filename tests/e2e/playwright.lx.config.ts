// Browser end-to-end tests for the learning-experience UAT host
// (bash D:/GML/lx/uat/up-lx.sh && bash D:/GML/lx/uat/app-lx.sh up; app on http://localhost:3202).
//
//   E2E_BASE_URL=http://localhost:3202 \
//   E2E_ACCOUNTS=D:/GML/lx/uat/state/accounts.json \
//   E2E_LX_ACCOUNTS=D:/GML/lx/uat/state/lx-accounts.json \
//   npx playwright test -c playwright.lx.config.ts
//
// Desktop first (it marks a lesson and undoes it), then the phone reads the same pages on a 412px screen.
// Run on a fresh `up-lx.sh --reset`: the journeys share the one database and run in order.
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: /08-learning\.spec\.ts$/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: [["list"]],
  outputDir: process.env.E2E_OUT ?? "../../workspace/e2e-results-lx",
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3202",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    actionTimeout: 20_000,
    navigationTimeout: 60_000,
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1366, height: 900 } } },
    { name: "phone", use: { ...devices["Pixel 7"], browserName: "chromium" }, dependencies: ["desktop"] },
  ],
});
