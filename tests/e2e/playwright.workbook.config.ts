// Browser end-to-end test for the ASCEND workbook pilot on its own local stack (app on http://localhost:3222).
//
//   E2E_BASE_URL=http://localhost:3222 \
//   E2E_ACCOUNTS=<stack folder>/accounts.json \
//   E2E_ASCEND_ACCOUNTS=<stack folder>/ascend-accounts.json \
//   E2E_WORKBOOK=<content folder>/M2-A01.json \
//   npx playwright test -c playwright.workbook.config.ts
//
// Playwright's own Chromium has no H.264, so the video journeys need an installed browser: E2E_CHANNEL=msedge.
// The journeys share one database and run in order. Before the first one the activity is loaded as a draft and
// released to nobody (docs/workbook-loader.md). A second run needs another activity or a fresh stack.
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: /(09-workbook|10-workbook-whole|11-workbook-editor|12-assessments|13-tasks|14-keyboard|15-phone-material)\.spec\.ts$/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 180_000,
  expect: { timeout: 20_000 },
  reporter: [["list"]],
  outputDir: process.env.E2E_OUT ?? "../../workspace/e2e-results-workbook",
  use: {
    ...devices["Desktop Chrome"],
    channel: process.env.E2E_CHANNEL,
    viewport: { width: 1366, height: 900 },
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3222",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    actionTimeout: 20_000,
    navigationTimeout: 60_000,
  },
});
