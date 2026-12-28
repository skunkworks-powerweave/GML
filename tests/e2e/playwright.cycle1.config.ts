// Browser journeys of ASCEND cycle 1 on their own local stack (see 16-cycle1.spec.ts for the settings), and the older
// RTT journeys 01, 02 and 08 on a throwaway copy of it. E2E_PHONE=1 runs the chosen files on a 412px screen instead.
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: /(0[128]-[^/]*|1[678]-cycle1[^/]*)\.spec\.ts$/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 180_000,
  expect: { timeout: 20_000 },
  reporter: [["list"]],
  outputDir: process.env.E2E_OUT ?? "../../workspace/e2e-results-cycle1",
  use: {
    ...devices["Desktop Chrome"],
    channel: process.env.E2E_CHANNEL,
    viewport: { width: 1366, height: 900 },
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3232",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    actionTimeout: 20_000,
    navigationTimeout: 60_000,
  },
  projects: [process.env.E2E_PHONE ? { name: "phone", use: { ...devices["Pixel 7"], browserName: "chromium" } } : { name: "desktop" }],
});
