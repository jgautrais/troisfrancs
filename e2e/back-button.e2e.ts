import { test } from "@playwright/test";
import { backButtonTests } from "./back-button-checks";

// Going back after signing out, in Chromium (see back-button-checks.ts). Its back/forward cache needs the full browser
// (the headless shell has none) and Playwright's switch that turns it off removed.
test.use({ launchOptions: { channel: "chromium", ignoreDefaultArgs: ["--disable-back-forward-cache"] } });
backButtonTests("Chromium", "chromium", 10, true);
