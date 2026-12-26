import { defineConfig, devices } from "@playwright/test";

import { demoServerOrigin, demoSettings } from "./scripts/demo-env";

const server = process.argv.includes("--list") ? undefined : demoServerOrigin(demoSettings());
// Keep workers and the launched server on the same port if the saved settings change.
if (server) process.env.SALES_CRM_PORT = String(server.port);

export default defineConfig({
  testDir: "./tests", testMatch: "**/*.spec.ts", fullyParallel: false, workers: 1, retries: 0,
  timeout: 55_000, expect: { timeout: 10_000 },
  use: {
    ...devices["Desktop Chrome"], baseURL: server?.origin, viewport: { width: 1440, height: 920 },
    actionTimeout: 25_000, navigationTimeout: 45_000,
    launchOptions: { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH },
    channel: process.env.PLAYWRIGHT_CHROME === "1" ? "chrome" : undefined, trace: "retain-on-failure", screenshot: "only-on-failure",
  },
  webServer: server && {
    command: "npm run demo:dev",
    // Next binds the exact loopback port before reporting readiness.
    wait: { stdout: /\bReady in / }, reuseExistingServer: false, timeout: 120_000,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
  },
});
