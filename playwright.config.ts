import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.SALES_CRM_PORT ?? 4370);
const origin = "http://127.0.0.1:" + port;

export default defineConfig({
  testDir: "./tests", testMatch: "**/*.spec.ts", fullyParallel: false, workers: 1, retries: 0,
  timeout: 55_000, expect: { timeout: 10_000 },
  use: {
    ...devices["Desktop Chrome"], baseURL: origin, viewport: { width: 1440, height: 920 },
    actionTimeout: 25_000, navigationTimeout: 45_000,
    launchOptions: { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH },
    channel: process.env.PLAYWRIGHT_CHROME === "1" ? "chrome" : undefined, trace: "retain-on-failure", screenshot: "only-on-failure",
  },
  webServer: {
    command: "npm run dev -- --hostname 127.0.0.1 --port " + port,
    url: origin + "/sign-in", reuseExistingServer: !process.env.CI, timeout: 120_000,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
  },
});
