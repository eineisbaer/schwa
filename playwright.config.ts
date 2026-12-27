import { defineConfig, devices } from "@playwright/test";

// A port of its own for every run: several checkouts may be tested at once. The
// workers read this file again and inherit what was picked.
process.env.PREVIEW_PORT ||= String(20000 + Math.floor(Math.random() * 20000));
const url = `http://localhost:${process.env.PREVIEW_PORT}`;

export default defineConfig({
  testDir: "./tests",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: "html",
  use: {
    baseURL: url,
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command: `bunx vite dev --port ${process.env.PREVIEW_PORT}`,
    url,
    reuseExistingServer: false,
    timeout: 30000,
  },
});
