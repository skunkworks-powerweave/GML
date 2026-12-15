// Browser end-to-end tests for the ASCEND MEL module, against the LOCAL MEL UAT host
// (bash D:/GML/mel/uat/up-mel.sh && bash D:/GML/mel/uat/app-mel.sh up; app on http://localhost:3201).
//
//   E2E_BASE_URL=http://localhost:3201 \
//   E2E_ACCOUNTS=D:/GML/mel/uat/state/accounts.json \
//   E2E_MEL_ACCOUNTS=D:/GML/mel/uat/state/mel-accounts.json \
//   npx playwright test -c playwright.mel.config.ts
//
// Desktop runs first and WRITES (one participant sends her consent and baseline, an admin closes and
// reopens a window); the phone then runs another participant's journey and reads the dashboard.
// Run on a fresh `up-mel.sh --reset`: the journeys share the one database and run in order.
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: /07-mel\.spec\.ts$/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: [["list"]],
  outputDir: process.env.E2E_OUT ?? "../../workspace/e2e-results-mel",
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3201",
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
