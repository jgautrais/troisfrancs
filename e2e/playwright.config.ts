import { defineConfig } from "@playwright/test";

export default defineConfig({
  testMatch: "**/*.e2e.ts",
  // One instance, one database: the flow is a single ordered story.
  workers: 1,
  retries: 0,
  reporter: "list",
  use: { baseURL: process.env.APP_URL ?? "http://web:3000", locale: "en" },
});
