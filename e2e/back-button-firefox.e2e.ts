import { test } from "@playwright/test";
import { backButtonTests } from "./back-button-checks";

// Going back after signing out, in Firefox (see back-button-checks.ts).
test.use({ browserName: "firefox" });
backButtonTests("Firefox", "firefox", 40, false);
