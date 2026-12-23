import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./tests",
  timeout: 45000,
  use: { baseURL: "http://localhost:3000", headless: true },
  workers: 1,
  reporter: "list",
});
