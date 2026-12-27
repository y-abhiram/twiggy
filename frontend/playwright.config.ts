import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./tests",
  timeout: Number(process.env.PLAYWRIGHT_TEST_TIMEOUT_MS || 60000),
  expect: { timeout: Number(process.env.PLAYWRIGHT_EXPECT_TIMEOUT_MS || 5000) },
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL || "http://localhost:3000",
    headless: true,
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH }
      : {},
  },
  workers: 1,
  reporter: "list",
});
