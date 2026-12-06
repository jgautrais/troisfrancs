import { defineConfig } from "@playwright/test";

// E2E_SLOW=1 (a loaded machine such as the VM): every delay is 4 times longer. CI leaves it unset.
const slow = process.env.E2E_SLOW ? 4 : 1;

export default defineConfig({
  testMatch: "**/*.e2e.ts",
  // One instance, one database: the flow is a single ordered story.
  workers: 1,
  retries: 0,
  timeout: 30_000 * slow,
  expect: { timeout: 5_000 * slow },
  reporter: "list",
  // An action (click, fill, press) waits for its element: a bound shows the step that blocks, not the end of the test.
  use: {
    actionTimeout: 15_000 * slow,
    navigationTimeout: 30_000 * slow,
    baseURL: process.env.APP_URL ?? "http://web:3000",
    locale: "en",
  },
});
